'use strict';
/**
 * Второе ядро — Xray — рядом с sing-box.
 *
 * Туннель, правила, kill switch и переключение серверов остаются за sing-box:
 * это выстраданная часть приложения, и дублировать её во втором ядре незачем.
 * Xray нужен только как «переводчик» для ключей, которые sing-box не умеет:
 *  - XHTTP (транспорта нет в sing-box вовсе);
 *  - VLESS Encryption (encryption ≠ none);
 *  - REALITY на Xray ≥ 26.9.8: сервер требует в ClientHello гибридный ключ
 *    X25519MLKEM768, а sing-box его вырезает (SagerNet/sing-box#4520) — на
 *    таких серверах sing-box получает «reality verification failed».
 * Для каждого такого ключа Xray поднимает SOCKS на loopback, а sing-box видит
 * этот ключ как обычный socks-выход. Трафик самого Xray sing-box отпускает
 * мимо туннеля правилом по процессу (см. config.js).
 */

const XRAY_EXE = 'xray.exe';

function num(v, def) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
}

function b64(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(s + '='.repeat((4 - (s.length % 4)) % 4), 'base64').toString('utf8');
}

/** Протоколы, которые Xray умеет как клиент. Hysteria2 всегда остаётся за sing-box. */
const XRAY_PROTOCOLS = ['vless://', 'vmess://', 'trojan://', 'ss://'];

/**
 * Нужно ли ключу ядро Xray.
 * mode: 'auto' — только то, что sing-box не умеет; 'xray' — всё, что Xray умеет;
 * 'sing-box' — никогда (ключи, которые sing-box не умеет, просто не подключатся).
 */
function needsXray(link, mode = 'auto') {
  const l = String(link || '').trim();
  if (mode === 'sing-box' || !XRAY_PROTOCOLS.some((p) => l.startsWith(p))) return false;
  if (mode === 'xray') return true;
  const q = linkQuery(l);
  if (!q) return false;
  const net = String(q.get('type') || '').toLowerCase();
  if (net === 'xhttp' || net === 'splithttp') return true;
  const enc = q.get('encryption');
  if (l.startsWith('vless://') && enc && enc !== 'none') return true;
  // 3x-ui ≥ 3.9 сам помечает такие ключи; Xray-сервер с ML-KEM sing-box не пустит
  if (q.get('support-x25519mlkem768') === 'true' || q.get('pqv')) return true;
  return false;
}

function linkQuery(link) {
  if (link.startsWith('vmess://')) {
    try {
      const j = JSON.parse(b64(link.slice(8)));
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries({ type: j.net, path: j.path, host: j.host, sni: j.sni, alpn: j.alpn, fp: j.fp, security: j.tls, mode: j.mode })) {
        if (v) q.set(k, String(v));
      }
      return q;
    } catch {
      return null;
    }
  }
  try {
    return new URL(link).searchParams;
  } catch {
    return null;
  }
}

/** Настройки транспорта и защиты Xray из параметров ссылки */
function streamSettings(q, defaultSni) {
  const network = String(q.get('type') || 'tcp').toLowerCase().replace(/^splithttp$/, 'xhttp');
  const security = String(q.get('security') || 'none').toLowerCase();
  const s = { network: network === 'raw' ? 'tcp' : network, security };
  const path = q.get('path') || '';
  const host = q.get('host') || '';
  const sni = q.get('sni') || q.get('peer') || defaultSni || '';
  const fp = q.get('fp') || 'firefox';

  if (security === 'reality') {
    s.realitySettings = {
      serverName: sni, fingerprint: fp, publicKey: q.get('pbk') || '',
      shortId: q.get('sid') || '', spiderX: q.get('spx') || ''
    };
    if (q.get('pqv')) s.realitySettings.mldsa65Verify = q.get('pqv');
  } else if (security === 'tls') {
    s.tlsSettings = { serverName: sni, fingerprint: fp, allowInsecure: q.get('allowInsecure') === '1' || q.get('insecure') === '1' };
    if (q.get('alpn')) s.tlsSettings.alpn = q.get('alpn').split(',').map((x) => x.trim()).filter(Boolean);
  } else if (security !== 'none') {
    throw new Error('Неподдерживаемая защита соединения в ключе: ' + security);
  }

  switch (s.network) {
    case 'tcp':
      if (q.get('headerType') === 'http') {
        s.tcpSettings = { header: { type: 'http', request: { path: [path || '/'], headers: host ? { Host: [host] } : {} } } };
      }
      break;
    case 'ws':
      s.wsSettings = { path: path || '/', host };
      break;
    case 'httpupgrade':
      s.httpupgradeSettings = { path: path || '/', host };
      break;
    case 'grpc':
      s.grpcSettings = { serviceName: q.get('serviceName') || q.get('servicename') || path || '', multiMode: q.get('mode') === 'multi' };
      break;
    case 'xhttp': {
      s.xhttpSettings = { path: path || '/', host, mode: q.get('mode') || 'auto' };
      if (q.get('extra')) {
        try {
          s.xhttpSettings.extra = JSON.parse(q.get('extra'));
        } catch { /* битый extra не должен ронять ключ — без него XHTTP работает с умолчаниями */ }
      }
      break;
    }
    case 'http':
    case 'h2':
      s.network = 'xhttp';
      s.xhttpSettings = { path: path || '/', host, mode: 'auto' };
      break;
    default:
      throw new Error('Транспорт ключа не поддерживается ядром Xray: ' + s.network);
  }
  return s;
}

