'use strict';

/**
 * «Roblox только через VPN».
 *
 * Зачем отдельно от killswitch (владелец 20.12): Roblox, увидевший российский
 * адрес хотя бы в одном запросе, отбирает у аккаунта чат. Общий killswitch от
 * этого не спасает: он живёт, пока живо приложение, и честно снимается при
 * отключении, выходе, обновлении, «восстановлении сети» и при следующем
 * запуске. Каждый такой момент — секунды, в которые открытая игра уходит
 * в сеть напрямую.
 *
 * Поэтому здесь правило, которое никто не включает и не снимает по ходу дела.
 * Оно постоянное и описывает не «сейчас можно / нельзя», а сам путь:
 *
 *   запретить, если локальный адрес соединения — не адрес нашего туннеля.
 *
 * Туннель поднят — у соединения адрес 172.19.0.1, правило его не касается.
 * Туннеля нет (упал, ещё не поднялся, приложение закрыто, компьютер только
 * включился) — адрес у соединения домашний, и Windows его не выпускает.
 * Переключать нечего, а значит, нет и мгновения между «упало» и «закрыли».
 * Запрещающее правило в брандмауэре Windows сильнее любого разрешающего.
 *
 * Правил три вида:
 *   - по адресам сетей Roblox, для любой программы: браузер, лаунчер, наше ядро;
 *   - по программам Roblox, к любым адресам: CDN, аналитика;
 *   - по пакету Roblox из Microsoft Store.
 *
 * Второй рубеж — внутри ядра (config.js, выход «roblox»): пока не проверено,
 * что у сервера не российский адрес, Roblox и через туннель не пускаем.
 */

const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const netfix = require('./netfix');
const { cidrs: ROBLOX_CIDRS } = require('./roblox-net.json');

/** Своя группа правил: «Снять блокировку» и «Восстановить сеть» чистят только общую. */
const FW_GROUP = 'EVA VPN Roblox';
/** Растёт, когда меняется содержание правил: старые тогда заменяются новыми. */
const RULES_REV = 1;

const ROBLOX_DOMAINS = ['roblox.com', 'rbxcdn.com', 'rbx.com', 'robloxlabs.com', 'rbxinfra.com', 'robloxdev.com', 'rbxtrk.com'];

/** Программы Roblox по полному пути — для правил ядра и для разбора соединений. */
const ROBLOX_PROCESS_REGEX = [
  '(?i)[\\\\/]Roblox[^\\\\/]*\\.exe$',
  '(?i)[\\\\/]ROBLOXCORPORATION\\.[^\\\\/]+[\\\\/]'
];
const EXE_NAME = /^Roblox.*\.exe$/i;

/**
 * Имена, под которыми программы появятся в ещё пустой папке новой версии.
 * Roblox обновляется сам и каждый раз в новую папку; правило на будущий файл
 * создаём, как только появилась папка, — до того, как он скачается.
 */
const VERSION_EXES = ['RobloxPlayerBeta.exe', 'RobloxPlayerLauncher.exe', 'RobloxPlayerInstaller.exe', 'RobloxCrashHandler.exe', 'RobloxStudioBeta.exe'];
const MAIN_EXE = /^Roblox(Player|Studio)Beta\.exe$/i;
const VERSION_DIR = /^version-[0-9a-z]+$/i;
/** Папки в профиле: сам Roblox и сторонние лаунчеры, которые ставят его к себе. */
const PROFILE_DIRS = ['Roblox', 'Bloxstrap', 'Fishstrap', 'Voidstrap', 'Froststrap'];

/** Roblox из Microsoft Store: правило ставится по пакету, путь у него меняется. */
const STORE_FAMILY = 'ROBLOXCORPORATION.ROBLOX_55nm5eh3cx0pr';

/**
 * Адрес для проверки, держит ли брандмауэр на самом деле. Он из сети
 * TEST-NET-1 (RFC 5737): в интернете её нет, поэтому проба ничего никому не
 * сообщает — в отличие от попытки достучаться до самой Roblox.
 */
const CANARY = '192.0.2.1';

/** Страны, с адресом которых Roblox открывать нельзя. */
const BLOCKED_COUNTRIES = new Set(['RU']);

const NOT_LOOPBACK_V4 = [[0, 126], [128, 223]];

