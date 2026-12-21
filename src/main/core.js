'use strict';
/** Менеджер ядра sing-box: запуск, остановка, статистика через Clash API. */

const { spawn, execFile } = require('child_process');
const { EventEmitter } = require('events');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { buildConfig, buildOutbound, TUN_IPV4, ROBLOX_OUTBOUND, ROBLOX_HOLD, ROBLOX_EXIT, robloxHome } = require('./config');
const { profileTag } = require('./domain-rules');
const netfix = require('./netfix');
const { isRobloxConnection, BLOCKED_COUNTRIES } = require('./roblox');
const { needsXray, buildXrayConfig } = require('./xray');
const { t } = require('../renderer/i18n');

const LOG_LIMIT = 500;

/** Проверка связи: обычно раз в полминуты, пока открыт Roblox — чаще. */
const PING_EVERY_MS = 30000;
const PING_EVERY_ROBLOX_MS = 10000;
/** Сервер промолчал — переспрашиваем сразу, а не через полминуты (failover.js ждёт двух молчаний). */
const PING_CONFIRM_MS = 1000;

/** Страну выхода сверяем заново: у сервера мог смениться выход. */
const EXIT_RECHECK_MS = 5 * 60 * 1000;
const EXIT_RETRY_MS = [1000, 2000, 5000, 10000, 30000];
/** Сколько ждать чистку следов Roblox, прежде чем открыть его. */
const CLEAN_TIMEOUT_MS = 5000;
/**
 * Кто говорит страну. Две независимые базы адресов: один и тот же сервер они
 * порой относят к разным странам, а какой пользуется Roblox, неизвестно.
 */
const EXIT_SOURCES = [
  { url: 'https://www.cloudflare.com/cdn-cgi/trace', parse: (s) => (/^loc=([A-Z]{2})$/m.exec(s) || [])[1] },
  { url: 'https://ipinfo.io/country', parse: (s) => (/^([A-Z]{2})$/.exec(s.trim()) || [])[1] }
];

/** Свободный порт на loopback: система выдаёт его сама, мы сразу отпускаем. */
function portOpen(port) {
  return new Promise((resolve) => {
    const sock = require('net').connect({ host: '127.0.0.1', port }, () => { sock.destroy(); resolve(true); });
    sock.on('error', () => resolve(false));
    sock.setTimeout(500, () => { sock.destroy(); resolve(false); });
  });
}

function freeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = require('net').createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

class Core extends EventEmitter {
  /**
   * @param {object} paths { coreExe, srss, userData }
   */
  constructor(paths) {
    super();
    this.paths = paths;
    this.proc = null;
    this.state = 'stopped'; // stopped | starting | running | stopping | error
    this.mode = null;
    this.profile = null;
    this.logs = [];
    this.stats = { up: 0, down: 0, upTotal: 0, downTotal: 0, connections: 0 };
    this.startedAt = 0;
    this.clashPort = 19090;
    this.statsTimer = null;
    this.pingTimer = null;
    this.statsAbort = null;
    this.proxyWasSet = false;
    this.starting = false;
    this.intentionalStop = false;
    this.priorityApplied = false;
    this.killSwitchOn = false;
    this.lastError = '';
    this.startAbort = null;
    this.stopPromise = null;
    this.exitCleanup = Promise.resolve();
    this.run = null;
    this.initialPing = null;
    // keys the running core can switch between: tag -> outbound fingerprint
    this.keyPrints = null;
    this.clashSecret = '';
    // last config `sing-box check` accepted in this run (secret left out)
    this.vettedPrint = null;
    // keys the core rejected in this run: profile id -> outbound fingerprint
    this.rejected = new Map();
    // a start is building and checking its config; the old core still runs
    this.preparing = false;
    // Второе ядро (xray.js): процесс, порты его SOCKS по тегам ключей (живут
    // всё время работы приложения, чтобы конфиг sing-box не менялся зря) и
    // конфиг, подготовленный к ближайшему запуску
    this.xrayProc = null;
    this.xrayPorts = {};
    this.pendingXray = null;
    this.xrayRun = null;
    // Roblox только через VPN: null — защита выключена, иначе
    // { state: 'held' | 'open' | 'blocked', country, via, pinned }
    // via — выход сервера Roblox, null — закреплённого сервера в ядре нет.
    // pinned — сервер закреплён: смена активного сервера Roblox не касается
    this.roblox = null;
    this.beforeRobloxOpen = null;   // (страны) => Promise: чистка следов прежней страны (roblox-clean.js)
    this.robloxTurn = 0;            // растёт с каждой сменой сервера: старая проверка не откроет новый
    this.robloxQueue = Promise.resolve();
    this.robloxTimer = null;
    this.robloxLive = false;        // через туннель сейчас идёт Roblox
    this.exitPort = 0;
  }

  log(line) {
    const text = String(line).replace(/\r?\n$/, '');
    if (!text.trim()) return;
    if (this.paths.logFile) this.paths.logFile.write(text);
    this.logs.push(text);
    if (this.logs.length > LOG_LIMIT) this.logs.splice(0, this.logs.length - LOG_LIMIT);
    this.emit('log', text);
  }

  setState(state, extra) {
    this.state = state;
    this.emit('state', { state, ...(extra || {}) });
  }

  configPath() {
    return path.join(this.paths.userData, 'current-config.json');
  }

  /** Clash API call carrying this core's secret. Every API call goes through here. */
  clash(pathname, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    if (this.clashSecret) headers.Authorization = 'Bearer ' + this.clashSecret;
    return fetch('http://127.0.0.1:' + this.clashPort + pathname, Object.assign({}, options, { headers }));
  }

  withDirectPort(settings, profile) {
    const extra = { xrayPorts: this.xrayPortsFor(settings, profile), xrayExe: this.paths.xrayExe };
    if (this.directPort) extra.directPort = this.directPort;
    if (this.exitPort) extra.exitPort = this.exitPort;
    return Object.assign({}, settings, extra);
  }

  /** Ключи, которые поведёт Xray при текущем выборе ядра */
  xrayProfiles(settings, profile) {
    if (!this.paths.xrayExe || !fs.existsSync(this.paths.xrayExe)) return [];
    const mode = settings.coreMode || 'auto';
    const all = [profile].concat(settings.profiles || []).filter(Boolean);
    const seen = new Set();
    return all.filter((p) => {
      if (seen.has(p.id) || !p.link || !needsXray(p.link, mode)) return false;
      seen.add(p.id);
      return true;
    });
  }

  /** Порты SOCKS Xray для конфига sing-box. Порт 0 — ещё не выделен (только для проверки сборки). */
  xrayPortsFor(settings, profile) {
    const out = {};
    for (const p of this.xrayProfiles(settings, profile)) out[profileTag(p.id)] = this.xrayPorts[profileTag(p.id)] || 0;
    return out;
  }

