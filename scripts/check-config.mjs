/**
 * Самопроверка: разбираем эталонные ссылки, собираем конфиги для обоих режимов
 * и скармливаем их `sing-box check`. Ловит расхождения со схемой ядра при обновлении.
 *
 * Запуск: node scripts/check-config.mjs
 */

import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { removeFixtureDirectory } = require('./fixture-files.cjs');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parseLink, parseMany } = require(path.join(ROOT, 'src/main/parse.js'));
const { buildConfig } = require(path.join(ROOT, 'src/main/config.js'));
const { profileTag } = require(path.join(ROOT, 'src/main/domain-rules.js'));
const { Core } = require(path.join(ROOT, 'src/main/core.js'));

const CORE = path.join(ROOT, 'core', 'sing-box.exe');
const SRSS = path.join(ROOT, 'core', 'srss');
const PBK = 'qF79-3Hn7wBEfANaVGjJTNEAEDwUfxffj5Y0mcpUTxc'; // случайный публичный ключ для проверки схемы

const LINKS = [
  ['vless + reality + vision', `vless://11111111-2222-3333-4444-555555555555@example.com:443?encryption=none&security=reality&sni=www.microsoft.com&fp=chrome&pbk=${PBK}&sid=ab&type=tcp&flow=xtls-rprx-vision#Reality`],
  ['vless + ws + tls', 'vless://11111111-2222-3333-4444-555555555555@example.com:443?encryption=none&security=tls&sni=a.example.com&type=ws&path=%2Fws&host=a.example.com#WS'],
  ['vless + grpc', 'vless://11111111-2222-3333-4444-555555555555@example.com:443?encryption=none&security=tls&type=grpc&serviceName=grpcsvc#GRPC'],
  ['vmess', 'vmess://' + Buffer.from(JSON.stringify({ v: '2', ps: 'VM', add: 'example.com', port: '443', id: '11111111-2222-3333-4444-555555555555', aid: '0', net: 'ws', path: '/p', host: 'example.com', tls: 'tls', scy: 'auto' })).toString('base64')],
  ['trojan', 'trojan://password123@example.com:443?security=tls&sni=example.com&type=tcp#TJ'],
  ['shadowsocks', 'ss://' + Buffer.from('aes-256-gcm:password123').toString('base64') + '@example.com:8388#SS'],
  ['hysteria2', 'hysteria2://password123@example.com:443?sni=example.com#HY2']
];

let failed = 0;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'evacheck-'));

for (const [name, link] of LINKS) {
  const profile = parseLink(link);
  if (!profile || profile.error) {
    console.error(`✗ ${name}: разбор — ${profile ? profile.error : 'null'}`);
    failed++;
    continue;
  }
  for (const mode of ['tun', 'proxy']) {
    const cfg = buildConfig({
      profile,
      mode,
      opts: { adblock: true, mixedPort: 2080, clashPort: 19090 },
      paths: { srss: SRSS }
    });
    const file = path.join(tmp, `${name.replace(/\W+/g, '_')}-${mode}.json`);
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
    try {
      execFileSync(CORE, ['check', '-c', file], { stdio: 'pipe' });
      console.log(`✓ ${name} [${mode}]`);
    } catch (e) {
      console.error(`✗ ${name} [${mode}]: ${String(e.stderr || e.message).trim()}`);
      failed++;
    }
  }
}

// подписка: base64 от списка ссылок
const subBody = Buffer.from(LINKS.map(([, l]) => l).join('\n')).toString('base64');
const parsed = parseMany(subBody);
if (parsed.length !== LINKS.length) {
  console.error(`✗ подписка: разобрано ${parsed.length} из ${LINKS.length}`);
  failed++;
} else {
  console.log(`✓ подписка base64: ${parsed.length} серверов`);
}