/** Ссылка → outbound Xray (без tag) */
function xrayOutbound(link) {
  const l = String(link || '').trim();
  if (l.startsWith('vless://') || l.startsWith('trojan://')) {
    const u = new URL(l);
    const q = u.searchParams;
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const port = num(u.port, 443);
    const secret = decodeURIComponent(u.username || '');
    if (!secret || !host) throw new Error('В ключе не хватает адреса или идентификатора');
    if (l.startsWith('vless://')) {
      return {
        protocol: 'vless',
        settings: { vnext: [{ address: host, port, users: [{ id: secret, encryption: q.get('encryption') || 'none', flow: q.get('flow') || '' }] }] },
        streamSettings: streamSettings(q, host)
      };
    }
    if (!q.get('security')) q.set('security', 'tls');
    return {
      protocol: 'trojan',
      settings: { servers: [{ address: host, port, password: secret }] },
      streamSettings: streamSettings(q, host)
    };
  }
  if (l.startsWith('vmess://')) {
    const j = JSON.parse(b64(l.slice(8)));
    return {
      protocol: 'vmess',
      settings: { vnext: [{ address: String(j.add), port: num(j.port, 443), users: [{ id: String(j.id), alterId: num(j.aid, 0), security: j.scy || 'auto' }] }] },
      streamSettings: streamSettings(linkQuery(l), j.sni || j.host || j.add)
    };
  }
  if (l.startsWith('ss://')) {
    let rest = l.slice(5).split('#')[0].split('?')[0];
    let creds;
    let hostPart;
    if (rest.includes('@')) {
      const at = rest.lastIndexOf('@');
      const user = rest.slice(0, at);
      creds = user.includes(':') ? decodeURIComponent(user) : b64(user);
      hostPart = rest.slice(at + 1);
    } else {
      const dec = b64(rest);
      const at = dec.lastIndexOf('@');
      creds = dec.slice(0, at);
      hostPart = dec.slice(at + 1);
    }
    const ci = creds.indexOf(':');
    const hi = hostPart.lastIndexOf(':');
    return {
      protocol: 'shadowsocks',
      settings: { servers: [{ address: hostPart.slice(0, hi).replace(/^\[|\]$/g, ''), port: num(hostPart.slice(hi + 1), 443), method: creds.slice(0, ci), password: creds.slice(ci + 1) }] }
    };
  }
  throw new Error('Этот ключ ядро Xray не поддерживает');
}

/**
 * Конфиг Xray для набора ключей.
 * entries: [{ tag, link, port }] — на каждый ключ свой SOCKS на 127.0.0.1:port.
 * Ключ, который не собрался, пропускается: он не должен ронять остальные.
 * Возвращает { config, ports: {tag: port}, errors: {tag: message} }.
 */
function buildXrayConfig(entries, { logLevel = 'warning', dns = ['77.88.8.8', '1.1.1.1'] } = {}) {
  const inbounds = [];
  const outbounds = [];
  const rules = [];
  const ports = {};
  const errors = {};
  for (const e of entries) {
    let out;
    try {
      out = xrayOutbound(e.link);
    } catch (err) {
      errors[e.tag] = err.message;
      continue;
    }
    // Адрес сервера ключа Xray разрешает сам, своим DNS: системный резолвер
    // Windows отправил бы запрос в туннель, а туннель — обратно в этот же ключ
    out.streamSettings = Object.assign({}, out.streamSettings, { sockopt: { domainStrategy: 'UseIPv4' } });
    outbounds.push(Object.assign({ tag: 'x-' + e.tag }, out));
    inbounds.push({ tag: 'in-' + e.tag, listen: '127.0.0.1', port: e.port, protocol: 'socks', settings: { udp: true, ip: '127.0.0.1' } });
    rules.push({ type: 'field', inboundTag: ['in-' + e.tag], outboundTag: 'x-' + e.tag });
    ports[e.tag] = e.port;
  }
  // Без выхода «по умолчанию» Xray отправил бы непривязанный трафик первым ключом;
  // такого трафика нет (каждый вход привязан), но пусть лучше будет блок
  outbounds.push({ tag: 'block', protocol: 'blackhole' });
  return {
    config: {
      log: { loglevel: logLevel },
      dns: { servers: dns.filter(Boolean), queryStrategy: 'UseIPv4' },
      inbounds,
      outbounds,
      routing: { domainStrategy: 'AsIs', rules }
    },
    ports,
    errors
  };
}

module.exports = { needsXray, xrayOutbound, buildXrayConfig, XRAY_EXE };