  /**
   * Готовит конфиг Xray к запуску: выделяет порты и даёт самому Xray его
   * проверить. Ключ, который Xray не собрал, выпадает из запуска так же, как
   * ключ, отвергнутый sing-box; активный — ошибка подключения.
   * Возвращает id ключей, которые надо исключить.
   */
  async prepareXray(profile, settings, signal) {
    const list = this.xrayProfiles(settings, profile);
    this.pendingXray = null;
    if (!list.length) return [];
    const used = new Set(Object.values(this.xrayPorts));
    for (const p of list) {
      const tag = profileTag(p.id);
      while (!this.xrayPorts[tag]) {
        const port = await freeLoopbackPort();
        if (!used.has(port) && port !== this.directPort) {
          this.xrayPorts[tag] = port;
          used.add(port);
        }
      }
    }
    const { config, errors } = buildXrayConfig(
      list.map((p) => ({ tag: profileTag(p.id), link: p.link, port: this.xrayPorts[profileTag(p.id)] })),
      { dns: [settings.dnsDirect || '77.88.8.8', '1.1.1.1'] }
    );
    const dropped = [];
    for (const p of list) {
      const problem = errors[profileTag(p.id)];
      if (!problem) continue;
      if (p.id === profile.id) throw new Error(t('Ядро Xray не принимает ключ: ') + problem);
      const msg = t('Ключ «') + p.name + t('» пропущен: ядро Xray его не принимает (') + problem + ')';
      this.log(msg);
      this.emit('notice', msg);
      dropped.push(p.id);
    }
    if (!config.inbounds.length) return dropped;
    const file = path.join(this.paths.userData, 'xray-config.json');
    fs.writeFileSync(file, JSON.stringify(config, null, 2), 'utf8');
    const check = await new Promise((resolve) => {
      execFile(this.paths.xrayExe, ['run', '-test', '-c', file],
        { timeout: 15000, windowsHide: true, cwd: path.dirname(this.paths.xrayExe), ...(signal ? { signal } : {}) },
        (err, stdout, stderr) => resolve(err && !err.killed && err.name !== 'AbortError'
          ? String(stdout || '') + String(stderr || '') || err.message : ''));
    });
    if (check) {
      const line = check.split(/\r?\n/).reverse().find((l) => /fail|error|invalid/i.test(l)) || check.trim();
      throw new Error(t('Ядро Xray не принимает конфигурацию: ') + line.trim());
    }
    this.pendingXray = { file, ports: config.inbounds.map((i) => i.port) };
    return dropped;
  }

  xrayMarkFile() {
    return path.join(this.paths.userData, 'xray-core.json');
  }

  /**
   * Запускает Xray по подготовленному конфигу и ждёт, пока поднимутся его
   * SOCKS. Остаток прошлого запуска (приложение падало вместе с ним) гасится
   * по отметке — только наш xray.exe и только по его PID.
   */
  async startXray(signal) {
    await this.stopXray();
    const plan = this.pendingXray;
    if (!plan) return;
    try {
      const mark = JSON.parse(fs.readFileSync(this.xrayMarkFile(), 'utf8'));
      if (Number.isInteger(mark.pid) && mark.pid > 0) {
        await netfix.runCmd('taskkill', ['/F', '/PID', String(mark.pid), '/FI', 'IMAGENAME eq xray.exe'], 5000);
      }
    } catch { /* отметки нет — нечего гасить */ }
    const run = { restarts: 0, stopped: false };
    const spawnOnce = () => {
      const proc = spawn(this.paths.xrayExe, ['run', '-c', plan.file], {
        cwd: path.dirname(this.paths.xrayExe), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
      });
      this.xrayProc = proc;
      run.proc = proc;
      try { fs.writeFileSync(this.xrayMarkFile(), JSON.stringify({ pid: proc.pid, at: Date.now() })); } catch { /* не критично */ }
      const out = (b) => { for (const line of String(b).split(/\r?\n/)) if (line.trim()) this.log('[xray] ' + line); };
      proc.stdout.on('data', out);
      proc.stderr.on('data', out);
      proc.on('error', (e) => this.log(t('[xray] не запустился: ') + e.message));
      proc.on('exit', (code) => {
        if (this.xrayProc === proc) this.xrayProc = null;
        if (run.stopped || this.xrayRun !== run) return;
        // Упавший Xray — это молча мёртвые ключи при живом туннеле: поднимаем
        // заново, но не бесконечно — повторяющееся падение видно в журнале
        if (run.restarts < 5) {
          run.restarts++;
          this.log(t('[xray] ядро завершилось (код ') + code + t('), перезапуск ') + run.restarts);
          setTimeout(() => { if (!run.stopped && this.xrayRun === run) spawnOnce(); }, 2000);
        } else {
          const msg = t('Ядро Xray падает раз за разом — ключи XHTTP сейчас не работают. Подробности в журнале.');
          this.log(msg);
          this.emit('notice', msg);
        }
      });
    };
    this.xrayRun = run;
    this.log('$ xray run  (' + plan.ports.length + t(' ключ(ей) через Xray)'));
    spawnOnce();
    const deadline = Date.now() + 8000;
    for (const port of plan.ports) {
      while (!(await portOpen(port))) {
        if (signal) signal.throwIfAborted();
        if (!this.xrayProc || Date.now() > deadline) throw new Error(t('Ядро Xray не запустилось — подробности в журнале'));
        await new Promise((r) => setTimeout(r, 150));
      }
    }
  }

  async stopXray() {
    const run = this.xrayRun;
    this.xrayRun = null;
    if (run) run.stopped = true;
    const proc = this.xrayProc;
    this.xrayProc = null;
    if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
    await new Promise((resolve) => {
      const timer = setTimeout(async () => {
        if (Number.isInteger(proc.pid)) await netfix.runCmd('taskkill', ['/F', '/PID', String(proc.pid)], 5000);
        resolve();
      }, 1500);
      proc.once('exit', () => { clearTimeout(timer); resolve(); });
      try { proc.kill(); } catch { /* ждём таймер */ }
    });
    try { fs.rmSync(this.xrayMarkFile(), { force: true }); } catch { /* не критично */ }
  }

  cancelStart() {
    if (this.startAbort) this.startAbort.abort();
  }

  validate(profile, mode, settings) {
    return buildConfig({ profile, profiles: settings.profiles || [], mode, opts: this.withDirectPort(settings, profile),
      paths: { srss: this.paths.srss } });
  }

  /**
   * Runs `sing-box check` on a config.
   *   { status: 'ok' }                  the core accepts it
   *   { status: 'rejected', problem }   the core's own complaint
   *   { status: 'unknown' }             the check could not run, timed out or
   *                                     was cancelled — say nothing either way
   */
  checkConfig(cfg, signal) {
    const file = path.join(this.paths.userData, 'check-config.json');
    try { fs.writeFileSync(file, JSON.stringify(cfg), 'utf8'); } catch { return Promise.resolve({ status: 'unknown' }); }
    return new Promise((resolve) => {
      execFile(this.paths.coreExe, ['check', '-c', file, '--disable-color'],
        { timeout: 15000, windowsHide: true, cwd: path.dirname(this.paths.coreExe), ...(signal ? { signal } : {}) },
        (err, stdout, stderr) => {
          try { fs.unlinkSync(file); } catch { /* не важно */ }
          if (!err) return resolve({ status: 'ok' });
          if (err.killed || err.code === 'ENOENT' || err.name === 'AbortError') return resolve({ status: 'unknown' });
          resolve({ status: 'rejected', problem: String(stderr || '') + String(stdout || '') || String(err.message) });
        });
    });
  }

