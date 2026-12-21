'use strict';
/**
 * Сборка конфигурации sing-box из профиля.
 * Схема — sing-box 1.12+ (новые DNS-сервера, route actions, rule_set).
 */

const fs = require('fs');
const path = require('path');
const { MODULES } = require('./rules');
const { t } = require('../renderer/i18n');
const { orderedDomains, profileTag, isCidr } = require('./domain-rules');
const { ROBLOX_DOMAINS, ROBLOX_CIDRS, ROBLOX_PROCESS_REGEX } = require('./roblox');

const TUN_IPV4 = '172.19.0.1/30';
const TUN_IPV6 = 'fdfe:dcba:9876::1/126';

/** Вход, через который приложение ходит в сеть мимо туннеля (см. buildConfig). */
const DIRECT_INBOUND = 'direct-in';
/**
 * Порт этого входа. Приложение выбирает свободный при первом запуске ядра
 * (core.js) — фиксированный мог оказаться занят, и тогда не поднялось бы
 * всё ядро. Запасной вариант — следующий за портом прокси.
 */
function directPort(o) {
  if (Number(o.directPort)) return Number(o.directPort);
  const next = (Number(o.mixedPort) || 2080) + 1;
  return next === Number(o.clashPort) ? next + 1 : next;
}

/** Вход, через который приложение спрашивает страну выхода (core.js, проверка для Roblox). */
const EXIT_INBOUND = 'exit-in';
/** Выход Roblox: селектор «придержать» / «через сервер». Переключает его core.js. */
const ROBLOX_OUTBOUND = 'roblox';
const ROBLOX_HOLD = 'roblox-hold';
/** Через какой сервер спрашиваем страну: сначала проверяем его здесь, потом пускаем туда Roblox. */
const ROBLOX_EXIT = 'roblox-exit';

/**
 * Сервер, закреплённый за Roblox: { pinned, id }.
 *   pinned = false — не закреплён, Roblox идёт туда же, куда всё остальное;
 *   id = null при pinned — закреплённый сервер удалён: сами на чужую страну
 *   не перескакиваем, замену подбирает roblox-route.js.
 * Правило человека «roblox.com через ключ» — то же закрепление, но младше.
 */
function robloxHome(o, ids) {
  let id = o.robloxPin || null;
  if (!id) {
    const rule = orderedDomains(o.domainRules || [])
      .find(({ domain, target }) => domain === 'roblox.com' && target.type === 'profile');
    id = rule ? rule.target.profileId : null;
  }
  return { pinned: Boolean(id), id: id && ids.has(id) ? id : null };
}

/** Профиль -> outbound sing-box */
function buildOutbound(p, tag, connectTimeout = 30) {
  // Re-read saved links too: older imports silently discarded unknown transports.
  if (p.link) {
    const parsed = require('./parse').parseLink(p.link);
    if (parsed?.error) throw new Error(parsed.error);
    if (parsed) p = parsed;
  }
  if ((p.transport && p.transport.type === 'xhttp') || p.encryption) {
    throw new Error(t('Этот ключ (XHTTP или VLESS Encryption) работает только с ядром Xray — выберите «Авто» или «Xray» в «Дополнительно»'));
  }
  const out = { type: p.type, tag };
  out.server = p.server;
  out.server_port = p.port;
  out.connect_timeout = `${Math.min(120, Math.max(5, Number(connectTimeout) || 30))}s`;

  switch (p.type) {
    case 'vless':
      out.uuid = p.uuid;
      if (p.flow) out.flow = p.flow;
      out.packet_encoding = 'xudp';
      break;
    case 'vmess':
      out.uuid = p.uuid;
      out.security = p.security || 'auto';
      out.alter_id = p.alter_id || 0;
      out.packet_encoding = 'xudp';
      break;
    case 'trojan':
      out.password = p.password;
      break;
    case 'shadowsocks':
      out.method = p.method;
      out.password = p.password;
      break;
    case 'hysteria2':
      out.password = p.password;
      if (p.obfs && p.obfs.type) out.obfs = { type: p.obfs.type, password: p.obfs.password || '' };
      break;
    default:
      throw new Error(t('Неподдерживаемый тип ключа: ') + p.type);
  }

  if (p.tls && p.tls.enabled) {
    const tls = { enabled: true };
    if (p.tls.server_name) tls.server_name = p.tls.server_name;
    if (p.tls.insecure) tls.insecure = true;
    if (p.tls.alpn && p.tls.alpn.length) tls.alpn = p.tls.alpn;
    if (p.tls.utls && p.tls.utls.enabled) {
      tls.utls = { enabled: true, fingerprint: p.tls.utls.fingerprint || 'firefox' };
    }
    if (p.tls.reality && p.tls.reality.enabled) {
      tls.reality = {
        enabled: true,
        public_key: p.tls.reality.public_key,
        short_id: p.tls.reality.short_id || ''
      };
      // Reality всегда идёт с подделкой отпечатка TLS
      if (!tls.utls) tls.utls = { enabled: true, fingerprint: 'firefox' };
    }
    out.tls = tls;
  }

  if (p.transport && p.transport.type) out.transport = p.transport;
  return out;
}