/** SID пакета Windows считается из его имени — сам пакет для этого не нужен. */
function packageSid(family) {
  const hash = crypto.createHash('sha256').update(Buffer.from(family.toLowerCase(), 'utf16le')).digest();
  return 'S-1-15-2-' + Array.from({ length: 7 }, (_, i) => hash.readUInt32LE(i * 4)).join('-');
}

const ipToInt = (ip) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
const intToIp = (n) => [24, 16, 8, 0].map((shift) => Math.floor(n / 2 ** shift) % 256).join('.');

/**
 * Все локальные адреса, кроме туннеля и петли. Петля нужна: через неё Roblox
 * и Studio говорят с программами на этом же компьютере (и с нашим прокси).
 */
function outsideTunnel(tunV4, tunV6) {
  const tun = ipToInt(tunV4);
  const v4 = [];
  for (const [first, last] of NOT_LOOPBACK_V4) {
    const from = first * 2 ** 24;
    const to = (last + 1) * 2 ** 24 - 1;
    if (tun < from || tun > to) { v4.push([from, to]); continue; }
    v4.push([from, tun - 1], [tun + 1, to]);
  }
  // Туннель занимает ::1 своей подсети, то есть соседи — :: и ::2
  const v6net = tunV6.replace(/::1$/, '');
  return v4.map(([a, b]) => intToIp(a) + '-' + intToIp(b)).concat([
    '2000::/3',
    'fe80::/10',
    'fc00::-' + v6net + '::',
    v6net + '::2-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'
  ]).join(',');
}

const ruleId = (text) => 'v' + RULES_REV + '-' + crypto.createHash('sha256').update(text.toLowerCase()).digest('hex').slice(0, 12);
const ruleName = (id) => 'EVA VPN: Roblox only through VPN [' + id + ']';

/** Полный список правил, которые должны стоять. */
function buildRules({ exes = [], tunV4, tunV6 }) {
  const local = outsideTunnel(tunV4, tunV6);
  const remote = ROBLOX_CIDRS.concat(CANARY).join(',');
  const rules = [
    { id: ruleId('net|' + remote + '|' + local), local, remote },
    { id: ruleId('pkg|' + STORE_FAMILY + '|' + local), local, package: packageSid(STORE_FAMILY) }
  ];
  for (const exe of exes) rules.push({ id: ruleId('exe|' + exe + '|' + local), local, program: exe });
  return rules.map((r) => ({ name: ruleName(r.id), ...r }));
}

/** Сколько наших правил действует и стоит ли среди них главное — по адресам Roblox. */
const COUNT_LIVE =
  "$live = 0; $net = 0; foreach ($r in $policy.Rules) { if ($r.Grouping -eq '" + FW_GROUP + "' -and $r.Enabled -and $r.Action -eq 0) " +
  "{ $live++; if ($r.RemoteAddresses -like '*128.116.*') { $net++ } } }\n" +
  "Write-Output ('RULES:' + $live)\nWrite-Output ('NET:' + $net)";

/**
 * Сценарий для PowerShell. Через COM-интерфейс брандмауэра, а не модуль
 * NetSecurity: тот грузится секунду-две, а правило на новую версию Roblox
 * должно успеть встать раньше, чем она скачается.
 *
 * Сначала добавляем недостающее и только потом убираем лишнее — иначе на
 * время обновления правил защиты не было бы. Список уходит в base64: пути
 * приходят из папок пользователя, и кавычка в имени не должна стать командой.
 */
