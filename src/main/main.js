'use strict';

const { app, BrowserWindow, ipcMain, Tray, Menu, shell, clipboard, nativeImage, dialog, safeStorage, session } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { Core } = require('./core');
const { Store } = require('./store');
const parse = require('./parse');
const netfix = require('./netfix');
const { MODULES } = require('./rules');
const { normalizeDomains, profileTag } = require('./domain-rules');
const { Site, BASE: SITE_BASE } = require('./site');
const { LogFile } = require('./logfile');
const autostart = require('./autostart');
// словарь живёт рядом с окном: там он подключается тегом script, здесь — require
const i18n = require('../renderer/i18n');
const t = i18n.t;
const { Updater } = require('./updater');
const elevation = require('./elevation');
const ping = require('./ping');
const { Failover } = require('./failover');
const { RobloxGuard } = require('./roblox');
const { RobloxRoute } = require('./roblox-route');
const { RobloxCleaner } = require('./roblox-clean');
const { TUN_IPV4, TUN_IPV6 } = require('./config');

const isDev = !app.isPackaged;
const ROOT = path.join(__dirname, '..', '..');
const RES = isDev ? ROOT : process.resourcesPath;

const logFile = new LogFile(app.getPath('userData'));
process.on('uncaughtExceptionMonitor', (error) => logFile.write('[fatal] ' + (error.stack || error.message)));

const paths = {
  coreExe: path.join(RES, 'core', 'sing-box.exe'),
  xrayExe: path.join(RES, 'core', 'xray.exe'),
  srss: path.join(RES, 'core', 'srss'),
  appExe: process.execPath,
  userData: app.getPath('userData'),
  logFile
};

// Первые строки журнала отвечают на вопрос «какая сборка запущена»:
// без этого разбор жалобы начинается с гадания, старый бинарник или новый.
try {
  const exe = process.execPath;
  const built = fs.statSync(app.isPackaged ? exe : __filename).mtime;
  logFile.write(
    t('версия ') + app.getVersion() +
    t(' · сборка от ') + built.toLocaleString('ru-RU') +
    ' · ' + (app.isPackaged ? t('упакована') : t('режим разработки')) +
    ' · ' + exe
  );
} catch { /* журнал не повод падать */ }

/** Событие приложения: попадает и в журнал ядра, и в файл. */
function note(text) {
  logFile.write('[app] ' + text);
  if (core) core.log(text);
}

let win = null;
let tray = null;
let store = null;
let core = null;
let site = null;
let updater = null;
let robloxGuard = null;
let robloxCleaner = null;
let justUpdated = null;   // метка «только что обновились», гасится окном
let adminRights = false;
let quitting = false;
let intended = false;      // пользователь хочет быть подключённым
let retryTimer = null;
let flaps = [];            // метки обрывов: ловим «поднялся и сразу упал»
const FLAP_WINDOW = 10 * 60 * 1000;
const FLAP_LIMIT = 3;
const RETRY_DELAYS = [1000, 10000, 30000];
let pendingRestart = false;   // настройки, которые ждут переподключения
let configurationRevision = 0;
let connectionRequest = 0;
let selfTestTimer = null;
// Bumped on every in-place server switch. A self-test started before a
// switch measures a mix of the old and the new server: it must neither
// report nor act (e.g. lift the killswitch) once the server has changed.
let switchGeneration = 0;
let installingUpdate = false;
const startHidden = process.argv.includes('--hidden');

/* ------------------------------------------------------------------ */
/* Окно                                                                */
/* ------------------------------------------------------------------ */

function createWindow() {
  win = new BrowserWindow({
    width: 360,
    height: 660,
    minWidth: 360,
    minHeight: 620,
    maxWidth: 460,
    frame: false,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: '#0d1207',
    show: false,
    icon: path.join(ROOT, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.removeMenu();
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    if (!startHidden) win.show();
  });

  win.on('close', (e) => {
    if (!quitting && store.settings.minimizeToTray) {
      e.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    win = null;
  });
}

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

/* ------------------------------------------------------------------ */
/* Трей                                                                */
/* ------------------------------------------------------------------ */

function trayIcon(connected) {
  const file = path.join(ROOT, 'build', connected ? 'tray-on.png' : 'tray-off.png');
  if (fs.existsSync(file)) return nativeImage.createFromPath(file);
  return nativeImage.createFromPath(path.join(ROOT, 'build', 'icon.png'));
}

function updateTray() {
  if (!tray) return;
  const connected = core.state === 'running';
  const p = store.activeProfile();
  tray.setImage(trayIcon(connected));
  tray.setToolTip('EVA VPN — ' + (connected ? t('подключён') : t('отключён')) + (p ? '\n' + p.name : ''));
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: p ? p.name : t('Ключ не добавлен'), enabled: false },
      { type: 'separator' },
      {
        label: connected ? t('Отключить') : t('Подключить'),
        click: () => (connected ? doDisconnect() : doConnect())
      },
      {
        label: t('Показать окно'),
        click: () => {
          if (!win) createWindow();
          else {
            win.show();
            win.focus();
          }
        }
      },
      { type: 'separator' },
      {
        label: t('Снять блокировку сети'),
        click: async () => {
          await doReleaseGuards();
          send('toast', { text: t('Блокировка снята'), kind: 'ok' });
        }
      },
      {
        label: t('Восстановить сеть'),
        click: async () => {
          await doRepair(false);
          send('toast', { text: t('Сеть восстановлена'), kind: 'ok' });
        }
      },
      {
        label: t('Выход'),
        click: () => {
          quitting = true;
          app.quit();
        }
      }
    ])
  );
}

function createTray() {
  tray = new Tray(trayIcon(false));
  tray.on('click', () => {
    if (!win) createWindow();
    else if (win.isVisible()) win.hide();
    else {
      win.show();
      win.focus();
    }
  });
  updateTray();
}

/* ------------------------------------------------------------------ */
/* Подключение                                                         */
/* ------------------------------------------------------------------ */

/** Рабочий код языка: настройка «как в системе» решается по локали Windows. */
function currentLang() {
  return i18n.resolve(store.settings.language, app.getLocale());
}

/** Через какой сервер и с какой страной Roblox выходит сейчас. */
function robloxExit() {
  if (core.state !== 'running' || !core.roblox) return null;
  const { state, country, via, pinned } = core.roblox;
  const server = store.profiles.find((p) => profileTag(p.id) === via);
  return { state, country, pinned, profileId: server ? server.id : null };
}