/**
 * @param {object} args
 * @param {object} args.profile   нормализованный профиль (см. parse.js)
 * @param {object[]} args.profiles все сохранённые ключи: каждый становится
 *                               выходом ядра, между ними переключает селектор
 * @param {'tun'|'proxy'} args.mode
 * @param {object} args.opts      настройки приложения
 * @param {object} args.paths     { srss }
 */
function buildConfig({ profile, profiles = [], mode, opts, paths }) {
  const o = Object.assign(
    {
      mixedPort: 2080,
      clashPort: 19090,
      clashSecret: '',
      allowLan: false,
      ipv6: false,
      tunStack: 'gvisor',
      tunName: 'EVA',
      mtu: 9000,
      bypassPrivate: true,
      splitMode: 'off',
      splitApps: [],
      domainRules: [],
      robloxGuard: false,
      robloxPin: null,
      dnsRemote: 'https://1.1.1.1/dns-query',
      dnsDirect: '77.88.8.8',
      logLevel: 'info'
    },
    opts || {}
  );

  const srss = (paths && paths.srss) || '';
  const ruleSets = [];
  const routeRules = [];
  const dnsRules = [];

  // --- DNS ---
  const dnsServers = [];
  const remote = String(o.dnsRemote || '').trim();
  if (remote.startsWith('https://')) {
    const u = new URL(remote);
    dnsServers.push({
      type: 'https',
      tag: 'dns-remote',
      server: u.hostname,
      server_port: u.port ? Number(u.port) : undefined,
      path: (u.pathname && u.pathname !== '/' ? u.pathname : '/dns-query') + u.search,
      detour: 'proxy',
      domain_resolver: 'dns-direct'
    });
  } else {
    dnsServers.push({ type: 'udp', tag: 'dns-remote', server: remote || '1.1.1.1', detour: 'proxy' });
  }
  dnsServers.push({ type: 'udp', tag: 'dns-direct', server: String(o.dnsDirect || '77.88.8.8') });
  dnsServers.push({ type: 'hosts', tag: 'dns-hosts' });

  const config = {
    log: { level: o.logLevel, timestamp: true },
    dns: {
      servers: dnsServers,
      rules: dnsRules,
      final: 'dns-remote',
      strategy: o.ipv6 ? 'prefer_ipv4' : 'ipv4_only',
      independent_cache: true
    },
    inbounds: [],
    outbounds: [{ type: 'direct', tag: 'direct' }],
    route: {
      rules: routeRules,
      rule_set: ruleSets,
      final: 'proxy',
      auto_detect_interface: true,
      default_domain_resolver: { server: 'dns-direct' }
    },
    experimental: {
      clash_api: {
        external_controller: '127.0.0.1:' + o.clashPort,
        secret: o.clashSecret || '',
        // Without this sing-box answers CORS with '*'. No web page has the
        // API's own origin, so no page script can call it even before the
        // secret is checked.
        access_control_allow_origin: ['http://127.0.0.1:' + o.clashPort]
      }
    }
  };

  // --- Outbounds: every saved key lives in the same core ---
  //
  // A server switch used to restart the whole core: kill the process, wait
  // for the TUN adapter to go away, create a new one, re-apply the firewall
  // rules. Measured on real logs: 16 s median, 62 s worst case, and the
  // killswitch kept every packet blocked the whole time, so every game and
  // call dropped. Now each key is its own outbound and `proxy` is a selector
  // over them: a switch is one Clash API call and the tunnel stays up.
  //
  // interrupt_exist_connections stays off: connections that are already
  // open keep their path, so a running game is not kicked out. Only new
  // connections go through the new server.
  const keyTags = [];
  // Ключи, которые ведёт Xray (xray.js): для sing-box это локальный SOCKS,
  // поднятый ядром Xray на loopback. Порты раздаёт core.js.
  const xrayPorts = o.xrayPorts || {};
  const addKey = (p, required) => {
    const tag = profileTag(p.id);
    if (keyTags.includes(tag)) return tag;
    try {
      config.outbounds.push(
        tag in xrayPorts
          ? { type: 'socks', tag, server: '127.0.0.1', server_port: xrayPorts[tag], version: '5' }
          : buildOutbound(p, tag, o.connectTimeout)
      );
    } catch (e) {
      // A broken saved key must not take the working one down with it
      if (required) throw e;
      return null;
    }
    keyTags.push(tag);
    return tag;
  };
  const activeTag = addKey(profile, true);
  for (const p of profiles) addKey(p, false);
  config.outbounds.unshift({
    type: 'selector',
    tag: 'proxy',
    outbounds: keyTags,
    default: activeTag,
    interrupt_exist_connections: false
  });

  // No cache_file on purpose. All our rule sets are local, so the cache held
  // nothing but the selector's last choice, and sing-box restores that choice
  // over `default` (protocol/group/selector.go, Start). A key picked while
  // disconnected would lose to the one from the previous session, and the
  // first connections would leave through the wrong country.

  // --- Inbounds ---
  const listen = o.allowLan ? '0.0.0.0' : '127.0.0.1';
  config.inbounds.push({
    type: 'mixed',
    tag: 'mixed-in',
    listen,
    listen_port: o.mixedPort
  });
  // Служебный вход только для самого приложения: всё, что приходит сюда,
  // уходит мимо туннеля. Нужен для загрузки подписок, когда VPN уже включён:
  // часть серверов подписок рвёт соединение с адресов других наших серверов
  // (85.198.101.201:2096 отвечал ECONNRESET через выход в Нидерландах), а
  // обычный запрос приложения при поднятом TUN идёт как раз через туннель.
  // Всегда на loopback, даже с «доступом из локальной сети».
  config.inbounds.push({
    type: 'mixed',
    tag: DIRECT_INBOUND,
    listen: '127.0.0.1',
    listen_port: directPort(o)
  });

  if (mode === 'tun') {
    const tun = {
      type: 'tun',
      tag: 'tun-in',
      interface_name: o.tunName || 'EVA',
      address: o.ipv6 ? [TUN_IPV4, TUN_IPV6] : [TUN_IPV4],
      mtu: o.mtu,
      auto_route: true,
      strict_route: true,
      stack: o.tunStack
    };
    config.inbounds.push(tun);
  }

  // --- Правила маршрутизации ---
  // Разбор нужен целиком, включая UDP: без него правило protocol=dns ниже
  // никогда не срабатывает, запросы имён уходят в никуда и перестаёт
  // открываться всё. Проверено опытом: сужение разбора до TCP убивает DNS.
  routeRules.push({ action: 'sniff' });
  routeRules.push({ inbound: [DIRECT_INBOUND], action: 'route', outbound: 'direct' });
  // Ядро Xray само ходит к серверам ключей — его трафик мимо туннеля, иначе
  // он вернулся бы в sing-box и по selector'у снова в Xray. Правило по полному
  // пути (имя xray.exe мог бы носить и чужой процесс) и без учёта регистра —
  // по той же причине, что и раздельное туннелирование ниже.
  if (o.xrayExe && Object.keys(xrayPorts).length) {
    const xrayPath = ['(?i)^' + String(o.xrayExe).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'];
    routeRules.push({ process_path_regex: xrayPath, action: 'route', outbound: 'direct' });
    dnsRules.push({ process_path_regex: xrayPath.slice(), action: 'route', server: 'dns-direct' });
  }
  // Перехват по порту — подстраховка на случай, если разбор не успел
  // определить протокол: DNS всегда ходит на 53.
  routeRules.push({ port: [53], action: 'hijack-dns' });
  routeRules.push({ protocol: 'dns', action: 'hijack-dns' });
  // Windows-специфика: NetBIOS/LLMNR/mDNS мимо туннеля, иначе локальная сеть тормозит
  routeRules.push({ network: 'udp', port: [135, 137, 138, 139, 5353], action: 'reject' });

  // Explicit site routes precede application modes and built-in modules.
  // Each selected key is an independent outbound in the same core process.
  const domainEntries = orderedDomains(o.domainRules);
  const availableProfiles = new Map(profiles.map((p) => [p.id, p]));
  availableProfiles.set(profile.id, profile);

  // Roblox только через VPN (roblox.js). Правила стоят раньше всего, что
  // умеет отправить трафик мимо туннеля: правил сайтов, списка программ,
  // «Российские сайты мимо VPN» (часть CDN Roblox — на российских адресах) и
  // режима «только выбранные». Своё правило человека для сайтов Roblox
  // меняет здесь только то, через какой ключ идти; «напрямую» не действует.
  // Сервер у Roblox свой (robloxPin) и от активного не зависит: человек
  // переключает страну для всего остального, а Roblox видит прежнюю.
  if (o.robloxGuard) {
    const own = domainEntries.filter(({ domain }) =>
      ROBLOX_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d)));
    // Ключ из правила удалён — сайт закрыт, а не уходит через другую страну (как и ниже)
    const blocked = own.filter(({ target }) => target.type === 'block' ||
      (target.type === 'profile' && !availableProfiles.has(target.profileId))).map(({ domain }) => domain);
    if (blocked.length) {
      routeRules.push({ domain_suffix: blocked, action: 'reject' });
      dnsRules.push({ domain_suffix: blocked, action: 'predefined', rcode: 'NXDOMAIN' });
    }
    const home = robloxHome(o, availableProfiles).id;
    const homeTag = home && keyTags.includes(profileTag(home)) ? profileTag(home) : activeTag;

    // Заведомо закрытый порт на этом же компьютере: соединение обрывается
    // сразу и никуда не уходит. С него селектор и стартует — Roblox откроется,
    // только когда core.js убедится, что у сервера не российский адрес.
    config.outbounds.push({ type: 'socks', tag: ROBLOX_HOLD, server: '127.0.0.1', server_port: 9, version: '5', connect_timeout: '1s' });
    config.outbounds.push({
      type: 'selector', tag: ROBLOX_OUTBOUND, outbounds: [ROBLOX_HOLD, ...keyTags], default: ROBLOX_HOLD,
      interrupt_exist_connections: false
    });
    config.outbounds.push({
      type: 'selector', tag: ROBLOX_EXIT, outbounds: keyTags.slice(), default: homeTag, interrupt_exist_connections: false
    });
    config.inbounds.push({ type: 'mixed', tag: EXIT_INBOUND, listen: '127.0.0.1', listen_port: Number(o.exitPort) || directPort(o) + 1 });
    // Проверка идёт ровно тем путём, каким пойдёт Roblox
    routeRules.splice(1, 0, { inbound: [EXIT_INBOUND], action: 'route', outbound: ROBLOX_EXIT });

    routeRules.push({ process_path_regex: ROBLOX_PROCESS_REGEX.slice(), action: 'route', outbound: ROBLOX_OUTBOUND });
    routeRules.push({ domain_suffix: ROBLOX_DOMAINS.slice(), action: 'route', outbound: ROBLOX_OUTBOUND });
    // Игровые серверы приходят адресом, без имени
    routeRules.push({ ip_cidr: ROBLOX_CIDRS.slice(), action: 'route', outbound: ROBLOX_OUTBOUND });
    // Имена — тем же путём: иначе ближайший узел CDN подбирался бы для страны активного сервера
    dnsServers.push({ ...dnsServers[0], tag: 'dns-roblox', detour: ROBLOX_OUTBOUND });
    dnsRules.push({ process_path_regex: ROBLOX_PROCESS_REGEX.slice(), action: 'route', server: 'dns-roblox' });
    dnsRules.push({ domain_suffix: ROBLOX_DOMAINS.slice(), action: 'route', server: 'dns-roblox' });
  }

  const installedDns = new Set();
  for (const { domain, target } of domainEntries) {
    // Адрес сопоставляется по IP назначения; DNS-правило ему не нужно —
    // имени, которое надо разрешать, у такого соединения нет
    const ipRule = isCidr(domain);
    const match = ipRule ? { ip_cidr: [domain] } : { domain_suffix: [domain] };
    let outbound = target.type === 'direct' ? 'direct' : 'proxy';
    let dnsServer = target.type === 'direct' ? 'dns-direct' : 'dns-remote';
    const chosen = target.type === 'profile' ? availableProfiles.get(target.profileId) : null;
    const chosenTag = chosen ? addKey(chosen, false) : null;
    if (target.type === 'block' || (target.type === 'profile' && !chosenTag)) {
      // A deleted (or unreadable) subscription/key must not silently fall
      // back to another country or expose the connection directly.
      routeRules.push({ ...match, action: 'reject' });
      if (!ipRule) dnsRules.push({ domain_suffix: [domain], action: 'predefined', rcode: 'NXDOMAIN' });
      continue;
    }
    if (chosenTag) {
      // Bound to one key, even when that key is the active one: `proxy` is a
      // selector now and follows every server switch, this route must not.
      outbound = chosenTag;
      dnsServer = 'dns-' + chosenTag;
      if (!installedDns.has(dnsServer)) {
        dnsServers.push({ ...dnsServers[0], tag: dnsServer, detour: chosenTag });
        installedDns.add(dnsServer);
      }
    }
    routeRules.push({ ...match, action: 'route', outbound });
    if (!ipRule) dnsRules.push({ domain_suffix: [domain], action: 'route', server: dnsServer });
  }
  if (domainEntries.length) config.dns.reverse_mapping = true;

  if (o.bypassPrivate) {
    routeRules.push({ ip_is_private: true, action: 'route', outbound: 'direct' });
    if (srss) {
      ruleSets.push({ type: 'local', tag: 'geosite-private', format: 'binary', path: path.join(srss, 'geosite-private.srs') });
      dnsRules.push({ rule_set: ['geosite-private'], action: 'route', server: 'dns-direct' });
      routeRules.push({ rule_set: ['geosite-private'], action: 'route', outbound: 'direct' });
    }
  }

  // --- раздельное туннелирование по программам ---
  //
  // Сопоставляем регулярным выражением по пути, а не полем process_name.
  // Причина измерена: process_name сравнивает имя посимвольно, и запись
  // ESCAPEFROMTARKOV.EXE не совпадает с файлом EscapeFromTarkov.exe —
  // правило молча не срабатывает, а человек уверен, что игра выведена.
  // Флаг (?i) снимает вопрос регистра целиком.
  const splitApps = [];
  for (const raw of (Array.isArray(o.splitApps) ? o.splitApps : [])) {
    const name = String(raw || '').trim().replace(/^.*[\\/]/, '');
    if (name && !splitApps.some((x) => x.toLowerCase() === name.toLowerCase())) splitApps.push(name);
  }
  const splitMode = splitApps.length ? o.splitMode : 'off';
  // [\/] — «слэш любого вида»: привязка к имени файла, чтобы program.exe
  // не ловился внутри notprogram.exe
  const splitRegex = splitApps.map(
    (n) => '(?i)[\\\\/]' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'
  );

  // Application exclusions precede presets. Explicit site rules above
  // still take priority, as shown in the split tunneling panel.
  if (splitMode === 'exclude') {
    routeRules.push({ process_path_regex: splitRegex.slice(), action: 'route', outbound: 'direct' });
    dnsRules.push({ process_path_regex: splitRegex.slice(), action: 'route', server: 'dns-direct' });
  }

  // --- модули блокировок и обходов (см. rules.js) ---
  // DIRECT-правила идут первыми: то, что уходит мимо VPN, важнее того, что режется
  for (const mod of MODULES.filter((m) => m.action === 'direct')) {
    if (!o[mod.key]) continue;

    // Обход по имени процесса и по распознанному протоколу: домены тут ни при
    // чём, важно кто именно ходит и чем. DNS у таких программ тоже уводим
    // напрямую, иначе имя трекера резолвится через туннель, а идут к нему мимо.
    let byWho = false;
    if (mod.processes && mod.processes.length) {
      routeRules.push({ process_name: mod.processes.slice(), action: 'route', outbound: 'direct' });
      dnsRules.push({ process_name: mod.processes.slice(), action: 'route', server: 'dns-direct' });
      byWho = true;
    }
    if (mod.protocols && mod.protocols.length) {
      routeRules.push({ protocol: mod.protocols.slice(), action: 'route', outbound: 'direct' });
      byWho = true;
    }
    // Адреса — подстраховка правила по процессу (игры Valve: ретрансляторы матчей)
    if (mod.cidrs && mod.cidrs.length) {
      routeRules.push({ ip_cidr: mod.cidrs.slice(), action: 'route', outbound: 'direct' });
    }
    if (byWho) continue;

    const rule = { action: 'route', outbound: 'direct' };
    if (mod.suffixes) rule.domain_suffix = mod.suffixes.slice();
    if (mod.domains) rule.domain_suffix = (rule.domain_suffix || []).concat(mod.domains);
    routeRules.push(rule);
    dnsRules.push({ domain_suffix: rule.domain_suffix.slice(), action: 'route', server: 'dns-direct' });
    // Набора нет (сборка без fetch-core) — ядро не запустилось бы, правило пропускаем
    if (mod.ruleSet && srss && fs.existsSync(path.join(srss, mod.ruleSet + '.srs'))) {
      if (!ruleSets.some((r) => r.tag === mod.ruleSet)) {
        ruleSets.push({ type: 'local', tag: mod.ruleSet, format: 'binary', path: path.join(srss, mod.ruleSet + '.srs') });
      }
      routeRules.push({ rule_set: [mod.ruleSet], action: 'route', outbound: 'direct' });
    }
  }

  for (const mod of MODULES.filter((m) => m.action === 'reject')) {
    if (!o[mod.key]) continue;
    if (mod.domains && mod.domains.length) {
      routeRules.push({ domain_suffix: mod.domains.slice(), action: 'reject' });
      dnsRules.push({ domain_suffix: mod.domains.slice(), action: 'predefined', rcode: 'NXDOMAIN' });
    }
  }

  // Режим «только выбранные»: перечисленные уходят в туннель, всё
  // остальное — мимо. Правило стоит после блокировок, поэтому фильтры
  // на туннельные программы продолжают действовать.
  if (splitMode === 'include') {
    routeRules.push({ process_path_regex: splitRegex.slice(), action: 'route', outbound: 'proxy' });
    dnsRules.push({ process_path_regex: splitRegex.slice(), action: 'route', server: 'dns-remote' });
    config.route.final = 'direct';
    config.dns.final = 'dns-direct';
  }

  if (!o.ipv6) {
    routeRules.push({ ip_version: 6, action: 'reject' });
  }

  return config;
}

module.exports = {
  buildConfig, buildOutbound, TUN_IPV4, TUN_IPV6, directPort, DIRECT_INBOUND, EXIT_INBOUND, ROBLOX_OUTBOUND, ROBLOX_HOLD, ROBLOX_EXIT,
  robloxHome
};