// --- Все ключи в одном ядре: смена сервера без перезапуска ---
//
// `sing-box check` только разбирает файл. Ошибки вида «default outbound not
// found» или «detour to an empty direct outbound» он пропускает, а ядро на них
// не запускается. Поэтому конфигурацию с селектором запускаем по-настоящему и
// переключаем сервер через Clash API — ровно так, как это делает приложение.
const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.on('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

try {
  const keys = LINKS.map(([, link]) => parseLink(link));
  keys.forEach((p, i) => { p.id = 'key-' + i; });
  const broken = { id: 'broken', type: 'no-such-protocol', server: 'example.com', port: 1, name: 'broken' };
  const active = keys[2];
  const mixedPort = await freePort();
  const clashPort = await freePort();
  const multi = buildConfig({
    profile: active,
    profiles: [...keys, broken],
    mode: 'proxy',
    opts: {
      mixedPort, clashPort,
      domainRules: [
        { id: 'pin', name: '', enabled: true, domains: ['pinned.example'], target: { type: 'profile', profileId: active.id } },
        { id: 'act', name: '', enabled: true, domains: ['follows.example'], target: { type: 'active' } }
      ]
    },
    paths: { srss: SRSS }
  });

  const selector = multi.outbounds.find((o) => o.tag === 'proxy');
  assert.equal(selector.type, 'selector', 'proxy должен быть селектором');
  assert.equal(selector.outbounds.length, keys.length, 'сломанный ключ пропускается, остальные — все в селекторе');
  assert.equal(selector.default, profileTag(active.id), 'селектор стартует на активном ключе');
  assert.equal(selector.interrupt_exist_connections, false, 'открытые соединения не рвутся при смене');
  assert.equal(multi.experimental.cache_file, undefined, 'cache_file вернул бы прошлый выбор вместо default');
  const pinned = multi.route.rules.find((r) => r.domain_suffix && r.domain_suffix.includes('pinned.example'));
  assert.equal(pinned.outbound, profileTag(active.id), 'сайт, привязанный к ключу, не следует за сменой сервера');
  const follows = multi.route.rules.find((r) => r.domain_suffix && r.domain_suffix.includes('follows.example'));
  assert.equal(follows.outbound, 'proxy', 'сайт «через активный ключ» следует за сменой сервера');
  assert.throws(
    () => buildConfig({ profile: broken, profiles: keys, mode: 'proxy', opts: {}, paths: { srss: SRSS } }),
    'сломанный активный ключ по-прежнему не принимается'
  );
  console.log(`✓ селектор: ${selector.outbounds.length} ключей в одном ядре, сломанный пропущен, привязки к ключам сохранены`);

  const file = path.join(tmp, 'multi.json');
  fs.writeFileSync(file, JSON.stringify(multi, null, 2));
  execFileSync(CORE, ['check', '-c', file], { stdio: 'pipe' });

  const proc = spawn(CORE, ['run', '-c', file, '--disable-color'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout.on('data', (c) => { log += c; });
  proc.stderr.on('data', (c) => { log += c; });
  const api = 'http://127.0.0.1:' + clashPort;
  try {
    let up = false;
    for (let i = 0; i < 50 && !up; i++) {
      await new Promise((r) => setTimeout(r, 200));
      try { up = (await fetch(api + '/version')).ok; } catch { /* ещё поднимается */ }
    }
    assert.ok(up, 'ядро с селектором не поднялось:\n' + log.split('\n').filter((l) => /FATAL|ERROR/.test(l)).join('\n'));
    const now = async () => (await (await fetch(api + '/proxies/proxy')).json()).now;
    assert.equal(await now(), profileTag(active.id), 'после запуска выбран активный ключ');

    const target = profileTag(keys[0].id);
    const started = Date.now();
    const put = await fetch(api + '/proxies/proxy', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: target })
    });
    const ms = Date.now() - started;
    assert.equal(put.status, 204, 'Clash API не принял смену: ' + put.status);
    assert.equal(await now(), target, 'выбор не сменился');
    assert.equal(proc.exitCode, null, 'ядро не должно перезапускаться при смене сервера');
    console.log(`✓ смена сервера в работающем ядре: ${ms} мс, без перезапуска`);
  } finally {
    proc.kill();
  }
} catch (e) {
  console.error(`✗ селектор: ${e.message}`);
  failed++;
}