function snapshot() {
  const t = i18n.translator(currentLang());
  return {
    lang: currentLang(),
    state: core.state,
    mode: core.mode,
    error: core.lastError,
    isAdmin: adminRights,
    version: app.getVersion(),
    activeId: store.data.activeId,
    profile: store.activeProfile(),
    profiles: store.profiles,
    subs: store.data.subs,
    settings: store.settings,
    stats: core.stats,
    uptime: core.startedAt ? Date.now() - core.startedAt : 0,
    guard: { killSwitch: core.killSwitchOn, priority: core.priorityApplied },
    // firewall — держит ли Windows, exit — пускает ли Roblox ядро (core.js)
    // clean — чистка следов прежней страны
    roblox: Object.assign({}, robloxGuard && robloxGuard.status, { exit: robloxExit(), clean: robloxCleaner && robloxCleaner.status() }),
    pendingRestart,
    modules: MODULES.map((m) => ({
      key: m.key, action: m.action,
      title: t(m.title), hint: t(m.hint),
      badge: m.badge ? t(m.badge) : null
    })),
    site: { authorized: Boolean(site && site.authorized) },
    accountSubIds: accountSubIds(),
    update: updater ? updater.snapshot() : null,
    justUpdated
  };
}

/**
 * Все операции с туннелем идут по одной очереди. Пользователь кликает по
 * сердцу быстрее, чем поднимается адаптер, — и без очереди подключение
 * стартовало поверх отключения, а два ядра дрались за один адаптер.
 */
let opChain = Promise.resolve();

function serialize(label, fn) {
  const run = async () => {
    note(t('операция: ') + label);
    return fn();
  };
  const next = opChain.then(run, run);
  opChain = next.then(
    () => {},
    () => {}
  );
  return next;
}

/** Настройки приложения -> опции для конфига ядра. */
function coreSettings() {
  const s = store.settings;
  return Object.assign({}, s, {
    ipv6: !s.blockIpv6,
    profiles: store.profiles.slice(),
    tunName: netfix.tunAlias()
  });
}

async function doConnectInner(request = connectionRequest) {
  if (quitting || !intended || request !== connectionRequest) return { ok: false, cancelled: true };
  const profile = store.activeProfile();
  if (!profile) {
    send('toast', { text: t('Сначала добавьте ключ доступа'), kind: 'err' });
    return { ok: false, error: t('Нет ключа') };
  }
  let mode = store.settings.mode;
  if (mode === 'tun' && !adminRights) {
    intended = false;
    return { ok: false, error: 'need-admin' };
  }
  intended = true;
  note(t('Подключение: ') + profile.name + ' (' + profile.server + ':' + profile.port + t('), режим ') + mode);

  const revision = configurationRevision;
  let res;
  try {
    res = await core.start(profile, mode, coreSettings());
  } catch (e) {
    if (request !== connectionRequest) return { ok: false, cancelled: true };
    note(t('Не удалось подключиться: ') + e.message);
    return { ok: false, error: e.message };
  }
  if (request !== connectionRequest || !intended) return { ok: false, cancelled: true };
  if (!res.ok) {
    note(t('Не удалось подключиться: ') + res.error);
    return res;
  }

  pendingRestart = configurationRevision !== revision;
  const run = core.run;
  const generation = switchGeneration;
  // the tunnel this connect brought up is still the one running
  const isRunCurrent = () => request === connectionRequest && intended && core.run === run && core.state === 'running';
  // ...and still on the server it connected to (for the self-test)
  const isCurrent = () => isRunCurrent() && generation === switchGeneration;

  // Два туннеля одновременно — самая частая причина «сайты не открываются».
  // Это про туннель, а не про сервер: смена сервера предупреждение не отменяет.
  if (mode === 'tun') {
    netfix.foreignTunnels().then((list) => {
      if (!isRunCurrent()) return;
      const rivals = list.filter((t) => t.defaultRoutes > 0 || t.dns);
      if (!rivals.length) return;
      const names = rivals.map((t) => t.name).join(', ');
      note(t('Рядом работает чужой туннель: ') + names + t(' (маршрутов по умолчанию: ') +
        rivals.map((t) => t.defaultRoutes).join(',') + ', DNS: ' + rivals.map((t) => t.dns || '—').join(',') + ')');
      send('toast', {
        text: store.settings.vpnPriority
          ? t('Рядом работает ') + names + t(' — подавлен на время сессии')
          : t('Рядом работает ') + names + t(' — включите приоритет или выключите соседа'),
        kind: store.settings.vpnPriority ? 'ok' : 'err'
      });
    }).catch(() => {});
  }

  // Через пару секунд проверяем, что трафик реально ходит
  clearTimeout(selfTestTimer);
  selfTestTimer = setTimeout(async () => {
    try {
      if (!isCurrent()) return;
      const result = await core.selfTest();
      await reactToSelfTest(result, isCurrent, t('Туннель поднят, но трафик не проходит — смотрите журнал'));
    } catch (e) { if (isCurrent()) note(t('Самопроверка не завершилась: ') + e.message); }
  }, 2500);

  return res;
}

/**
 * What to do with a self-test result — after a connect and after an
 * in-place server switch alike. Shared because a switch made within seconds
 * of connecting invalidates the connect's test: if the recovery lived only
 * there, a killswitch blocking all system traffic would never be lifted.
 */
async function reactToSelfTest(result, isCurrent, failText) {
  if (!isCurrent()) return;
  send('selftest', result);
  if (result.ok) return;

  // Туннель есть, ядро отвечает, а система наружу не ходит — значит наши же
  // правила брандмауэра и режут. Защита не должна оставлять человека без сети:
  // снимаем её сами и говорим об этом, вместо молчаливого «ЗАЩИЩЕНО».
  if (result.viaCore && core.killSwitchOn) {
    await serialize(t('проверка блокировки'), async () => {
      if (!isCurrent() || !core.killSwitchOn) return;
      note(t('Killswitch блокировал системный трафик — снимаю его'));
      await netfix.disableKillSwitch();
      core.killSwitchOn = false;
      send('state', snapshot());
    });
    if (!isCurrent()) return;
    const again = await core.selfTest();
    if (!isCurrent()) return;
    send('selftest', again);
    send('toast', {
      text: again.ok
        ? t('Killswitch блокировал трафик — снят, соединение работает')
        : t('Трафик не проходит даже без killswitch — смотрите журнал'),
      kind: 'err'
    });
    return;
  }

  send('toast', { text: failText, kind: 'err' });
}

async function doDisconnectInner() {
  intended = false;
  flaps = [];
  clearTimeout(retryTimer);
  note(t('Отключение по команде пользователя'));
  await core.stop();
  // Иначе человек решит, что Roblox сломался
  if (robloxGuard.holds()) send('toast', { text: t('Без VPN Roblox не откроется — это защита вашего аккаунта'), kind: 'ok' });
  return { ok: true };
}

/**
 * Ядро упало само — поднимаем обратно. Считаем обрывы в скользящем окне:
 * раньше счётчик обнулялся при каждом удачном старте, и «поднялся-упал»
 * крутилось бесконечно. Теперь после трёх обрывов за десять минут
 * приложение останавливается и говорит об этом прямо.
 */
