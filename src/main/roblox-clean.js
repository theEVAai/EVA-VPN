'use strict';

/**
 * Чистка следов прежней страны, которые Roblox оставляет на компьютере.
 *
 * Зачем (владелец 21.12): Roblox хранит на диске страну, полученную при прошлом
 * входе (CountryCode в appStorage.json), и правила для неё — вплоть до того,
 * доступен ли голосовой чат. Человек уже в Нидерландах, а клиент поднимается
 * с российскими настройками.
 *
 * Что оставляем, а что убираем:
 *   - страна в хранилище совпала со страной сервера — не трогаем;
 *   - не совпала — убираем её и то, что от неё зависит. Свою страну не
 *     вписываем: Roblox при входе заполнит всё сам, уже через VPN;
 *   - журналы, начатые под защитой (Roblox мог выйти в сеть только через
 *     наши серверы), остаются: пустая папка выглядела бы страннее обычной.
 *     Начатые без неё — удаляются.
 *
 * Работаем строго по списку. В той же папке лежит Roblox Studio с плагинами
 * и настройками, вход в аккаунт и настройки игр — их здесь нет намеренно.
 * Идентификаторы устройства тоже не трогаем: страны в них нет, а «новое
 * устройство» для Roblox заметнее старого.
 *
 * Чистим только при закрытом Roblox: открытый перезапишет файл своим
 * содержимым. Сами его не закрываем — ждём.
 */

const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const netfix = require('./netfix');
const { installRoots } = require('./roblox');

/** Что в appStorage.json зависит от страны. */
const REGION_KEYS = [
  'CountryCode', 'AppConfiguration', 'PolicyServiceHttpResponse', 'ExperimentCache',
  'PlayerHydrationBlob', 'PlayerHydrationSignature', 'DiscoveryClientFallbackCache'
];
/** Кэши: Roblox скачивает их заново. */
const TEMP_CACHES = /^(http.*|raknet|cache|sounds|videos)$/i;
const WEB_CACHES = ['Cache', 'Code Cache'];

/** 0.700.0.7000000_20260101T120000Z_Player_AAAAA_last.log — журнал игры; у Studio на этом месте _Studio_. */
const PLAYER_LOG = /^(?:attachment_(?:log_)?)?[\d.]+_(\d{8}T\d{6}Z)_Player_.*\.log$/i;
/** Bloxstrap_20260101T120000Z.log: лаунчеры пишут туда адрес и место игрового сервера. */
const LAUNCHER_LOG = /^(?:Bloxstrap|Fishstrap|Voidstrap|Froststrap)_(\d{8}T\d{6}Z).*\.log$/i;
const RUNNING = /^"(Roblox[^"]*\.exe)"/im;

/** Защита держится, пока её подтверждают: между отметками прошло больше — период закончился. */
const TOUCH_MS = 60 * 1000;
const RETRY_MS = 60 * 1000;
const MAX_PERIODS = 200;

const stampTime = (s) => Date.parse(s.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/, '$1-$2-$3T$4:$5:$6Z'));