  /**
   * Builds the config and lets the core itself vet it.
   *
   * Every saved key is an outbound now, and sing-box creates all outbounds
   * when it starts: one key it rejects (flow=none, an unknown uTLS
   * fingerprint, a reality key of the wrong length, an ss method it does not
   * know…) would stop the core whichever key is selected — and a
   * subscription refresh would bring that key back after the user deleted
   * it. The JS side cannot know every rule of every core version, the core
   * can: an inactive key it rejects is dropped from this start, named in the
   * log and in a notice. The active key failing is still an error, as before.
   */
  async prepareConfig(profile, mode, settings, signal) {
    const cancelled = () => {
      if (signal && signal.aborted) {
        const e = new Error('cancelled');
        e.name = 'AbortError';
        throw e;
      }
    };
    const keyPrint = (p) => {
      try { return Core.outboundPrint(buildOutbound(p, profileTag(p.id), settings.connectTimeout)); }
      catch { return null; }
    };
    // Keys the core already rejected in this run, unchanged since then, are
    // left out quietly: no check per key and no repeated notice on every
    // connect. A key whose content changes (a subscription rotated it) is
    // tried again.
    let profiles = (settings.profiles || []).filter((p) => {
      if (p.id === profile.id) return true;
      const known = this.rejected.get(p.id);
      if (!known || known !== keyPrint(p)) return true;
      this.log(t('Ключ «') + p.name + t('» пропущен: ядро его не принимает'));
      return false;
    });
    // Свободный порт для входа «мимо туннеля» — один на всё время работы
    // приложения, чтобы конфиг между запусками не менялся и проверка ядром
    // не повторялась зря
    if (!this.directPort) this.directPort = await freeLoopbackPort();
    while (!this.exitPort || this.exitPort === this.directPort) this.exitPort = await freeLoopbackPort();
    // Ключи второго ядра: порты и проверка самим Xray — тоже до того, как
    // тронут работающий туннель
    const droppedByXray = await this.prepareXray(profile, Object.assign({}, settings, { profiles }), signal);
    if (droppedByXray.length) profiles = profiles.filter((p) => !droppedByXray.includes(p.id));
    cancelled();
    const build = () => buildConfig({ profile, profiles, mode, opts: this.withDirectPort(Object.assign({}, settings, { profiles }), profile), paths: { srss: this.paths.srss } });
    // The check costs ~0.4 s (the core loads its rule sets). A config it
    // already accepted in this run is not checked again; the per-start
    // secret is the only part that always differs, so it is left out.
    const print = (cfg) => {
      const copy = JSON.parse(JSON.stringify(cfg));
      if (copy.experimental && copy.experimental.clash_api) delete copy.experimental.clash_api.secret;
      return JSON.stringify(copy);
    };
    // Fixed before the loop: every pass that neither returns nor throws drops
    // exactly one key, so this many passes always end in a vetted config or
    // an error. (A bound recomputed from the shrinking list ran out halfway
    // and returned a config still holding rejected keys.)
    const limit = profiles.length + 2;
    for (let attempt = 0; attempt < limit; attempt++) {
      cancelled();
      const cfg = build();
      const cfgPrint = print(cfg);
      if (cfgPrint === this.vettedPrint) return cfg;
      const check = await this.checkConfig(cfg, signal);
      cancelled();
      // could not vet: go on as before this check existed, but do not record
      // the config as accepted — the next start checks it again
      if (check.status === 'unknown') return cfg;
      if (check.status === 'ok') {
        this.vettedPrint = cfgPrint;
        return cfg;
      }
      const problem = check.problem;
      const m = /outbounds?\[(\d+)\]/.exec(problem);
      const tag = m && cfg.outbounds[Number(m[1])] ? cfg.outbounds[Number(m[1])].tag : null;
      const bad = tag && tag !== profileTag(profile.id) ? profiles.find((p) => profileTag(p.id) === tag) : null;
      if (!bad) {
        const lines = problem.split(/\r?\n/);
        throw new Error(guessError(lines) || lines.find((l) => /FATAL|ERROR/.test(l)) || problem.trim());
      }
      const reason = (problem.split(/\r?\n/).find((l) => /FATAL|ERROR|decode/.test(l)) || problem)
        .replace(/^.*?(FATAL|ERROR)(\[\d+\])?\s*/, '').trim();
      const msg = t('Ключ «') + bad.name + t('» пропущен: ядро его не принимает (') + reason + ')';
      this.log(msg);
      this.emit('notice', msg);
      this.rejected.set(bad.id, keyPrint(bad));
      profiles = profiles.filter((p) => p.id !== bad.id);
    }
    throw new Error(t('Ядро не принимает конфигурацию'));
  }

  /**
   * Fingerprint of a key's outbound. connect_timeout is left out: it is a
   * setting that waits for an explicit reapply and does not change which
   * server the key talks to.
   */
  static outboundPrint(outbound) {
    const copy = Object.assign({}, outbound);
    delete copy.connect_timeout;
    return JSON.stringify(copy);
  }

  /**
   * Can this key be selected inside the running core, without a restart?
   * Only if the core was started with exactly this key: a subscription keeps
   * the id when it rotates a server's address or credentials, so the id
   * alone proves nothing.
   */
  canSwitchTo(profile, settings) {
    if (this.state !== 'running' || this.starting || !this.proc || !this.keyPrints) return false;
    const tag = profileTag(profile.id);
    const running = this.keyPrints.get(tag);
    if (!running) return false;
    try {
      return Core.outboundPrint(buildOutbound(profile, tag, settings && settings.connectTimeout)) === running;
    } catch {
      return false;
    }
  }

  /**
   * Switches the server inside the running core: one call to the selector,
   * microseconds inside sing-box. The TUN adapter, the routes and the
   * firewall rules are not touched, and connections that are already open
   * keep going (interrupt_exist_connections is off in the config).
   */
  async switchTo(profile, { previousDead = false } = {}) {
    const tag = profileTag(profile.id);
    const started = Date.now();
    // За Roblox закреплён свой сервер — его эта смена не касается. Иначе он
    // идёт следом, а новый сервер ещё не проверен: сначала придерживаем
    // Roblox, потом переключаем. Не удалось придержать — не переключаем.
    const follows = Boolean(this.roblox && !this.roblox.pinned);
    if (follows && !await this.holdRoblox()) return { ok: false, error: t('Ядро не приняло смену сервера: ') + ROBLOX_OUTBOUND };
    let result = null;
    try {
      result = await this.switchInner(profile, tag, started, previousDead);
      return result;
    } finally {
      // и после удачной смены, и после неудачной: в обоих случаях Roblox ждёт ответа о стране
      if (follows && this.roblox) this.pointRoblox(result && result.ok ? tag : this.roblox.via);
    }
  }