function scheduleRetry() {
  if (!intended || quitting) return false;

  const now = Date.now();
  flaps = flaps.filter((t) => now - t < FLAP_WINDOW);
  flaps.push(now);

  if (flaps.length > FLAP_LIMIT) {
    intended = false;
    clearTimeout(retryTimer);
    note(t('Переподключение остановлено: ') + flaps.length + t(' обрывов за 10 минут. Смотрите журнал выше.'));
    send('toast', { text: t('Туннель падает раз за разом — переподключение остановлено'), kind: 'err' });
    return false;
  }

  const delay = RETRY_DELAYS[Math.min(flaps.length - 1, RETRY_DELAYS.length - 1)];
  note(t('Обрыв ') + flaps.length + t(' из ') + FLAP_LIMIT + t(', повтор через ') + Math.round(delay / 1000) + t(' с'));
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    if (intended && core.state !== 'running') {
      send('toast', { text: t('Переподключение (') + flaps.length + '/' + FLAP_LIMIT + ')…' });
      const request = connectionRequest;
      serialize(t('автоповтор'), () => {
        if (request !== connectionRequest || !intended || quitting || core.state === 'running') return { ok: false, cancelled: true };
        return doConnectInner(request);
      });
    }
  }, delay);
  return true;
}

function invalidateConnection() {
  connectionRequest += 1;
  clearTimeout(retryTimer);
  clearTimeout(selfTestTimer);
  retryTimer = null;
  selfTestTimer = null;
  if (core) core.cancelStart();
  return connectionRequest;
}

/**
 * Server switch without a restart. Goes through the same queue as connect
 * and disconnect: while the core is restarting or stopping there is nothing
 * to switch, and the checks below see the state that is actually current.
 */
/**
 * Смена сервера по решению автосмены (failover.js) — тем же бесшовным путём, что и
 * выбор в списке. Не вышло — выбор возвращается к прежнему ключу: туннель на нём
 * так и остался.
 */
async function autoSwitch(profile, options) {
  if (!core.canSwitchTo(profile, coreSettings())) return false;
  const prev = store.data.activeId;
  store.setActive(profile.id);
  send('state', snapshot());
  const res = await switchServer(profile, options);
  if (!res.ok) {
    if (store.data.activeId === profile.id && prev) store.setActive(prev);
    send('state', snapshot());
    return false;
  }
  updateTray();
  return true;
}

function switchServer(profile, options) {
  const request = connectionRequest;
  return serialize(t('смена сервера'), async () => {
    if (request !== connectionRequest || !intended || quitting) return { ok: false, cancelled: true };
    if (!core.canSwitchTo(profile, coreSettings())) {
      return { ok: false, error: t('ключа нет в работающем ядре') };
    }
    const res = await core.switchTo(profile, options);
    // A failed switch leaves the old server in place: a self-test already
    // running for it stays valid, so the generation moves only on success
    if (!res.ok) return res;
    switchGeneration += 1;
    const generation = switchGeneration;

    // The same check as after a connect — does traffic actually go through
    // the new server — with the same reaction, including lifting a
    // killswitch that blocks system traffic.
    clearTimeout(selfTestTimer);
    const run = core.run;
    const isCurrent = () => request === connectionRequest && generation === switchGeneration &&
      intended && core.run === run && core.state === 'running';
    selfTestTimer = setTimeout(async () => {
      try {
        if (!isCurrent()) return;
        const result = await core.selfTest();
        await reactToSelfTest(result, isCurrent, t('Новый сервер не пропускает трафик — смотрите журнал'));
      } catch (e) { if (isCurrent()) note(t('Самопроверка не завершилась: ') + e.message); }
    }, 1500);
    return res;
  });
}

function doConnect() {
  if (quitting || installingUpdate) return Promise.resolve({ ok: false, cancelled: true });
  const request = invalidateConnection();
  intended = true;
  flaps = [];
  return serialize(t('подключение'), () => doConnectInner(request));
}

function doDisconnect() {
  if (installingUpdate) return Promise.resolve({ ok: false, error: 'busy' });
  const request = invalidateConnection();
  intended = false;
  flaps = [];
  return serialize(t('отключение'), () => request === connectionRequest
    ? doDisconnectInner() : { ok: false, cancelled: true });
}

function doRepair(deep) {
  if (quitting || installingUpdate) return Promise.resolve([]);
  invalidateConnection();
  intended = false;
  flaps = [];
  return serialize(t('восстановление сети'), async () => {
    await core.stop();
    const report = await netfix.repairNetwork({ deep, coreExe: paths.coreExe, configFile: core.configPath() });
    // Защиту Roblox ремонт сети не снимает: у неё своя группа правил и свой выключатель
    await robloxGuard.sync({ force: true });
    return report;
  });
}

function doReleaseGuards() {
  if (quitting || installingUpdate) return Promise.resolve(false);
  return serialize(t('снятие блокировки'), async () => {
    await core.releaseGuards();
    note(t('Блокировка сети снята вручную'));
    send('state', snapshot());
    return true;
  });
}

let elevationRequest = null;
function relaunchAsAdmin(connect = true) {
  if (elevationRequest) return elevationRequest;
  elevationRequest = (async () => {
    const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
    const args = (isDev ? [ROOT] : process.argv.slice(1))
      .filter((arg) => !/^--wait-for-parent=/.test(arg) && arg !== '--connect-after-elevation');
    args.push('--wait-for-parent=' + process.pid);
    if (connect || intended || core?.state === 'running') args.push('--connect-after-elevation');
    // UAC cancellation must leave the current app open. The elevated copy waits
    // for this process to stop its core and exit before opening the profile.
    const result = await netfix.runPs(elevation.command(exe, args), 120000);
    if (result.code !== 0) return false;
    quitting = true;
    setTimeout(() => app.quit(), 100);
    return true;
  })().finally(() => { if (!quitting) elevationRequest = null; });
  return elevationRequest;
}

/* ------------------------------------------------------------------ */
/* Подписки                                                            */
/* ------------------------------------------------------------------ */

const SUB_TIMEOUT_MS = 20000;

/** Причина сетевого сбоя: «fetch failed» без неё ни о чём не говорит. */
function fetchCause(e) {
  const c = e && e.cause;
  return (c && (c.code || c.message)) || (e && e.name === 'TimeoutError' ? 'таймаут' : (e && e.message) || String(e));
}

async function readSubResponse(res) {
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const text = await res.text();
  const userinfo = parse.parseUserInfo(res.headers.get('subscription-userinfo'));
  return { text, userinfo };
}

let directSession = null;
/**
 * Сессия Electron, которая ходит через служебный вход ядра «мимо туннеля»
 * (config.js, DIRECT_INBOUND). Порт выбирает ядро при запуске (core.directPort).
 */