function syncScript(rules) {
  const payload = Buffer.from(JSON.stringify(rules), 'utf8').toString('base64');
  return [
    "$ErrorActionPreference = 'Stop'",
    // через переменную: @(… | ConvertFrom-Json) в PowerShell 5 даёт массив из одного массива
    "$want = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + payload + "')) | ConvertFrom-Json",
    '$want = @($want)',
    '$policy = New-Object -ComObject HNetCfg.FwPolicy2',
    "$have = @{}; foreach ($r in $policy.Rules) { if ($r.Grouping -eq '" + FW_GROUP + "') { $have[$r.Name] = $r } }",
    '$failed = @()',
    'foreach ($w in $want) {',
    '  try {',
    '    if ($have.ContainsKey($w.name)) {',
    '      $old = $have[$w.name]',
    '      if (-not $old.Enabled) { $old.Enabled = $true }',
    '      if ($old.Action -ne 0) { $old.Action = 0 }',
    '      continue',
    '    }',
    '    $r = New-Object -ComObject HNetCfg.FWRule',
    '    $r.Name = $w.name',
    "    $r.Grouping = '" + FW_GROUP + "'",
    '    $r.Direction = 2; $r.Action = 0; $r.Protocol = 256; $r.Profiles = 0x7fffffff',
    '    $r.LocalAddresses = $w.local',
    '    if ($w.remote) { $r.RemoteAddresses = $w.remote }',
    '    if ($w.program) { $r.ApplicationName = $w.program }',
    '    if ($w.package) { $r.LocalAppPackageId = $w.package }',
    '    $r.Enabled = $true',
    '    $policy.Rules.Add($r)',
    "  } catch { $failed += ($w.name + ' - ' + $_.Exception.Message) }",
    '}',
    '$names = @($want | ForEach-Object { $_.name })',
    // Путь мог не найтись в этот раз, а программа на месте: такое правило оставляем
    'if ($failed.Count -eq 0) { foreach ($n in @($have.Keys)) {',
    '  if ($names -contains $n) { continue }',
    '  $app = $have[$n].ApplicationName',
    "  if ($app -and $n -like '*`[v" + RULES_REV + "-*' -and (Test-Path -LiteralPath $app)) { continue }",
    '  $policy.Rules.Remove($n)',
    '} }',
    COUNT_LIVE,
    "Write-Output ('FAILED:' + ($failed -join ' | '))"
  ].join('\n');
}

const STATUS_SCRIPT = "$policy = New-Object -ComObject HNetCfg.FwPolicy2\n" + COUNT_LIVE;

const REMOVE_SCRIPT = [
  '$policy = New-Object -ComObject HNetCfg.FwPolicy2',
  "$names = @(foreach ($r in $policy.Rules) { if ($r.Grouping -eq '" + FW_GROUP + "') { $r.Name } })",
  'foreach ($n in $names) { $policy.Rules.Remove($n) }',
  "Write-Output 'REMOVED'"
].join('\n');

function listDir(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}

/**
 * Настоящий путь: без коротких имён (RUNNER~1) и папок-ссылок. Правило
 * с коротким именем Windows не принимает, а Roblox, перенесённый ссылкой на
 * другой диск, работает оттуда, а не из места, где лежит ссылка.
 */
function realPath(file) {
  try { return fs.realpathSync.native(file); } catch { return file; }
}

/** Программы Roblox в папке установки; пустая папка версии даёт имена наперёд. */
function scanExes(dir, depth = 3, out = new Set()) {
  const entries = listDir(dir);
  if (VERSION_DIR.test(path.basename(dir)) && !entries.some((e) => MAIN_EXE.test(e.name))) {
    for (const name of VERSION_EXES) out.add(path.join(dir, name));
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (depth > 0) scanExes(full, depth - 1, out); }
    else if (entry.isSymbolicLink()) { if (depth > 0) scanExes(realPath(full), depth - 1, out); }
    else if (EXE_NAME.test(entry.name)) out.add(full);
  }
  return out;
}

/**
 * Папки, где стоит Roblox. Смотрим профили всех пользователей: приложение
 * могло подняться до администратора под другой учётной записью. Лаунчер же
 * бывает установлен куда угодно — его папку берём из обработчика ссылок
 * roblox-player:, через который сайт запускает игру.
 */
async function installRoots() {
  const roots = new Set();
  const users = path.dirname(os.homedir());
  for (const user of listDir(users)) {
    if (!user.isDirectory()) continue;
    for (const name of PROFILE_DIRS) roots.add(path.join(users, user.name, 'AppData', 'Local', name));
  }
  for (const base of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]) if (base) roots.add(path.join(base, 'Roblox'));

  const schemes = ['roblox-player', 'roblox', 'roblox-studio', 'roblox-studio-auth'];
  const answers = await Promise.all(schemes.map((s) =>
    netfix.runCmd('reg', ['query', 'HKCR\\' + s + '\\shell\\open\\command', '/ve'], 5000)));
  for (const { stdout } of answers) {
    const exe = /"([a-z]:\\[^"]+\.exe)"/i.exec(stdout) || /([a-z]:\\\S+\.exe)/i.exec(stdout);
    if (!exe) continue;
    // …\Versions\version-xxxx\RobloxPlayerBeta.exe → папка над Versions
    const dir = path.dirname(exe[1]);
    roots.add(VERSION_DIR.test(path.basename(dir)) ? path.dirname(path.dirname(dir)) : dir);
  }
  // Корень диска или Program Files целиком обходить незачем
  return [...new Set([...roots].filter((dir) => fs.existsSync(dir)).map(realPath))]
    .filter((dir) => path.dirname(dir) !== dir && !/\\Program Files( \(x86\))?$/i.test(dir));
}