  async switchInner(profile, tag, started, previousDead) {
    let response;
    try {
      response = await this.clash('/proxies/proxy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: tag }),
        signal: AbortSignal.timeout(3000)
      });
    } catch (e) {
      return { ok: false, error: e.message };
    }
    if (!response.ok) {
      let detail = '';
      try { detail = (await response.json()).message || ''; } catch { /* тело не JSON */ }
      return { ok: false, error: t('Ядро не приняло смену сервера: ') + (detail || response.status) };
    }
    const ms = Date.now() - started;
    const previous = this.profile;
    this.profile = profile;
    this.log(t('Сервер переключён без перезапуска: ') + profile.name + t(' за ') + ms + t(' мс'));
    const run = this.run;
    const isCurrent = () => this.run === run && this.state === 'running';
    // still on the server this switch selected (a quick A->B->A must not
    // show B's latency under A)
    const stillOn = () => isCurrent() && Boolean(this.profile) && this.profile.id === profile.id;
    this.testDelay().then((delay) => {
      if (stillOn()) this.emit('ping', { delay });
    });

    // Cached answers were resolved through the old exit, in its country:
    // CDNs would keep sending new connections to the old region. In tunnel
    // mode Windows keeps its own copy of those answers, so that goes too.
    this.clash('/cache/dns/flush', { method: 'POST', signal: AbortSignal.timeout(3000) }).catch(() => {});
    if (this.mode === 'tun') netfix.flushDns().catch(() => {});