async function directFetch(url, headers) {
  if (!directSession) directSession = session.fromPartition('eva-direct');
  await directSession.setProxy({ proxyRules: 'socks5://127.0.0.1:' + core.directPort });
  const res = await directSession.fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(SUB_TIMEOUT_MS) });
  return readSubResponse(res);
}

/**
 * Загрузка подписки. Без VPN — обычный запрос. С поднятым VPN он идёт через
 * туннель, и часть серверов подписок такие соединения рвёт (сервер не
 * принимает адреса других наших машин) — тогда повторяем напрямую, мимо
 * туннеля. HTTP-ответ сервера (404, 403) повтором не лечится и сразу уходит
 * человеку; повторяем только сетевые сбои.
 */
async function fetchSub(url) {
  const headers = { 'User-Agent': 'EVA VPN/' + app.getVersion() + ' sing-box' };
  const host = (() => { try { return new URL(url).host; } catch { return url; } })();
  let res;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(SUB_TIMEOUT_MS), redirect: 'follow' });
  } catch (first) {
    const viaTunnel = core.state === 'running' && core.directPort;
    if (!viaTunnel) throw new Error(host + ': ' + fetchCause(first));
    try {
      const out = await directFetch(url, headers);
      note('[sub] ' + host + ': через VPN не загрузилась (' + fetchCause(first) + '), напрямую — да');
      return out;
    } catch (second) {
      if (/^HTTP \d+$/.test(second.message)) throw second;
      throw new Error(host + ': через VPN — ' + fetchCause(first) + ', напрямую — ' + fetchCause(second));
    }
  }
  return readSubResponse(res);
}

async function updateSub(sub) {
  const { text, userinfo } = await fetchSub(sub.url);
  const list = parse.parseMany(text);
  if (!list.length) throw new Error(t('В подписке нет ключей'));
  store.replaceSubProfiles(sub.id, list);
  markRoutingChanged();
  sub.lastUpdate = Date.now();
  sub.userinfo = userinfo;
  store.save();
  return list.length;
}

/**
 * Право на все страны (лояльность, Cosmos, спецтарифы) меняет состав
 * подписки аккаунта: с ним в ней строка на каждую страну, без него — одна
 * «VPN». Сайт выдаёт и убирает ключи сразу, а подписку приложение само
 * перечитывает раз в 12 часов. Флаг из /api/me сверяем раз в час и при смене
 * перечитываем подписку аккаунта сразу. Флаг хранится на самой подписке.
 */
async function syncAccountExits(me) {
  const allExits = Boolean(me && me.plan && me.plan.manualServerAllowed);
  let updated = 0;
  for (const sub of store.data.subs.filter((s) => s.name === 'EVA' && s.allExits !== allExits)) {
    await updateSub(sub);
    sub.allExits = allExits;
    store.save();
    updated += 1;
  }
  if (updated) {
    note('[site] право на все страны: ' + (allExits ? 'есть' : 'нет') + ' — подписка аккаунта обновлена');
    updateTray();
    send('state', snapshot());
  }
}

/* ------------------------------------------------------------------ */
/* Ключ из личного кабинета                                            */
/* ------------------------------------------------------------------ */

/**
 * Подписки из личного кабинета — те, чья ссылка ведёт на наш сайт (новый адрес
 * или старый vpn.theeva.ai). Их серверы окно показывает как «ваши», всё
 * остальное — как свои ключи человека (владелец 11.12: «в ключах и подписках
 * в основном ключи из личного кабинета»).
 */
function accountSubIds() {
  const hosts = new Set(['panda.theeva.ai', 'vpn.theeva.ai']);
  try { hosts.add(new URL(store.settings.siteBase || SITE_BASE).host); } catch { /* кривой адрес в настройках */ }
  return store.data.subs
    .filter((sub) => { try { return hosts.has(new URL(sub.url).host); } catch { return false; } })
    .map((sub) => sub.id);
}

/**
 * Сайт выдаёт по одному ключу на платформу, поэтому в приложении он тоже
 * один: старый заменяется новым, но цвет и выбор пользователя сохраняются.
 */
/**
 * Ключ из кабинета. Сайт отдаёт постоянную подписку устройства (stableUrl):
 * в ней все ключи человека — «Работа» (каскад), «Игры» (прямой) и резервы
 * внизу. Берём её, а не одну ссылку: переключение между ключами тогда идёт
 * внутри ядра без похода на сайт, а упавший сервер не оставляет без связи.
 * Одна ссылка (connectionUrl) — запасной путь, если подписка не загрузилась.
 */
