'use strict';

/**
 * «Пинг до сервера» — время одного круга туда-обратно до нашего сервера.
 *
 * Раньше в окне стояло время проверочного запроса через ядро (Clash API,
 * /delay): соединение с сервером, рукопожатие защищённого канала и сам
 * HTTP-запрос — три круга, а не один. Люди видели 180 мс там, где до сервера
 * 60, и думали, что столько же будет в игре (владелец 11.12: «люди не
 * понимают, что это пинг по серверу… выставь где-то около 60»).
 *
 * Два способа, оба про один круг:
 *  - VPN выключен — меряем установку TCP-соединения с самим сервером: это
 *    ровно один круг, честнее не придумать.
 *  - VPN включён — прямое соединение из приложения в режиме туннеля ушло бы в
 *    тот же туннель и показало бы ерунду. Тогда берём проверку ядра через
 *    нужный выход и делим на три круга, из которых она состоит.
 *
 * Если на компьютере поднят чужой туннель (другой VPN), он принимает
 * соединение сам, на месте, и прямой замер даёт 1–2 мс. До сервера в другом
 * городе так не бывает — такой ответ отбрасываем: прочерк честнее.
 */

const net = require('net');
const dns = require('dns').promises;
const { profileTag } = require('./domain-rules');

/** Сколько кругов в проверочном запросе ядра: TCP, рукопожатие, HTTP. */
const URL_TEST_ROUND_TRIPS = 3;
/** Быстрее не бывает до сервера в другом городе: это ответил локальный туннель */
const IMPLAUSIBLE_MS = 3;

function fromUrlTest(delay) {
  if (typeof delay !== 'number' || delay <= 0) return null;
  return Math.max(1, Math.round(delay / URL_TEST_ROUND_TRIPS));
}

/** Время установки TCP-соединения, мс; null — не ответил. DNS в замер не входит. */
async function tcpRtt(host, port, timeoutMs = 2500) {
  let address = host;
  try {
    if (!net.isIP(host)) address = (await dns.lookup(host)).address;
  } catch {
    return null;
  }
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const socket = net.connect({ host: address, port: Number(port) });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeoutMs, () => done(null));
    socket.once('error', () => done(null));
    socket.once('connect', () => done(Math.max(1, Math.round(Number(process.hrtime.bigint() - started) / 1e6))));
  });
}

function isLoopback(host) {
  return host === 'localhost' || /^127\./.test(host) || host === '::1';
}

/** Не больше limit задач одновременно: десяток серверов не должен открыть десяток сокетов разом. */
async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Пинг каждого ключа: { [id]: мс | null }.
 * core — запущенное ядро или null; у запущенного каждый сохранённый ключ —
 * отдельный выход, и проверить можно любой, не переключаясь на него.
 */
async function pingProfiles(profiles, core) {
  const running = core && core.state === 'running';
  const list = profiles.filter((p) => p && p.server && p.port);
  const values = await pool(list, 6, (p) =>
    running
      ? core.probeOutbound(profileTag(p.id), 4000).then(fromUrlTest)
      : tcpRtt(p.server, p.port).then((ms) => (ms != null && ms < IMPLAUSIBLE_MS && !isLoopback(p.server) ? null : ms))
  );
  const out = {};
  list.forEach((p, i) => { out[p.id] = values[i]; });
  return out;
}

module.exports = { fromUrlTest, tcpRtt, pingProfiles };