    // Open connections keep their path (interrupt_exist_connections is off),
    // so a game survives a switch. Unless the old server is why the user
    // switched: if it does not answer, its connections are dead already, and
    // they only move to the new server once closed.
    if (previous && previous.id !== profile.id) {
      const oldTag = profileTag(previous.id);
      // not back on the old server since (A->B->A within seconds)
      const stillAway = () => isCurrent() && Boolean(this.profile) && profileTag(this.profile.id) !== oldTag;
      (async () => {
        // Two probes with room to spare: one slow handshake over a lossy link
        // must not cost a game that still works its connection
        // Автосмена уже убедилась, что сервер молчит, — ждать ещё раз незачем
        for (let i = 0; i < (previousDead ? 0 : 2); i++) {
          if (!stillAway()) return;
          if (await this.probeOutbound(oldTag, 5000) != null) return;
        }
        if (!stillAway()) return;
        const closed = await this.closeConnectionsOf(oldTag, stillAway);
        if (closed && stillAway()) {
          this.log(t('Прошлый сервер не отвечает — его соединения переведены на новый: ') + closed);
        }
      })().catch(() => {});
    }
    return { ok: true, ms };
  }

  /* ---------------- Roblox: пускаем только через проверенный выход ---------------- */

  setRoblox(state, country = null) {
    if (!this.roblox) return;
    const changed = this.roblox.state !== state || this.roblox.country !== country;
    Object.assign(this.roblox, { state, country });
    if (changed) this.emit('roblox', { state, country });
  }

  /** Переключатель выхода Roblox. Строго по очереди: «открыть» не должно обогнать «придержать». */
  selectRoblox(tag, allowed = () => true, selector = ROBLOX_OUTBOUND) {
    const put = async () => {
      if (!allowed()) return false;
      try {
        const r = await this.clash('/proxies/' + selector, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: tag }), signal: AbortSignal.timeout(3000)
        });
        return r.ok;
      } catch {
        return false;
      }
    };
    const next = this.robloxQueue.then(put, put);
    this.robloxQueue = next;
    return next;
  }

  async holdRoblox() {
    this.robloxTurn += 1;
    clearTimeout(this.robloxTimer);
    if (!await this.selectRoblox(ROBLOX_HOLD)) return false;
    this.setRoblox('held');
    return true;
  }

  /**
   * Переводит Roblox на другой сервер: закрыть → сменить → проверить страну →
   * открыть. Возвращает, чем кончилась первая проверка ('open', 'blocked',
   * 'held'), или 'stale' — пока переводили, сервер сменили ещё раз.
   * dropOld — прежний сервер мёртв или отвергнут: его соединения Roblox закрыть.
   */
  async pointRoblox(tag, { dropOld = false } = {}) {
    if (!this.roblox || !tag) return 'held';
    const held = await this.holdRoblox();
    const run = this.run;
    const turn = this.robloxTurn;
    const current = () => Boolean(this.roblox) && this.run === run && this.robloxTurn === turn;
    if (!current()) return 'stale';
    const moved = held && await this.selectRoblox(tag, current, ROBLOX_EXIT);
    if (!current()) return 'stale';
    if (!moved) {
      // Ядро не ответило. Roblox остаётся на прежнем сервере или закрыт — пробуем ещё раз
      this.robloxTimer = setTimeout(() => { if (current()) this.pointRoblox(tag, { dropOld }); }, EXIT_RETRY_MS[0]);
      if (this.robloxTimer.unref) this.robloxTimer.unref();
      return 'held';
    }
    this.roblox.via = tag;
    if (dropOld) await this.closeRobloxConnections();
    return this.verifyRoblox();
  }

  /** Человек сменил сервер Roblox: переводим на лету. false — такого ключа в ядре нет, нужен перезапуск. */
  rehomeRoblox(settings) {
    if (this.state !== 'running' || !this.roblox || !this.keyPrints) return false;
    const home = robloxHome(settings, new Set((settings.profiles || []).map((p) => p.id)));
    const tag = profileTag(home.pinned ? home.id : this.profile.id);
    if (!this.keyPrints.has(tag)) return false;
    this.roblox.pinned = home.pinned;
    if (this.roblox.via !== tag) this.pointRoblox(tag, { dropOld: true });
    return true;
  }

  /** Страны, в которых наш выход видят разные базы адресов. */
  async exitCountries() {
    const answers = await Promise.all(EXIT_SOURCES.map(({ url }) => netfix.runCmd('curl',
      ['-q', '-s', '--max-time', '6', '-x', 'socks5h://127.0.0.1:' + this.exitPort, url], 8000)));
    return answers.map((a, i) => EXIT_SOURCES[i].parse(a.stdout)).filter(Boolean);
  }

  /**
   * Проверяет страну выхода и только после этого открывает Roblox. Хоть одна
   * база назвала Россию — Roblox остаётся закрыт и живые соединения рвутся.
   * Никто не ответил — закрыт, пока не ответят: молчание не доказательство.
   */
  async verifyRoblox(attempt = 0) {
    if (!this.roblox || !this.roblox.via) return 'held';
    clearTimeout(this.robloxTimer);
    const run = this.run;
    const turn = this.robloxTurn;
    const current = () => Boolean(this.roblox) && this.run === run && this.robloxTurn === turn && this.state === 'running';
    const again = (ms, next) => {
      clearTimeout(this.robloxTimer);
      this.robloxTimer = setTimeout(() => { if (current()) this.verifyRoblox(next); }, ms);
      if (this.robloxTimer.unref) this.robloxTimer.unref();
    };
    if (!current()) return 'stale';

    const countries = await this.exitCountries();
    if (!current()) return 'stale';
    const bad = countries.find((c) => BLOCKED_COUNTRIES.has(c));
    if (bad) {
      const held = await this.selectRoblox(ROBLOX_HOLD, current);
      if (!current()) return 'stale';
      await this.closeRobloxConnections();
      if (!current()) return 'stale';
      if (this.roblox.state !== 'blocked') this.log(t('Roblox закрыт: адрес сервера относится к стране ') + bad);
      this.setRoblox('blocked', bad);
      again(held ? EXIT_RECHECK_MS : EXIT_RETRY_MS[0], 0);
      return 'blocked';
    }
    if (!countries.length) {
      // Уже открытый не закрываем: ответа нет, потому что через сервер не ходит ничего
      again(EXIT_RETRY_MS[Math.min(attempt, EXIT_RETRY_MS.length - 1)], attempt + 1);
      return this.roblox.state;
    }
    if (this.roblox.state !== 'open') {
      // Следы прежней страны убираем до того, как Roblox выйдет в сеть. Чистка
      // не должна держать его закрытым: не успела — доделает при следующем случае
      if (this.beforeRobloxOpen) {
        await Promise.race([
          Promise.resolve().then(() => this.beforeRobloxOpen(countries)).catch((e) => this.log('[roblox] ' + e.message)),
          new Promise((r) => setTimeout(r, CLEAN_TIMEOUT_MS))
        ]);
        if (!current()) return 'stale';
      }
      if (!await this.selectRoblox(this.roblox.via, current)) {
        if (!current()) return 'stale';
        again(EXIT_RETRY_MS[0], 0);
        return 'held';
      }
      if (!current()) return 'stale';
      this.log(t('Roblox открыт через VPN, страна выхода: ') + countries[0]);
    }
    this.setRoblox('open', countries[0]);
    again(EXIT_RECHECK_MS, 0);
    return 'open';
  }

  closeRobloxConnections() {
    return this.closeConnections((c) => isRobloxConnection(c) || (c.chains || []).includes(ROBLOX_OUTBOUND));
  }

  /** Delay through one specific outbound, or null if it does not answer. */
  async probeOutbound(tag, timeoutMs = 3000) {
    try {
      const r = await this.clash(
        '/proxies/' + encodeURIComponent(tag) + '/delay?timeout=' + timeoutMs +
        '&url=' + encodeURIComponent('http://cp.cloudflare.com/generate_204'),
        { signal: AbortSignal.timeout(timeoutMs + 2000) }
      );
      if (!r.ok) return null;
      const d = await r.json();
      return typeof d.delay === 'number' && d.delay > 0 ? d.delay : null;
    } catch {
      return null;
    }
  }

  /**
   * Closes open connections that reached the given key through the selector.
   *
   * Only selector traffic (chains [key, 'proxy']): a site pinned to this key
   * by a domain rule (chains [key]) is routed straight to it, so closing it
   * would only make it reconnect through the very same key.
   * keep(): checked again right before closing — the user may have switched
   * back to this key meanwhile.
   */
  closeConnectionsOf(tag, keep = () => true) {
    // Закреплённый Roblox живёт на своём сервере сам по себе (roblox-route.js)
    const roblox = !this.roblox || !this.roblox.pinned;
    return this.closeConnections((c) => Array.isArray(c.chains) && c.chains.includes(tag) &&
      (c.chains.includes('proxy') || (roblox && c.chains.includes(ROBLOX_OUTBOUND))), keep);
  }

  async closeConnections(match, keep = () => true) {
    let list = [];
    try {
      const r = await this.clash('/connections', { signal: AbortSignal.timeout(4000) });
      if (!r.ok) return 0;
      list = ((await r.json()).connections || []).filter(match);
    } catch {
      return 0;
    }
    if (!keep()) return 0;
    let closed = 0;
    await Promise.all(list.map(async (c) => {
      try {
        const r = await this.clash('/connections/' + encodeURIComponent(c.id), {
          method: 'DELETE', signal: AbortSignal.timeout(3000)
        });
        if (r.ok) closed++;
      } catch { /* соединение могло закрыться само */ }
    }));
    return closed;
  }

  /** The user deleted a key: whatever still goes through it must move. */
  closeConnectionsOfProfile(profileId) {
    if (this.state !== 'running') return Promise.resolve(0);
    return this.closeConnectionsOf(profileTag(profileId));
  }

  async start(profile, mode, settings) {
    // Два запуска одновременно — это два ядра, дерущихся за один сетевой
    // адаптер и один файл кэша. Именно так рождались «Cannot create a file
    // when that file already exists» и «initialize cache-file: timeout».
    if (this.starting || this.preparing) {
      this.log(t('Запуск уже идёт — повторный запрос отброшен'));
      return { ok: false, error: t('Подключение уже выполняется') };
    }
    // Configuration errors must leave an existing working tunnel intact.
    this.validate(profile, mode, settings);
    // `preparing`, not `starting`: while the config is checked the old core
    // is still the live run, and the exit handler treats a core exit during
    // `starting` as part of our own restart. A crash in this window has to
    // be reported like any other.
    this.preparing = true;
    const controller = new AbortController();
    this.startAbort = controller;

    // A fresh Clash API secret for every core. With `proxy` a selector over
    // every saved key, an open API would let any local program — or a web
    // page in a browser without local-network protection, since sing-box
    // answers CORS with '*' — move all new traffic to another key without
    // the window ever knowing.
    settings = Object.assign({}, settings, { clashSecret: crypto.randomBytes(24).toString('hex') });

    // Still before the old core is touched: a key the core rejects must not
    // cost the user a working tunnel
    let cfg;
    try {
      cfg = await this.prepareConfig(profile, mode, settings, controller.signal);
    } catch (e) {
      this.preparing = false;
      if (this.startAbort === controller) this.startAbort = null;
      if (controller.signal.aborted) return { ok: false, cancelled: true };
      throw e;
    }
    this.preparing = false;
    if (controller.signal.aborted) {
      if (this.startAbort === controller) this.startAbort = null;
      return { ok: false, cancelled: true };
    }

    this.starting = true;
    try {
      return await this.startInner(profile, mode, settings, controller.signal, cfg);
    } catch (e) {
      const cancelled = controller.signal.aborted;
      const error = e.message || String(e);
      try { await this.stop({ keepGuards: cancelled || this.killSwitchOn }); }
      catch (cleanupError) {
        this.lastError = cleanupError.message;
        this.setState('error', { error: this.lastError });
        return { ok: false, error: this.lastError };
      }
      if (cancelled) return { ok: false, cancelled: true };
      this.lastError = error;
      this.setState('error', { error });
      return { ok: false, error };
    } finally {
      this.starting = false;
      if (this.startAbort === controller) this.startAbort = null;
    }
  }

  async startInner(profile, mode, settings, signal, cfg) {
    const current = () => signal.throwIfAborted();
    // Where the seconds go. Without this a slow connect left a silent gap in
    // the log: 18 s between the click and the core starting, with nothing to
    // say which step took them.
    const began = Date.now();
    let mark = began;
    const steps = [];
    const step = (name) => {
      const now = Date.now();
      steps.push(name + ' ' + ((now - mark) / 1000).toFixed(1) + t(' с'));
      mark = now;
    };
    // Reject unsupported saved keys before stopping a working tunnel or
    // changing any network state.
    // при перезапуске killswitch не снимаем: иначе на несколько секунд
    // открывается прямой выход в сеть — ровно то, от чего он защищает
    const replacing = Boolean(this.proc);
    if (this.proc) await this.stop({ keepGuards: this.mode === mode });
    await this.exitCleanup;
    current();
    if (replacing) step(t('остановка прошлого ядра'));

    this.profile = profile;
    this.mode = mode;
    this.clashPort = settings.clashPort || 19090;
    this.mixedPort = settings.mixedPort || 2080;
    this.lastError = '';
    this.setState('starting');

    // подчищаем возможные хвосты прошлого запуска
    if (!replacing) {
      const cleaned = await netfix.killOrphanCores(this.paths.coreExe, this.configPath(), signal);
      current();
      step(t('поиск хвостов'));
      // A core of ours may still hold the ports and the adapter; a new one
      // would fail on them, and its mark would hide the old one for good
      if (!cleaned) throw new Error(t('Прошлое ядро ещё работает — повторите подключение'));
    }
    if (mode === 'tun') {
      // адаптер прошлой сессии умирает не мгновенно; если начать раньше,
      // новое ядро молча зависнет на создании туннеля
      const gone = await netfix.waitAdapterGone(settings.tunName || netfix.tunAlias(), 4000, signal);
      current();
      step(t('ожидание адаптера'));
      if (!gone) throw new Error(t('Сетевой адаптер занят прошлым запуском'));
    }

    if (mode !== 'tun' || settings.killSwitch === false) {
      if (this.killSwitchOn) { await netfix.disableKillSwitch(); this.killSwitchOn = false; }
    }
    if (mode !== 'tun' || settings.vpnPriority === false) {
      if (this.priorityApplied) { await netfix.restorePriority(); this.priorityApplied = false; }
    }
    current();

    const file = this.configPath();
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8');

    // Which keys this core can switch between without a restart
    const selector = cfg.outbounds.find((x) => x.tag === 'proxy' && x.type === 'selector');
    const keyTags = new Set(selector ? selector.outbounds : []);
    this.keyPrints = new Map(
      cfg.outbounds.filter((x) => keyTags.has(x.tag)).map((x) => [x.tag, Core.outboundPrint(x)])
    );
    this.clashSecret = settings.clashSecret || '';

    // Конфиг поднимает Roblox придержанным; откроет его verifyRoblox
    const robloxOut = cfg.outbounds.find((x) => x.tag === ROBLOX_OUTBOUND);
    this.robloxTurn += 1;
    clearTimeout(this.robloxTimer);
    this.robloxLive = false;
    this.roblox = null;
    if (robloxOut) {
      const home = robloxHome(settings, new Set((settings.profiles || []).concat(profile).map((p) => p.id)));
      const tag = profileTag(home.pinned ? home.id : profile.id);
      this.roblox = {
        state: 'held', country: null, pinned: home.pinned,
        via: (home.id || !home.pinned) && robloxOut.outbounds.includes(tag) ? tag : null
      };
    }

    if (this.pendingXray) {
      await this.startXray(signal);
      current();
      step(t('запуск Xray'));
    }

    this.log('$ sing-box run  (' + (mode === 'tun' ? t('туннель') : t('системный прокси')) + ', ' + profile.name + ')');

    const proc = spawn(this.paths.coreExe, ['run', '-c', file, '--disable-color'], {
      cwd: path.dirname(this.paths.coreExe),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    this.proc = proc;
    // If the app goes down while this core keeps running, the next start
    // finds it by this mark instead of a 20-second WMI search
    netfix.rememberCore(file, proc.pid);
    const run = { proc, stopped: false, logs: [], exited: false };
    this.run = run;
    const output = (b) => {
      if (this.run !== run) return;
      for (const line of String(b).split(/\r?\n/)) {
        run.logs.push(line);
        if (run.logs.length > LOG_LIMIT) run.logs.shift();
        this.log(line);
      }
    };
    proc.stdout.on('data', output);
    proc.stderr.on('data', output);

    proc.on('error', (e) => {
      if (!proc.pid) run.exited = true;
      if (this.run !== run || run.stopped) return;
      this.lastError = t('Не удалось запустить ядро: ') + e.message;
      this.log(this.lastError);
      // пока идёт запуск, наружу об ошибке сообщает только сам запуск:
      // иначе снаружи планируется повтор поверх ещё не законченной попытки
      if (!this.starting) this.setState('error', { error: this.lastError });
    });

    proc.on('exit', (code) => {
      run.exited = true;
      // the core is gone, whoever stopped it: its mark goes too (only if the
      // mark is still its own, a newer core may have replaced it)
      netfix.forgetCore(file, proc.pid);
      if (this.proc !== proc || this.run !== run || run.stopped) return;
      // Ядро могли остановить мы сами — при перезапуске или повторной попытке.
      // Раньше такой выход считался аварией, снаружи планировался автоповтор,
      // и он стартовал поверх уже поднявшегося туннеля: два ядра дрались за адаптер.
      const wasRunning =
        !this.starting &&
        (this.state === 'running' || this.state === 'starting');
      this.proc = null;
      this.stopStats();
      const clearProxy = this.proxyWasSet;
      this.proxyWasSet = false;
      this.exitCleanup = (async () => {
        if (clearProxy) await netfix.clearSystemProxy();
        if (this.run !== run || run.stopped || this.starting) return;
        if (wasRunning) {
          this.lastError = this.lastError || guessError(run.logs) || (t('Ядро завершилось (код ') + code + ')');
          this.setState('error', { error: this.lastError });
        }
      })().catch((e) => this.log(String(e.message || e)));
    });

    // создание TUN-адаптера на медленной машине занимает заметно дольше
    const ready = await this.waitReady(mode === 'tun' ? 25000 : 15000, run, signal);
    current();
    step(t('запуск ядра'));
    if (!ready) {
      throw new Error(this.lastError || guessError(run.logs) || t('Ядро не ответило вовремя'));
    }

    if (mode === 'proxy') {
      await netfix.setSystemProxy(settings.mixedPort || 2080);
      this.proxyWasSet = true;
      current();
      this.log(t('Системный прокси включён: 127.0.0.1:') + (settings.mixedPort || 2080));
    }

    if (mode === 'tun') {
      const alias = settings.tunName || netfix.tunAlias();

      // Уже запущенные программы помнят, каким интерфейсом ходить к адресу.
      // Сброс кэшей заставляет их принять решение заново.
      await netfix.flushRouteCaches();
      current();

      // Priority and the killswitch are independent: one changes interface
      // metrics, the other adds firewall rules. Each is a PowerShell process
      // with a heavy module (NetTCPIP / NetSecurity, measured at 1–2 s just
      // to load), so they run side by side instead of one after the other.
      // Their guard-file writes are synchronous with no await in between, so
      // they cannot interleave.

      // наш туннель должен быть главным, иначе чужой VPN перетянет маршрут на себя
      const priorityTask = (async () => {
        if (settings.vpnPriority === false) return;
        if (this.priorityApplied) {
          await netfix.refreshTunPriority(alias);
          return;
        }
        const demoted = await netfix.applyPriority(alias);
        this.priorityApplied = true;
        this.log(
          t('Приоритет туннеля: метрика 1') +
          (demoted.length
            ? t(' · подавлены: ') + demoted.map((d) =>
                d.name + t(' (метрика 9000') +
                (d.routes && d.routes.length ? t(', снято маршрутов ') + d.routes.length : '') +
                (d.dns && d.dns.length ? t(', DNS очищен') : '') + ')'
              ).join(', ')
            : '')
        );
      })();

      // всё, что попытается уйти мимо туннеля, брандмауэр не выпустит
      const killSwitchTask = (async () => {
        if (settings.killSwitch === false || this.killSwitchOn) return;
        const ks = await netfix.enableKillSwitch({
          alias,
          coreExe: this.paths.coreExe,
          appExe: this.paths.appExe,
          tunAddr: TUN_IPV4.split('/')[0],
          signal
        });
        // cancelled before the firewall was touched: nothing to record
        if (ks && ks.skipped) return;
        this.killSwitchOn = true;
        this.log(t('Killswitch включён: исходящий трафик мимо туннеля заблокирован'));
        if (ks && ks.disabledProfiles && ks.disabledProfiles.length) {
          const msg =
            t('Брандмауэр Windows выключен (') + ks.disabledProfiles.join(', ') +
            t(') — killswitch не удержит трафик. Включите брандмауэр.');
          this.log(msg);
          this.emit('notice', msg);
        }
      })();

      // allSettled, not all: both must finish (and record their state) before
      // a failure is reported, or start()'s cleanup would run while one of
      // them is still changing the system underneath it
      const results = await Promise.allSettled([priorityTask, killSwitchTask]);
      const failed = results.find((r) => r.status === 'rejected');
      if (failed) throw failed.reason;
      current();
      step(t('маршруты и защита'));
    }

    current();
    if (this.proc !== proc || run.exited) throw new Error(guessError(run.logs) || t('Ядро завершилось во время подключения'));
    this.startedAt = Date.now();
    this.stats = { up: 0, down: 0, upTotal: 0, downTotal: 0, connections: 0 };
    this.startStats();
    this.setState('running');
    this.verifyRoblox();
    this.log(
      t('Подключение за ') + ((Date.now() - began) / 1000).toFixed(1) + t(' с: ') + steps.join(' · ')
    );
    return { ok: true };
  }

  async waitReady(timeoutMs, run, signal) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (this.run !== run || this.proc !== run.proc || run.exited) return false;
      try {
        const r = await this.clash('/version', {
          signal: AbortSignal.any([signal, AbortSignal.timeout(1500)])
        });
        if (r.ok && this.proc === run.proc && !run.exited) return true;
      } catch {
        /* ещё не поднялось */
      }
      await new Promise((res) => setTimeout(res, 300));
    }
    return false;
  }

  /** Снимает всё, что мы навязали системе: killswitch и метрики адаптеров. */
  async releaseGuards() {
    if (this.killSwitchOn) {
      await netfix.disableKillSwitch();
      this.killSwitchOn = false;
      this.log(t('Killswitch снят'));
    }
    if (this.priorityApplied) {
      await netfix.restorePriority();
      this.priorityApplied = false;
    }
  }

  async stop({ keepGuards = false } = {}) {
    if (!this.stopPromise) {
      this.stopPromise = this.stopProcess();
    }
    const pending = this.stopPromise;
    try { await pending; }
    finally { if (this.stopPromise === pending) this.stopPromise = null; }
    if (!keepGuards) await this.releaseGuards();
    this.setState('stopped');
  }

  async stopProcess() {
    this.stopStats();
    clearTimeout(this.robloxTimer);
    this.roblox = null;
    await this.stopXray();
    await this.exitCleanup;
    const proc = this.proc;
    const run = this.run;
    if (proc) {
      this.setState('stopping');
      if (run && run.proc === proc) run.stopped = true;
      const gone = () => proc.exitCode !== null || proc.signalCode !== null || (run && run.exited);
      const wait = (ms) => new Promise((resolve) => {
        if (gone()) return resolve(true);
        const done = () => { clearTimeout(timer); proc.removeListener('exit', done); resolve(gone()); };
        const timer = setTimeout(done, ms);
        proc.once('exit', done);
      });
      if (!gone()) {
        try { proc.kill(); } catch { /* bounded wait below confirms exit */ }
        if (!await wait(1500)) {
          if (Number.isInteger(proc.pid)) await netfix.runCmd('taskkill', ['/F', '/T', '/PID', String(proc.pid)], 5000);
          if (!await wait(5000)) throw new Error(t('Не удалось остановить предыдущее ядро. Повторите отключение.'));
        }
      }
      if (this.proc === proc) this.proc = null;
    }
    if (this.proxyWasSet) {
      await netfix.clearSystemProxy();
      this.proxyWasSet = false;
    }
    this.startedAt = 0;
  }

  /**
   * Статистика. Скорость приходит потоком с /traffic — это 25 байт в секунду.
   * Раньше ради тех же двух чисел раз в секунду выкачивался весь список
   * соединений: на пустом туннеле 16 КБ, а на долгой сессии сотни килобайт,
   * и всё это разбиралось в главном процессе. Итоги и число соединений
   * берём оттуда же, но раз в пять секунд.
   */
  startStats() {
    this.stopStats();
    this.statsAbort = new AbortController();
    this.streamTraffic();
    const run = this.run;

    this.statsTimer = setInterval(async () => {
      try {
        const r = await this.clash('/connections', {
          signal: AbortSignal.timeout(4000)
        });
        if (!r.ok) return;
        const d = await r.json();
        if (this.run !== run || this.state !== 'running') return;
        this.stats.upTotal = d.uploadTotal || 0;
        this.stats.downTotal = d.downloadTotal || 0;
        this.stats.connections = (d.connections || []).length;
        const roblox = (d.connections || []).filter(isRobloxConnection);
        this.robloxLive = roblox.length > 0;
        for (const c of roblox) if (c.metadata.processPath) this.emit('roblox-process', c.metadata.processPath);
      } catch {
        /* ядро могло уйти — увидим по событию exit */
      }
    }, 5000);

    let silent = 0;
    const schedulePing = (ms) => {
      this.pingTimer = setTimeout(async () => {
        const delay = await this.testDelay(silent === 1 ? 3000 : 5000);
        if (this.run !== run || this.state !== 'running') return;
        silent = delay == null ? silent + 1 : 0;
        this.emit('ping', { delay });
        schedulePing(silent === 1 ? PING_CONFIRM_MS : silent || this.robloxLive ? PING_EVERY_ROBLOX_MS : PING_EVERY_MS);
      }, ms);
    };
    schedulePing(PING_EVERY_MS);
    // первая проба сразу после того, как маршруты успели встать
    this.initialPing = setTimeout(() => {
      if (this.run === run && this.state === 'running') this.testDelay().then((delay) => {
        if (this.run === run) this.emit('ping', { delay });
      });
    }, 2500);
  }

  /**
   * /traffic отдаёт по строке JSON в секунду и держит соединение открытым.
   * Если поток оборвался, а туннель жив — переоткрываем.
   */
  async streamTraffic() {
    const ac = this.statsAbort;
    if (!ac) return;
    try {
      const r = await this.clash('/traffic', { signal: ac.signal });
      if (!r.ok || !r.body) throw new Error(t('нет потока'));
      let tail = '';
      for await (const chunk of r.body) {
        tail += Buffer.from(chunk).toString('utf8');
        const lines = tail.split('\n');
        tail = lines.pop();
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const t = JSON.parse(line);
            this.stats.up = Math.max(0, t.up || 0);
            this.stats.down = Math.max(0, t.down || 0);
          } catch { continue; }
          this.emit('stats', { ...this.stats, uptime: this.startedAt ? Date.now() - this.startedAt : 0 });
        }
      }
    } catch {
      /* оборвался — ниже решим, стоит ли возвращаться */
    }
    // this.statsAbort мог смениться на новый — тогда поток уже ведёт другой вызов
    if (this.statsAbort !== ac || ac.signal.aborted) return;
    setTimeout(() => {
      if (this.statsAbort === ac && !ac.signal.aborted) this.streamTraffic();
    }, 1000);
  }

  stopStats() {
    if (this.initialPing) clearTimeout(this.initialPing);
    this.initialPing = null;
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.statsTimer = null;
    if (this.pingTimer) clearTimeout(this.pingTimer);
    this.pingTimer = null;
    if (this.statsAbort) this.statsAbort.abort();
    this.statsAbort = null;
  }

  /**
   * Проверка «а работает ли вообще»: резолв имени и живой HTTP через ядро.
   * Отвечает на вопрос, который иначе выясняется методом тыка в браузере.
   */
  async selfTest() {
    const out = { direct: null, viaCore: null, delay: null, ok: false };
    const port = this.mixedPort || 2080;

    out.delay = await this.testDelay(8000);

    // Главная проверка — обычный запрос, как из браузера: он идёт по системному
    // маршруту, то есть через сам туннель и через правила брандмауэра.
    // Раньше проверка ходила только через петлю в ядро, а ей killswitch
    // разрешён всегда, — и она бодро рапортовала «работает», когда всем
    // остальным приложениям выход был закрыт.
    const direct = await netfix.runCmd(
      'curl',
      ['-s', '-o', 'NUL', '-w', '%{http_code}|%{time_total}', '--max-time', '12',
       'http://cp.cloudflare.com/generate_204'],
      20000
    );
    const [dCode, dTime] = String(direct.stdout || '').trim().split('|');
    out.direct = dCode === '204' || dCode === '200' ? { code: dCode, time: dTime } : null;

    // Вторая проверка — через вход ядра. Она отвечает на вопрос «ядро вообще живо»
    // и вместе с первой различает два разных диагноза.
    const viaCore = await netfix.runCmd(
      'curl',
      ['-s', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '12',
       '-x', 'socks5h://127.0.0.1:' + port, 'http://cp.cloudflare.com/generate_204'],
      20000
    );
    const cCode = String(viaCore.stdout || '').trim();
    out.viaCore = cCode === '204' || cCode === '200' ? { code: cCode } : null;

    out.ok = Boolean(out.direct);
    out.diagnosis = out.direct
      ? t('трафик системы идёт через туннель')
      : out.viaCore
        ? t('ядро работает, но трафик системы наружу не выпускается (killswitch или маршруты)')
        : t('ядро не отдаёт трафик');

    this.log(
      t('Самопроверка: ') + out.diagnosis +
      t(' · системой ') + (out.direct ? out.direct.code + t(' за ') + out.direct.time + t(' с') : t('нет')) +
      t(' · через ядро ') + (out.viaCore ? out.viaCore.code : t('нет')) +
      t(' · задержка ') + (out.delay != null ? out.delay + t(' мс') : t('нет'))
    );
    return out;
  }

  /** Задержка до сервера через Clash API (мс) или null. */
  async testDelay(timeoutMs = 5000) {
    if (this.state !== 'running') return null;
    try {
      const r = await this.clash(
        '/proxies/proxy/delay?timeout=' + timeoutMs +
        '&url=' + encodeURIComponent('http://cp.cloudflare.com/generate_204'),
        { signal: AbortSignal.timeout(timeoutMs + 2000) }
      );
      if (!r.ok) return null;
      const d = await r.json();
      return typeof d.delay === 'number' ? d.delay : null;
    } catch {
      return null;
    }
  }
}

/** Достаём человекочитаемую причину падения из логов ядра. */
function guessError(logs) {
  const tail = logs.slice(-40).join('\n');
  if (/already exists|уже существует/i.test(tail)) {
    return t('Сетевой адаптер занят прошлым запуском');
  }
  if (/cache-file: timeout|initialize cache-file/i.test(tail)) {
    return t('Ядро уже запущено: файл кэша занят другим экземпляром');
  }
  if (/permission denied|access is denied|Отказано в доступе/i.test(tail)) {
    return t('Нет прав администратора для режима туннеля');
  }
  if (/address already in use|Только один раз/i.test(tail)) {
    return t('Порт занят другим приложением');
  }
  if (/decode config|unmarshal|invalid config|parse config/i.test(tail)) {
    return t('Ключ не поддерживается ядром');
  }
  if (/reality|handshake|tls: /i.test(tail)) {
    return t('Сервер отклонил подключение (проверьте ключ)');
  }
  const err = logs.slice(-40).reverse().find((l) => /FATAL|ERROR/i.test(l));
  return err ? err.replace(/^.*?(FATAL|ERROR)\s*/i, '').slice(0, 160) : '';
}

module.exports = { Core };