async function importSiteKey(data) {
  if (!data) return null;
  if (data.stableUrl) {
    try {
      const sub = store.addSub(data.stableUrl, 'EVA');
      // Ссылка кабинета сменилась — скрытые человеком серверы прежней подписки
      // остаются скрытыми и в новой
      const carried = store.data.subs
        .filter((s) => s.id !== sub.id && accountSubIds().includes(s.id) && s.hidden)
        .flatMap((s) => s.hidden);
      if (carried.length) sub.hidden = (sub.hidden || []).concat(carried);
      await updateSub(sub);
      const fromSite = store.profiles.find((x) => x.source === 'site');
      const active = store.activeProfile();
      if (fromSite) store.replaceSubProfiles('site', []);
      // Подписка кабинета у человека одна. Прежняя могла остаться под другой
      // ссылкой — после переезда vpn.* → panda.* или с другим токеном, — и
      // её серверы шли в список вторым экземпляром (владелец 11.12: «при
      // каждом обновлении ключей они раздваиваются»). Новая загружена —
      // прежние убираем, а выбранный в них сервер находим в новой по имени.
      const stale = accountSubIds().filter((id) => id !== sub.id);
      const wasOnStale = active && stale.includes(active.source) ? active.name : null;
      for (const id of stale) store.removeSub(id);
      const fresh = store.profiles.filter((x) => x.source === sub.id);
      if (wasOnStale) {
        const same = fresh.find((x) => x.name === wasOnStale) || fresh[0];
        if (same) store.setActive(same.id);
      } else if (!active || (fromSite && active.id === fromSite.id) || !store.activeProfile()) {
        // Человек был на ключе из кабинета (или ни на каком) — ставим первый
        // ключ подписки. Свой выбор из той же подписки не трогаем.
        if (fresh[0]) store.setActive(fresh[0].id);
      }
      if (stale.length) markRoutingChanged();
      updateTray();
      return store.activeProfile();
    } catch (e) {
      note('[site] подписка устройства не загрузилась (' + e.message + '), беру одиночный ключ');
    }
  }
  if (!data.connectionUrl) return null;
  const profile = parse.parseLink(data.connectionUrl);
  if (!profile || profile.error) return null;

  if (data.server) {
    const label = [data.server.flagEmoji, data.server.cityName].filter(Boolean).join(' ');
    if (label) profile.name = label;
  }
  const prev = store.profiles.find((x) => x.source === 'site');
  if (prev && prev.color) profile.color = prev.color;

  store.replaceSubProfiles('site', [profile]);
  markRoutingChanged();
  const added = store.profiles.find((x) => x.source === 'site');
  if (added) store.setActive(added.id);
  updateTray();
  return added || null;
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

/**
 * Добавляет программы в список раздельного туннелирования.
 * Из пути берём только имя файла: игра переезжает между дисками, а правило
 * должно пережить переезд. Возвращает число действительно новых записей.
 */
function addSplitApps(items) {
  const list = (store.settings.splitApps || []).slice();
  let added = 0;
  for (const raw of items) {
    let name = String(raw || '').trim().replace(/^.*[\\/]/, '');
    if (!name) continue;
    if (!/\.exe$/i.test(name)) name += '.exe';
    if (list.some((x) => x.toLowerCase() === name.toLowerCase())) continue;
    list.push(name);
    added++;
  }
  if (added) {
    store.setSetting('splitApps', list);
    markRoutingChanged();
  }
  return added;
}

function markRoutingChanged() {
  configurationRevision++;
  if (core.state === 'running' || core.state === 'starting' || core.starting) pendingRestart = true;
}

function editDomainRoutes(mutate) {
  try {
    mutate();
    markRoutingChanged();
    return { ok: true, state: snapshot() };
  } catch (e) {
    return { ok: false, error: t(e.message) };
  }
}

function registerIpc() {
  ipcMain.handle('app:state', () => snapshot());

  ipcMain.handle('vpn:toggle', async () => {
    if (installingUpdate) return { ok: false, error: 'busy' };
    // пока идёт переход, повторные нажатия игнорируем: раньше они
    // отменяли начатое подключение и запускали новое поверх него
    if (core.state === 'starting' || core.state === 'stopping' || core.starting) {
      return { ok: false, error: 'busy' };
    }
    if (core.state === 'running') return doDisconnect();
    return doConnect();
  });

  ipcMain.handle('vpn:connect', () => doConnect());
  ipcMain.handle('vpn:disconnect', () => doDisconnect());

  ipcMain.handle('app:relaunchAdmin', () => relaunchAsAdmin());

  ipcMain.handle('keys:add', async (_e, text) => {
    const raw = String(text || '').trim();
    if (!raw) return { ok: false, error: t('Пусто') };

    if (/^https?:\/\//i.test(raw)) {
      try {
        const sub = store.addSub(raw, new URL(raw).hostname);
        store.unhideSub(sub.id);
        const n = await updateSub(sub);
        return { ok: true, added: n, kind: 'sub' };
      } catch (e) {
        return { ok: false, error: t('Подписка не загрузилась: ') + e.message };
      }
    }

    const list = parse.parseMany(raw);
    if (!list.length) {
      const one = parse.parseLink(raw);
      return { ok: false, error: one && one.error ? one.error : t('Не похоже на ключ или ссылку подписки') };
    }
    const added = store.addProfiles(list, 'manual');
    return { ok: true, added, kind: 'key' };
  });

  ipcMain.handle('keys:select', async (_e, id) => {
    if (installingUpdate) return Object.assign(snapshot(), { selectionError: t('Дождитесь завершения обновления') });
    const profile = store.profiles.find((p) => p.id === id);
    if (!profile) return Object.assign(snapshot(), { selectionError: t('Ключ не найден') });
    try { core.validate(profile, store.settings.mode, coreSettings()); }
    catch (e) { return Object.assign(snapshot(), { selectionError: e.message }); }
    // Already on this key. Pending settings do not change that: they wait for
    // the reapply button, a re-click is not a reason to drop every connection.
    if (store.data.activeId === id && core.state === 'running' && core.profile && core.profile.id === id &&
        (!pendingRestart || (core.mode === store.settings.mode && core.canSwitchTo(profile, coreSettings())))) {
      return snapshot();
    }

    // First choice: switch inside the running core. One Clash API call; the
    // tunnel, routes and firewall stay as they are and open connections keep
    // going. Settings waiting for a reapply stay waiting, as before: a
    // restart drops every connection, so it is never done behind the user's
    // back. A key the running core does not have falls through to a restart.
    // core.profile may still be the key a queued switch is leaving: clicking
    // back to it is a switch too, not a restart (the PUT is idempotent)
    if (core.profile && core.mode === store.settings.mode && core.canSwitchTo(profile, coreSettings())) {
      store.setActive(id);
      send('state', snapshot());
      const switched = await switchServer(profile);
      if (switched.ok || switched.cancelled) {
        updateTray();
        return snapshot();
      }
      note(t('Переключение без перезапуска не удалось (') + switched.error + t(') — перезапускаю ядро'));
    }

    const reconnect = intended || core.state === 'running' || core.state === 'starting' || core.starting;
    store.setActive(id);
    configurationRevision += 1;
    send('state', snapshot());
    const result = reconnect ? await doConnect() : { ok: true };
    // A start that fails while its config is checked keeps the old core
    // running — the core rejected this key. Traffic still leaves through the
    // old key, so that is the one the window and tray must show. (A start
    // that fails later stops the old core, and the state is no longer
    // 'running'.)
    if (!result.ok && !result.cancelled && core.state === 'running' && core.profile &&
        core.profile.id !== id && store.profiles.some((p) => p.id === core.profile.id)) {
      store.setActive(core.profile.id);
    }
    updateTray();
    return Object.assign(snapshot(), result.ok || result.cancelled ? {} : { selectionError: result.error });
  });

  ipcMain.handle('keys:remove', async (_e, id) => {
    const wasActive = store.data.activeId === id;
    const source = store.profiles.find((p) => p.id === id)?.source;
    store.removeProfile(id, accountSubIds().includes(source));
    markRoutingChanged();
    updateTray();
    // The key we were on is gone: the window already shows the next one as
    // active, while the core kept sending traffic through the deleted key
    // until the next restart. Move the core over in place.
    const next = store.activeProfile();
    if (wasActive && next && core.mode === store.settings.mode && core.canSwitchTo(next, coreSettings())) {
      const switched = await switchServer(next);
      // Deleting a key is an explicit «not this one any more» (it may have
      // leaked): unlike a plain switch, its open connections move as well
      if (switched.ok) {
        const closed = await core.closeConnectionsOfProfile(id);
        if (closed) note(t('Удалённый ключ: его соединения переведены на ') + next.name + ' (' + closed + ')');
      }
    }
    return snapshot();
  });

  ipcMain.handle('keys:color', (_e, id, hex) => {
    store.setProfileColor(id, hex);
    return snapshot();
  });

  // Пинг всех ключей для списка серверов на главном (ping.js)
  ipcMain.handle('keys:pings', () => ping.pingProfiles(store.profiles, core));

  ipcMain.handle('keys:copy', (_e, id) => {
    const p = store.profiles.find((x) => x.id === id) || store.activeProfile();
    if (!p) return false;
    clipboard.writeText(p.link || '');
    return true;
  });

  ipcMain.handle('subs:update', async (_e, id) => {
    const list = id ? store.data.subs.filter((s) => s.id === id) : store.data.subs;
    if (!list.length) return { ok: false, error: t('Нет подписок') };
    let total = 0;
    for (const s of list) {
      try {
        total += await updateSub(s);
      } catch (e) {
        return { ok: false, error: e.message };
      }
    }
    return { ok: true, added: total };
  });

  ipcMain.handle('subs:remove', (_e, id) => {
    store.removeSub(id);
    markRoutingChanged();
    return snapshot();
  });

  ipcMain.handle('settings:set', async (_e, key, value) => {
    // Site rules have their own validated IPC; settings cannot bypass it.
    if (key === 'domainRules') return snapshot();
    store.setSetting(key, value);
    // язык меняется без переподключения: он ни на что в ядре не влияет
    if (key === 'language') {
      i18n.setLang(currentLang());
      updateTray();
    }
    if (key === 'autoStart') {
      if (value) await autostart.enable(adminRights);
      else await autostart.disable();
    }
    const running = core.state === 'running';

    // Killswitch и приоритет живут в системе, а не в конфиге ядра:
    // их можно включить и снять на лету, не трогая туннель
    if (running && core.mode === 'tun' && key === 'killSwitch') {
      if (value) {
        const ks = await netfix.enableKillSwitch({
          alias: netfix.tunAlias(),
          coreExe: paths.coreExe,
          appExe: paths.appExe,
          tunAddr: '172.19.0.1'
        });
        core.killSwitchOn = true;
        if (ks && ks.disabledProfiles && ks.disabledProfiles.length) {
          send('toast', { text: t('Брандмауэр Windows выключен — killswitch не удержит трафик'), kind: 'err' });
        }
      } else {
        await netfix.disableKillSwitch();
        core.killSwitchOn = false;
      }
    }

    // Правила Windows меняются сразу; правила ядра — вместе с остальными, по кнопке
    if (key === 'robloxGuard') {
      if (!value) note(t('Защита Roblox выключена пользователем'));
      await robloxGuard.setEnabled(Boolean(value));
    }
    // Сервер Roblox меняется в работающем ядре; остальные соединения этого не замечают
    if (key === 'robloxPin' && running && store.settings.robloxGuard !== false && !core.rehomeRoblox(coreSettings())) markRoutingChanged();
    if (key === 'robloxClean') robloxCleaner.clean();

    if (running && core.mode === 'tun' && key === 'vpnPriority') {
      if (value) {
        await netfix.applyPriority(netfix.tunAlias());
        core.priorityApplied = true;
      } else {
        await netfix.restorePriority();
        core.priorityApplied = false;
      }
    }

    // Смена режима — осознанное действие, её применяем сразу.
    if (key === 'mode' && running) {
      await doConnect();
      return snapshot();
    }

    // Остальное меняет конфиг ядра. Перезапуск туннеля рвёт все живые
    // соединения, поэтому не делаем его исподтишка: копим и ждём кнопку.
    const configKeys = [
      'blockIpv6', 'tunStack', 'allowLan', 'mixedPort', 'dnsRemote', 'dnsDirect', 'connectTimeout',
      'blockTrackers', 'ruDirect', 'kodikDirect', 'deadlockDirect', 'cs2Direct', 'dotaDirect',
      'torrentDirect', 'trustedDirect',
      'splitMode', 'splitApps', 'coreMode', 'robloxGuard'
    ];
    if (configKeys.includes(key)) markRoutingChanged();
    return snapshot();
  });

  ipcMain.handle('roblox:clean', async () => {
    const done = await robloxCleaner.clean();
    return { done, state: snapshot() };
  });

  ipcMain.handle('update:state', () => updater.snapshot());
  // Благодарность показывается один раз: окно гасит метку, когда показало.
  ipcMain.handle('update:seen', () => { justUpdated = null; return true; });
  ipcMain.handle('update:check', () => updater.check());
  ipcMain.handle('update:download', () => updater.download());
  ipcMain.handle('update:cancel', () => updater.cancel());
  ipcMain.handle('update:install', () => {
    if (installingUpdate || updater.state !== 'ready') return { ok: false, error: t('Файл обновления не готов') };
    const connect = intended;
    installingUpdate = true;
    invalidateConnection();
    intended = false;
    return serialize(t('установка обновления'), async () => {
      try {
        // Restore the old session's network state before its uninstaller runs.
        await core.stop();
        const result = await updater.install({ connect });
        if (!result.ok) {
          installingUpdate = false;
          if (connect) doConnect();
          return result;
        }
        quitting = true;
        setTimeout(() => app.quit(), 200);
        return result;
      } catch (error) {
        installingUpdate = false;
        return { ok: false, error: error.message };
      }
    });
  });

  ipcMain.handle('split:pick', async () => {
    const res = await dialog.showOpenDialog(win, {
      title: t('Выберите программы'),
      filters: [{ name: t('Программы'), extensions: ['exe'] }],
      properties: ['openFile', 'multiSelections']
    });
    if (res.canceled || !res.filePaths.length) return { ok: true, added: 0 };
    return { ok: true, added: addSplitApps(res.filePaths) };
  });

  ipcMain.handle('split:add', (_e, text) =>
    ({ ok: true, added: addSplitApps(String(text || '').split(/[,;\r\n]+/)) }));

  ipcMain.handle('split:remove', (_e, name) => {
    const list = (store.settings.splitApps || []).filter(
      (x) => x.toLowerCase() !== String(name || '').toLowerCase()
    );
    store.setSetting('splitApps', list);
    markRoutingChanged();
    return snapshot();
  });

  ipcMain.handle('domains:preview', (_e, text) => {
    try { return { ok: true, domains: normalizeDomains(text) }; }
    catch (e) { return { ok: false, error: t(e.message) }; }
  });
  ipcMain.handle('domains:save', (_e, rule) => editDomainRoutes(() => store.saveDomainRule(rule)));
  ipcMain.handle('domains:toggle', (_e, id, enabled) => editDomainRoutes(() => store.toggleDomainRule(id, enabled)));
  ipcMain.handle('domains:remove', (_e, id) => editDomainRoutes(() => store.removeDomainRule(id)));

  ipcMain.handle('net:repair', (_e, deep) => doRepair(!!deep));

  ipcMain.handle('site:login', async (_e, email, password, code) => {
    try {
      await site.login(email, password, code);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e.message, code: e.code };
    }
  });

  // Вход через сайт: код показывается в окне, подтверждение — в браузере.
  // Опрос живёт в главном процессе, чтобы закрытое окно не обрывало вход.
  let linkJob = null;
  const finishLink = (status, error) => {
    if (linkJob) clearTimeout(linkJob.timer);
    linkJob = null;
    send('site-link', { status, error });
    if (status === 'APPROVED') send('state', snapshot());
  };
  ipcMain.handle('site:linkStart', async () => {
    if (linkJob) finishLink('CANCELLED');
    let started;
    try {
      started = await site.linkStart(os.hostname());
    } catch (e) {
      return { ok: false, error: e.message };
    }
    const job = { deadline: Date.now() + started.expiresInSec * 1000, timer: null };
    linkJob = job;
    const tick = async () => {
      if (linkJob !== job) return;
      if (Date.now() > job.deadline) return finishLink('EXPIRED');
      let status;
      try {
        status = await site.linkPoll(started.pollToken);
      } catch (e) {
        // Сеть могла моргнуть — код ещё живой, пробуем дальше до его срока
        status = 'PENDING';
      }
      if (linkJob !== job) return;
      if (status === 'PENDING') job.timer = setTimeout(tick, 2500);
      else finishLink(status);
    };
    job.timer = setTimeout(tick, 2500);
    if (/^https:\/\//i.test(started.url)) shell.openExternal(started.url);
    return { ok: true, code: started.code, url: started.url };
  });
  ipcMain.handle('site:linkCancel', () => {
    if (linkJob) finishLink('CANCELLED');
    return { ok: true };
  });

  ipcMain.handle('site:support', async (_e, text) => {
    if (!site.authorized) return { ok: false, error: t('Не выполнен вход'), code: 'UNAUTHORIZED' };
    try {
      if (text) await site.supportSend(text);
      return { ok: true, data: await site.support() };
    } catch (e) {
      if (e.code === 'UNAUTHORIZED') send('state', snapshot());
      return { ok: false, error: e.message, code: e.code };
    }
  });

  ipcMain.handle('site:logout', async () => {
    await site.logout();
    send('state', snapshot());
    return { ok: true };
  });

  ipcMain.handle('site:refresh', async () => {
    if (!site.authorized) return { ok: false, error: t('Не выполнен вход'), code: 'UNAUTHORIZED' };
    try {
      const data = await site.dashboard('PC');
      // Кабинет только что прочитал /api/me — заодно сверяем право на все страны
      syncAccountExits(data.me).catch(() => { /* подписка недоступна — сверим через час */ });
      return { ok: true, data };
    } catch (e) {
      if (e.code === 'UNAUTHORIZED') send('state', snapshot());
      return { ok: false, error: e.message, code: e.code };
    }
  });

  ipcMain.handle('site:import', async () => {
    if (!site.authorized) return { ok: false, error: t('Не выполнен вход') };
    try {
      const key = await site.keys('PC');
      const profile = await importSiteKey(key);
      if (!profile) return { ok: false, error: t('Сайт не отдал ключ') };
      if (intended || core.state === 'running' || core.starting) await doConnect();
      return { ok: true, name: profile.name };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  });

  ipcMain.handle('vpn:reapply', async () => {
    if (core.state !== 'running') {
      pendingRestart = false;
      return { ok: true };
    }
    const res = await doConnect();
    return res;
  });

  ipcMain.handle('net:release', () => doReleaseGuards());

  ipcMain.handle('core:logs', () => core.logs.slice(-200));

  ipcMain.handle('logs:open', () => {
    shell.openPath(path.join(paths.userData, 'logs'));
    return true;
  });

  ipcMain.handle('net:selftest', async () => {
    if (core.state !== 'running') return { ok: false, error: t('Туннель не запущен') };
    const result = await core.selfTest();
    const tunnels = await netfix.foreignTunnels();
    return { ok: true, test: result, foreign: tunnels };
  });

  ipcMain.handle('shell:open', (_e, url) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });

  ipcMain.handle('window:minimize', () => win && win.minimize());
  ipcMain.handle('window:close', () => win && win.close());
  ipcMain.handle('app:quit', () => app.quit());
  ipcMain.handle('clipboard:write', (_e, text) => clipboard.writeText(String(text || '')));
  ipcMain.handle('clipboard:read', () => clipboard.readText());
}

/* ------------------------------------------------------------------ */
/* Запуск                                                              */
/* ------------------------------------------------------------------ */

elevation.waitForParent(process.argv).then(() => {
const instanceLock = app.requestSingleInstanceLock();
logFile.write('[app] single-instance lock: ' + instanceLock);
if (!instanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      win.show();
      win.focus();
    }
  });

  app.whenReady().then(async () => {
    store = new Store(paths.userData);
    core = new Core(paths);
    i18n.setLang(currentLang());
    site = new Site(paths.userData, safeStorage, store.settings.siteBase || undefined);
    updater = new Updater({ version: app.getVersion(), userData: paths.userData, log: note,
      portablePath: process.env.PORTABLE_EXECUTABLE_FILE || '',
      installDir: app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE ? path.dirname(process.execPath) : '' });
    updater.on('update', (u) => send('update', u));

    core.on('state', (s) => {
      send('state', snapshot());
      updateTray();
      if (s.state === 'error') {
        note(t('Ошибка ядра: ') + (s.error || t('без описания')));
        if (!scheduleRetry() && s.error) send('toast', { text: s.error, kind: 'err' });
      }
    });
    core.on('notice', (text) => send('toast', { text, kind: 'err' }));
    core.on('stats', (s) => send('stats', s));
    // Проверка ядра — три круга до сервера, в окне — один (ping.js)
    core.on('ping', (p) => send('ping', { delay: ping.fromUrlTest(p.delay) }));
    core.on('log', (l) => send('log', l));
    core.on('roblox', (r) => {
      send('state', snapshot());
      // Закреплённому серверу замену подберёт roblox-route.js — просить об этом человека рано
      if (r.state === 'blocked' && !(core.roblox.pinned && store.settings.autoFailover !== false)) {
        send('toast', { text: t('Roblox закрыт: у этого сервера российский адрес. Выберите другой сервер'), kind: 'err' });
      }
    });
    core.on('roblox-process', (exe) => robloxGuard.noticeProcess(exe));

    robloxGuard = new RobloxGuard({ tunV4: TUN_IPV4.split('/')[0], tunV6: TUN_IPV6.split('/')[0], log: note });
    robloxCleaner = new RobloxCleaner({
      file: path.join(paths.userData, 'roblox-clean.json'),
      enabled: () => store.settings.robloxGuard !== false && store.settings.robloxClean === true,
      log: note
    });
    robloxCleaner.on('status', () => send('state', snapshot()));
    core.beforeRobloxOpen = (countries) => robloxCleaner.clean(countries);
    robloxGuard.on('status', (status) => {
      robloxCleaner.protect(status.firewall === 'ok');
      send('state', snapshot());
      if (status.firewall === 'bypassed') {
        send('toast', { text: t('Брандмауэр Windows выключен — Roblox без VPN не удержать. Включите брандмауэр'), kind: 'err' });
      }
    });

    // Автосмена сервера при сбое — только между серверами подписки кабинета (failover.js)
    const failover = new Failover({
      core,
      candidates: () => {
        const ids = accountSubIds();
        return store.profiles.filter((p) => ids.includes(p.source));
      },
      active: () => store.activeProfile(),
      enabled: () => store.settings.autoFailover !== false && intended,
      switchTo: autoSwitch,
      log: note,
      notify: (from, to) => send('toast', { text: t('Сервер ') + from.name + t(' перестал отвечать — переключил на ') + to.name, kind: 'ok' })
    });
    // То же для Roblox: у него свой сервер, и он может не совпадать с активным
    const robloxRoute = new RobloxRoute({
      core,
      candidates: () => failover.candidates(),
      profiles: () => store.profiles,
      home: () => store.profiles.find((p) => p.id === store.settings.robloxPin) || null,
      enabled: () => failover.enabled(),
      log: note,
      notify: (to) => send('toast', { text: t('Сервер Roblox не отвечает — перевёл Roblox на ') + to.name, kind: 'ok' })
    });
    core.on('state', (s) => { if (s.state === 'running') robloxRoute.start(); else robloxRoute.stop(); });
    core.on('ping', (p) => { failover.onPing(p.delay).catch((e) => note('[автосмена] ' + e.message)); });

    adminRights = await netfix.isAdmin();

    let declinedElevation = false;
    if (app.isPackaged && !adminRights && (store.settings.mode === 'tun' || fs.existsSync(netfix.GUARD_FILE))) {
      if (await relaunchAsAdmin(false)) return;
      declinedElevation = true;
    }

    // Защита Roblox — раньше, чем ниже снимется killswitch прошлого запуска:
    // у обновившихся её правил ещё нет, и между ними была бы щель
    const robloxReady = robloxGuard.start({ enabled: store.settings.robloxGuard !== false, admin: adminRights });
    if (adminRights && fs.existsSync(netfix.GUARD_FILE)) await robloxReady;

    // если прошлый запуск завершился аварийно — снимаем оставшиеся блокировки
    const leftovers = adminRights ? await netfix.guardCleanup() : [];
    leftovers.forEach((l) => core.log(t('Восстановление после сбоя: ') + l));

    if (!fs.existsSync(paths.coreExe)) {
      dialog.showErrorBox('EVA VPN', t('Не найдено ядро sing-box:\n') + paths.coreExe);
    }

    registerIpc();
    createWindow();
    createTray();

    // Метку оставила прошлая версия перед установкой. Держим её в снимке,
    // а не шлём событием: окно может ещё не успеть подписаться.
    justUpdated = updater.takeMarker();
    if (justUpdated) {
      note(t('Обновление установлено: ') + justUpdated.from + ' -> ' + justUpdated.to);
    }

    // Состояние автозапуска берём из системы, а не из своего файла.
    // Исключение — первый запуск после обновления: деинсталлятор версий
    // до 0.3.1 снимал задачу автозапуска и при обновлении тоже. Тогда
    // «в системе нет» значит «снял установщик», а не «человек выключил».
    try {
      const real = await autostart.isEnabled();
      if (justUpdated && store.settings.autoStart && !real) {
        await autostart.enable(adminRights);
        note(t('Автозапуск восстановлен после обновления'));
      } else if (store.firstRun && store.settings.autoStart && !real) {
        await autostart.enable(adminRights);
        note(t('Автозапуск включён при первом запуске'));
      } else if (real !== store.settings.autoStart) {
        store.setSetting('autoStart', real);
      }
      if (adminRights && store.settings.autoStart && store.settings.mode === 'tun') await autostart.enable(true);
    } catch { /* не критично */ }

    const wantConnect =
      (justUpdated && justUpdated.connect) || store.settings.autoConnect || process.argv.includes('--connect-after-elevation');
    if (wantConnect && store.activeProfile()) {
      const startupRequest = connectionRequest;
      setTimeout(async () => {
        if (connectionRequest !== startupRequest || quitting) return;
        if (store.settings.mode === 'tun' && !adminRights) {
          if (declinedElevation) return;
          intended = true;
          if (!await relaunchAsAdmin()) send('toast', { text: t('Не удалось получить права администратора'), kind: 'err' });
        } else doConnect();
      }, 800);
    }

    // Первая проверка почти сразу: полоса внизу окна должна появиться
    // тогда, когда человек ещё смотрит на окно, а не через полминуты.
    const SIX_HOURS = 6 * 3600 * 1000;
    setTimeout(() => updater.check(), 2500);
    setInterval(() => updater.check(), SIX_HOURS);

    // подписки обновляем при старте (если давно) и раз в 12 часов
    const HALF_DAY = 12 * 3600 * 1000;
    const refreshStale = async () => {
      for (const sub of store.data.subs) {
        if (Date.now() - (sub.lastUpdate || 0) < HALF_DAY) continue;
        try {
          await updateSub(sub);
          send('state', snapshot());
        } catch { /* сервер подписки недоступен — попробуем позже */ }
      }
    };
    setTimeout(refreshStale, 5000);
    setInterval(refreshStale, HALF_DAY);

    // Право на все страны — раз в час (см. syncAccountExits)
    const HOUR = 3600 * 1000;
    const checkExits = async () => {
      if (!site.authorized) return;
      try { await syncAccountExits(await site.me()); } catch { /* сайт недоступен — сверим позже */ }
    };
    setTimeout(checkExits, 15000);
    setInterval(checkExits, HOUR);
  }).catch((error) => {
    logFile.write('[fatal] startup: ' + (error.stack || error.message));
    dialog.showErrorBox('EVA VPN', t('Не удалось запустить приложение') + '\n' + error.message);
    app.exit(1);
  });

  app.on('window-all-closed', (e) => {
    // живём в трее
  });

  app.on('quit', () => logFile.close());

  let shutdown = null;
  app.on('before-quit', (e) => {
    if (core) {
      e.preventDefault();
      quitting = true;
      if (shutdown) return;
      invalidateConnection();
      intended = false;
      shutdown = serialize(t('завершение'), () => core.stop())
        .catch((error) => note(error.message)).finally(() => app.exit(0));
    }
  });
}
}).catch((error) => {
  logFile.write('[fatal] relaunch: ' + (error.stack || error.message));
  dialog.showErrorBox('EVA VPN', error.message);
  app.exit(1);
});

process.on('exit', (code) => {
  logFile.write('[app] exit: ' + code);
  try {
    if (core && core.proc) core.proc.kill();
  } catch { /* всё равно уходим */ }
});