// --- Один ключ, который ядро не принимает, не должен ломать остальные ---
//
// Все ключи теперь в одном ядре, а sing-box создаёт все выходы при старте:
// ключ с flow=none или неизвестным отпечатком остановил бы ядро при любом
// выбранном сервере. Ядро само проверяет конфигурацию, неактивный ключ,
// который оно не принимает, выпадает из запуска; активный — по-прежнему ошибка.
try {
  const good = parseLink(LINKS[4][1]); // trojan
  good.id = 'good';
  // Восемь сломанных ключей трёх видов: с тремя проверка проходила случайно,
  // а предел цикла, пересчитанный по укорачивающемуся списку, выпускал
  // непроверенную конфигурацию уже с пятью.
  const kinds = [
    (i) => `vless://11111111-2222-3333-4444-55555555555${i}@bad${i}.example.com:443?encryption=none&security=reality&sni=a.com&fp=chrome&pbk=${PBK}&sid=ab&type=tcp&flow=none#BadFlow${i}`,
    (i) => `vless://11111111-2222-3333-4444-55555555555${i}@bad${i}.example.com:443?encryption=none&security=reality&sni=a.com&fp=randomizednoalpn&pbk=${PBK}&sid=ab&type=tcp#BadFp${i}`,
    (i) => `vless://11111111-2222-3333-4444-55555555555${i}@bad${i}.example.com:443?encryption=none&security=reality&sni=a.com&fp=chrome&pbk=&sid=ab&type=tcp#BadPbk${i}`
  ];
  const bads = Array.from({ length: 8 }, (_, i) => {
    const p = parseLink(kinds[i % kinds.length](i));
    assert.ok(p && !p.error, 'разбор сломанного ключа ' + i + ': ' + (p && p.error));
    p.id = 'bad-' + i;
    return p;
  });
  const core = new Core({ coreExe: CORE, srss: SRSS, userData: tmp });
  const notices = [];
  core.on('notice', (text) => notices.push(text));
  core.log = () => {};
  let checks = 0;
  const realCheck = core.checkConfig.bind(core);
  core.checkConfig = (...args) => { checks++; return realCheck(...args); };
  const settings = { profiles: [good, ...bads], mixedPort: 2080, clashPort: 19090 };

  const cfg = await core.prepareConfig(good, 'proxy', settings);
  const selector = cfg.outbounds.find((o) => o.tag === 'proxy');
  assert.deepEqual(selector.outbounds, [profileTag(good.id)], 'все неактивные ключи, которые ядро не принимает, должны выпасть');
  assert.ok(core.vettedPrint, 'итоговая конфигурация должна быть проверена ядром, а не выпущена непроверенной');
  assert.equal(notices.length, bads.length, 'о каждом пропущенном ключе — отдельное уведомление');
  for (const bad of bads) assert.ok(notices.some((n) => n.includes(bad.name)), 'уведомление называет ключ ' + bad.name);

  // Второй запуск с теми же ключами: ни повторных проверок, ни повторных уведомлений
  checks = 0;
  notices.length = 0;
  const again = await core.prepareConfig(good, 'proxy', settings);
  assert.deepEqual(again.outbounds.find((o) => o.tag === 'proxy').outbounds, [profileTag(good.id)]);
  assert.equal(checks, 0, 'повторный запуск не должен заново проверять уже отвергнутые ключи, проверок: ' + checks);
  assert.equal(notices.length, 0, 'повторный запуск не должен заново сыпать уведомлениями');

  await assert.rejects(
    core.prepareConfig(bads[0], 'proxy', settings),
    'активный ключ, который ядро не принимает, — по-прежнему ошибка'
  );
  console.log(`✓ сломанные неактивные ключи пропущены (${bads.length}), повторный запуск без проверок и уведомлений, сломанный активный — ошибка`);
} catch (e) {
  console.error(`✗ сломанный ключ: ${e.message}`);
  failed++;
}

// --- Clash API: без секрета сервер не сменить, с чужого сайта — тем более ---
try {
  const key = parseLink(LINKS[4][1]);
  key.id = 'only';
  const other = parseLink(LINKS[5][1]);
  other.id = 'other';
  const clashPort = await freePort();
  const secret = 'test-secret-' + Date.now();
  const cfg = buildConfig({
    profile: key, profiles: [key, other], mode: 'proxy',
    opts: { mixedPort: await freePort(), clashPort, clashSecret: secret }, paths: { srss: SRSS }
  });
  const file = path.join(tmp, 'secret.json');
  fs.writeFileSync(file, JSON.stringify(cfg));
  const proc = spawn(CORE, ['run', '-c', file, '--disable-color'], { stdio: 'ignore' });
  const api = 'http://127.0.0.1:' + clashPort;
  const auth = { Authorization: 'Bearer ' + secret };
  try {
    let up = false;
    for (let i = 0; i < 50 && !up; i++) {
      await new Promise((r) => setTimeout(r, 200));
      try { up = (await fetch(api + '/version', { headers: auth })).ok; } catch { /* ещё поднимается */ }
    }
    assert.ok(up, 'ядро с секретом не поднялось');
    const body = JSON.stringify({ name: profileTag(other.id) });
    const anonymous = await fetch(api + '/proxies/proxy', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
    assert.equal(anonymous.status, 401, 'без секрета смена сервера должна отклоняться, а вернулось ' + anonymous.status);
    const preflight = await fetch(api + '/proxies/proxy', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'content-type' }
    });
    const allowed = preflight.headers.get('access-control-allow-origin');
    assert.ok(!allowed || (allowed !== '*' && allowed !== 'https://evil.example'), 'чужой сайт получил CORS: ' + allowed);
    const owner = await fetch(api + '/proxies/proxy', { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' }, body });
    assert.equal(owner.status, 204, 'с секретом смена должна проходить');
    console.log('✓ Clash API: без секрета — 401, чужому сайту CORS не выдан, с секретом смена проходит');
  } finally {
    proc.kill();
  }
} catch (e) {
  console.error(`✗ Clash API: ${e.message}`);
  failed++;
}

removeFixtureDirectory(tmp, 'evacheck-');

if (failed) {
  console.error(`\nОшибок: ${failed}`);
  process.exit(1);
}
console.log('\nВсё в порядке.');