/** Содержимое папки. Ссылку на другое место не раскрываем: удалять можно только здесь. */
function listReal(dir) {
  try {
    if (!fs.lstatSync(dir).isDirectory()) return [];
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch { return []; }
}

/** Одна папка бывает записана по-разному (C:\Users\RUNNER~1): сравниваем настоящие пути. */
function fullPath(dir) {
  try { return fs.realpathSync.native(dir).toLowerCase(); } catch { return path.resolve(dir).toLowerCase(); }
}

async function robloxRunning() {
  const r = await netfix.runCmd('tasklist', ['/FO', 'CSV', '/NH'], 10000);
  // Список не получили — считаем, что запущен: лучше почистить позже
  return r.code !== 0 || RUNNING.test(r.stdout);
}

class RobloxCleaner extends EventEmitter {
  /**
   * @param {object} o
   * @param {string} o.file            где помнить периоды защиты
   * @param {() => boolean} o.enabled  настройка включена
   * @param {(text: string) => void} o.log
   * @param {string} [o.local]         %LOCALAPPDATA%
   * @param {string} [o.temp]          %TEMP%
   */
  constructor(o) {
    super();
    this.local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    this.temp = os.tmpdir();
    this.roots = installRoots;
    this.running = robloxRunning;
    this.now = Date.now;
    Object.assign(this, o);
    this.data = { periods: [], last: null };
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (Array.isArray(saved.periods)) this.data = { periods: saved.periods, last: saved.last || null };
    } catch { /* первый запуск */ }
    this.held = false;          // защита подтверждена в этом запуске
    this.waiting = false;       // Roblox открыт — чистка ждёт
    this.countries = null;      // куда сейчас выходит Roblox
    this.retry = null;
    this.chain = Promise.resolve();
    this.beat = setInterval(() => { if (this.held) this.touch(); }, TOUCH_MS);
    if (this.beat.unref) this.beat.unref();
  }

  save() {
    try {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    } catch (e) { this.log('[roblox] ' + e.message); }
  }

  touch() {
    this.data.periods[this.data.periods.length - 1].to = this.now();
    this.save();
  }

  /**
   * Защита стоит (true) или снята (false). Правила Windows переживают выход из
   * приложения, поэтому после перезапуска прежний период продолжается — если
   * только защиту не снимали.
   */
  protect(on) {
    if (on === this.held && (on || !this.open())) return;
    if (on) {
      if (!this.open()) this.data.periods.push({ from: this.now(), to: this.now(), open: true });
      this.data.periods = this.data.periods.slice(-MAX_PERIODS);
      this.held = true;
      this.touch();
      return;
    }
    // Когда именно сняли, неизвестно: верим только последней отметке
    const last = this.open();
    if (last) { last.open = false; this.save(); }
    this.held = false;
  }

  open() {
    const last = this.data.periods[this.data.periods.length - 1];
    return last && last.open ? last : null;
  }

  /** Журнал целиком написан под защитой? */
  ours(startedAt, writtenAt) {
    return this.data.periods.some((p) => startedAt >= p.from && (p.open || writtenAt <= p.to + TOUCH_MS));
  }

  status() {
    return { last: this.data.last, waiting: this.waiting };
  }

  /** Roblox сейчас откроется через сервер в этих странах. */
  clean(countries) {
    if (countries && countries.length) this.countries = countries;
    const run = () => this.cleanNow().catch((e) => { this.log('[roblox] чистка не удалась: ' + e.message); return null; });
    this.chain = this.chain.then(run, run);
    return this.chain;
  }

  stop() {
    clearInterval(this.beat);
    clearTimeout(this.retry);
  }

  async cleanNow() {
    clearTimeout(this.retry);
    if (!this.enabled()) { this.setWaiting(false); return null; }
    const plan = await this.plan();
    if (!plan.logs.length && !plan.region) { this.setWaiting(false); return { logs: 0, caches: 0, region: null }; }
    if (await this.running()) {
      this.setWaiting(true);
      this.retry = setTimeout(() => this.clean(), RETRY_MS);
      if (this.retry.unref) this.retry.unref();
      return null;
    }

    const done = { at: this.now(), logs: 0, caches: 0, region: null };
    for (const file of plan.logs) if (await this.remove(file)) done.logs += 1;
    if (plan.region && this.dropRegion()) done.region = plan.region.country;
    // Кэши — той же страны, что и найденные следы. Нечего было чистить — и их не трогаем
    for (const dir of this.caches()) if (await this.remove(dir)) done.caches += 1;
    this.setWaiting(false);
    if (done.logs || done.caches || done.region) {
      this.data.last = done;
      this.save();
      this.log('[roblox] следы прежней страны убраны: журналов ' + done.logs + ', кэшей ' + done.caches +
        (done.region ? ', страна в хранилище была ' + done.region : ''));
      this.emit('status', this.status());
    }
    return done;
  }

  setWaiting(waiting) {
    if (this.waiting === waiting) return;
    this.waiting = waiting;
    if (waiting) this.log('[roblox] чистка ждёт, пока Roblox и Studio закроют');
    this.emit('status', this.status());
  }

  async remove(target) {
    try {
      await fs.promises.rm(target, { recursive: true, force: false });
      return true;
    } catch { return false; }   // занят другой программой — дойдёт очередь в следующий раз
  }

  async plan() {
    return { logs: await this.foreignLogs(), region: this.foreignRegion() };
  }

  async foreignLogs() {
    const found = [];
    const scan = (dir, pattern) => {
      for (const entry of listReal(dir)) {
        const m = entry.isFile() && pattern.exec(entry.name);
        if (!m) continue;
        const file = path.join(dir, entry.name);
        try {
          if (!this.ours(stampTime(m[1]), fs.statSync(file).mtimeMs)) found.push(file);
        } catch { /* файл уже исчез */ }
      }
    };
    const logs = path.join(this.local, 'Roblox', 'logs');
    scan(logs, PLAYER_LOG);
    const attachments = path.join(logs, 'crashes', 'attachments');
    for (const entry of listReal(attachments)) if (entry.isDirectory()) scan(path.join(attachments, entry.name), PLAYER_LOG);

    // Лаунчер может стоять где угодно, но в чужие профили Windows не заходим
    const mine = fullPath(os.homedir());
    const users = path.dirname(mine) + path.sep;
    for (const root of await this.roots()) {
      const at = fullPath(root) + path.sep;
      if (at.startsWith(users) && !at.startsWith(mine + path.sep)) continue;
      scan(path.join(root, 'Logs'), LAUNCHER_LOG);
    }
    return found;
  }

  storageFile() {
    return path.join(this.local, 'Roblox', 'LocalStorage', 'appStorage.json');
  }

  readStorage() {
    try {
      const file = this.storageFile();
      if (!fs.lstatSync(file).isFile()) return null;
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
    } catch { return null; }   // нет файла или формат сменился — чужой файл не портим
  }

  /** Страна в хранилище Roblox не та, через которую он сейчас выходит. */
  foreignRegion() {
    if (!this.countries) return null;
    const data = this.readStorage();
    const country = data && typeof data.CountryCode === 'string' ? data.CountryCode.trim().toUpperCase() : '';
    return country && !this.countries.includes(country) ? { country } : null;
  }

  dropRegion() {
    const data = this.readStorage();
    if (!data) return false;
    for (const key of REGION_KEYS) delete data[key];
    const file = this.storageFile();
    const tmp = file + '.eva';
    try {
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
      return true;
    } catch (e) {
      this.log('[roblox] ' + e.message);
      fs.rmSync(tmp, { force: true });
      return false;
    }
  }

  caches() {
    const temp = path.join(this.temp, 'Roblox');
    const web = path.join(this.local, 'Roblox', 'UniversalApp', 'WebView2', 'EBWebView', 'Default');
    const real = (dir, wanted) => listReal(dir).filter((e) => e.isDirectory() && wanted(e.name)).map((e) => path.join(dir, e.name));
    return real(temp, (n) => TEMP_CACHES.test(n)).concat(real(web, (n) => WEB_CACHES.includes(n)));
  }
}

module.exports = { RobloxCleaner, REGION_KEYS, RETRY_MS };