/** Адреса обычных сетевых карт — с них и пробуем «утечь». */
function physicalAddresses(tunV4, interfaces = os.networkInterfaces()) {
  return Object.values(interfaces).flat()
    .filter((a) => a && !a.internal && a.family === 'IPv4' && a.address !== tunV4 && !a.address.startsWith('169.254.'))
    .map((a) => a.address);
}

/** С этой карты в интернет дороги нет вовсе: до брандмауэра дело не дошло. */
const NO_PATH = new Set(['EADDRNOTAVAIL', 'ENETUNREACH', 'EHOSTUNREACH', 'EINVAL']);

/**
 * Попытка выйти мимо туннеля к адресу-приманке.
 *   true  — Windows отказала сама (WSAEACCES): правило действует;
 *   false — соединение ушло в сеть: правило есть на бумаге, но не держит
 *           (брандмауэр выключен или его место занял антивирус);
 *   null  — проверить нечем.
 */
function probeLeak(localAddress, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: CANARY, port: 443, localAddress });
    const done = (verdict) => { clearTimeout(timer); socket.destroy(); resolve(verdict); };
    const timer = setTimeout(() => done(false), timeoutMs);
    socket.once('connect', () => done(false));
    socket.once('error', (e) => done(e.code === 'EACCES' ? true : NO_PATH.has(e.code) ? null : false));
  });
}

/**
 * Хватает одной карты, с которой Windows не выпустила: правило для всех карт
 * одно, значит, брандмауэр работает и правило в силе. Виртуальные сети вроде
 * Radmin ставят себе свои исключения, и проба с их адреса ничего не говорит
 * о настоящем выходе в интернет.
 */
async function isEnforced(tunV4) {
  const verdicts = await Promise.all(physicalAddresses(tunV4).map((a) => probeLeak(a)));
  if (verdicts.includes(true)) return true;
  return verdicts.includes(false) ? false : null;
}

/**
 * Держит правила в соответствии с настройкой и с тем, что стоит на диске.
 * Событие 'status' — когда состояние изменилось.
 */
class RobloxGuard extends EventEmitter {
  constructor({ tunV4, tunV6, log }) {
    super();
    Object.assign(this, { tunV4, tunV6, log });
    this.enabled = false;
    this.admin = false;
    this.status = { firewall: 'unknown', installed: false };
    this.seen = new Set();      // программы, замеченные по живым соединениям
    this.applied = null;        // что уже стоит — чтобы не дёргать PowerShell зря
    this.chain = Promise.resolve();
    this.watchers = new Map();
    this.timer = null;
  }

  setStatus(next) {
    const changed = JSON.stringify(next) !== JSON.stringify(this.status);
    this.status = next;
    if (changed) this.emit('status', next);
  }

  start({ enabled, admin }) {
    this.enabled = enabled;
    this.admin = admin;
    // Обход папок дёшев, PowerShell запускается только при изменениях. Раз в
    // десять минут сверяем и сами правила: их мог снести чужой «сброс брандмауэра»
    let round = 0;
    this.timer = setInterval(() => {
      round += 1;
      if (this.enabled) this.sync({ force: round % 10 === 0 });
    }, 60 * 1000);
    if (this.timer.unref) this.timer.unref();
    return this.sync({ force: true });
  }

  /** Roblox стоит на этом компьютере, и без VPN правила его сейчас не выпустят. */
  holds() {
    return this.enabled && this.status.installed && this.status.firewall === 'ok';
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    return this.sync({ force: true });
  }

  /** Программа Roblox, которую ядро увидело в работе: её путь мог быть нам неизвестен. */
  noticeProcess(exe) {
    if (!this.enabled || !exe || !EXE_NAME.test(path.basename(exe))) return;
    const real = realPath(exe);
    if (this.seen.has(real)) return;
    this.seen.add(real);
    this.sync();
  }

  sync(options = {}) {
    const run = () => this.syncNow(options).catch((e) => this.log('[roblox] ' + e.message));
    this.chain = this.chain.then(run, run);
    return this.chain;
  }

  async syncNow({ force = false } = {}) {
    if (!this.enabled) {
      for (const w of this.watchers.values()) w.close();
      this.watchers.clear();
      this.applied = null;
      if (this.admin && force) {
        const r = await netfix.runPs(REMOVE_SCRIPT);
        this.log(/REMOVED/.test(r.stdout) ? '[roblox] защита снята: правила убраны' : '[roblox] правила не убраны: ' + r.stderr.trim());
      }
      this.setStatus({ firewall: 'off', installed: false });
      return;
    }

    const roots = await installRoots();
    this.watch(roots);
    const exes = new Set([...this.seen].filter((exe) => fs.existsSync(exe)));
    for (const root of roots) scanExes(root, 3, exes);
    const rules = buildRules({ exes: [...exes].sort(), tunV4: this.tunV4, tunV6: this.tunV6 });
    const print = rules.map((r) => r.id).join();
    const installed = exes.size > 0;

    if (!force && print === this.applied) return;
    const number = (out, key) => Number((new RegExp(key + ':(\\d+)').exec(out) || [])[1] || 0);
    let standing;
    if (this.admin) {
      const r = await netfix.runPs(syncScript(rules));
      standing = number(r.stdout, 'NET') > 0;
      const failed = ((/FAILED:(.*)/.exec(r.stdout) || [])[1] || (r.code ? r.stderr : '')).trim();
      if (failed) this.log('[roblox] часть правил не встала: ' + failed);
      if (!failed && print !== this.applied) {
        this.log('[roblox] только через VPN: правил ' + number(r.stdout, 'RULES') + ', программ Roblox ' + exes.size);
      }
      this.applied = failed ? null : print;
    } else {
      // Без прав администратора правила не поставить, но они могли остаться с прошлого раза
      const r = await netfix.runPs(STATUS_SCRIPT);
      standing = number(r.stdout, 'NET') > 0;
      this.applied = print;
    }
    if (!standing) return this.setStatus({ firewall: 'none', installed });

    const enforced = await isEnforced(this.tunV4);
    if (enforced === false) this.log('[roblox] правила стоят, но Windows их не применяет: брандмауэр выключен или заменён антивирусом');
    this.setStatus({ firewall: enforced === false ? 'bypassed' : 'ok', installed });
  }

  /** Папка новой версии появилась — правило на неё ставим сразу, не дожидаясь обхода. */
  watch(roots) {
    for (const [dir, w] of this.watchers) if (!roots.includes(dir)) { w.close(); this.watchers.delete(dir); }
    for (const dir of roots) {
      if (this.watchers.has(dir)) continue;
      try {
        const w = fs.watch(dir, { recursive: true }, (_event, name) => {
          const file = path.basename(String(name || ''));
          if (VERSION_DIR.test(file) || EXE_NAME.test(file)) this.sync();
        });
        w.on('error', () => { w.close(); this.watchers.delete(dir); });
        this.watchers.set(dir, w);
      } catch { /* следить не дали — папку найдёт ежеминутный обход */ }
    }
  }
}

const PROCESS_TESTS = ROBLOX_PROCESS_REGEX.map((r) => new RegExp(r.replace('(?i)', ''), 'i'));

/** Соединение из списка ядра (Clash API) относится к Roblox? */
function isRobloxConnection(c) {
  const m = (c && c.metadata) || {};
  const host = String(m.host || '').toLowerCase();
  return PROCESS_TESTS.some((re) => re.test(m.processPath || '')) ||
    ROBLOX_DOMAINS.some((d) => host === d || host.endsWith('.' + d));
}

module.exports = {
  RobloxGuard, buildRules, syncScript, outsideTunnel, packageSid, scanExes, installRoots, physicalAddresses, probeLeak,
  isRobloxConnection, ROBLOX_DOMAINS, ROBLOX_CIDRS, ROBLOX_PROCESS_REGEX, BLOCKED_COUNTRIES, FW_GROUP, STORE_FAMILY, CANARY
};
