/**
 * Сквозная проверка мобильной конфигурации на настоящем трафике.
 *
 *   node scripts/probe-android-config.mjs
 *
 * Зачем нужна отдельно от check-android-config.mjs: та проверяет, что ядро
 * конфигурацию принимает и запускается. Это не то же самое, что «через неё
 * идут данные». Туннель может подняться и молчать — именно так выглядела
 * жалоба «впн включён, но сайты грузятся бесконечно».
 *
 * Что делает: берёт рабочий ключ из настроек настольного клиента на этой
 * машине, подставляет его в конфигурацию, собранную ГЕНЕРАТОРОМ ANDROID,
 * заменяет туннель обычным локальным входом (tun требует администратора)
 * и качает через него страницу. Затем то же самое с настольной
 * конфигурацией — как образцом, про который известно, что он работает.
 *
 * Ключ читается с диска, никуда не передаётся и в вывод не попадает.
 */
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig } from '../src/main/config.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = path.join(ROOT, 'core', 'sing-box.exe');
const SETTINGS = path.join(
  process.env.APPDATA || '',
  'eva-vpn',
  'settings.json'
);
const ANDROID_CONFIGS = path.join(ROOT, 'android', 'app', 'build', 'configs');

if (!existsSync(CORE)) {
  console.error(`не найдено ядро: ${CORE}`);
  process.exit(1);
}
if (!existsSync(SETTINGS)) {
  console.error(`не найдены настройки настольного клиента: ${SETTINGS}`);
  process.exit(1);
}

const settings = JSON.parse(readFileSync(SETTINGS, 'utf8'));
const profile = (settings.profiles || [])[0];
if (!profile) {
  console.error('в настройках нет ни одного ключа');
  process.exit(1);
}
console.log(`ключ: ${profile.type} ${profile.name} (адрес и секреты не печатаю)`);

const tmp = mkdtempSync(path.join(os.tmpdir(), 'eva-probe-'));

/** Локальный вход вместо туннеля: проверяем выходы и правила, а не tun. */
function withLocalInbound(config, port) {
  const copy = JSON.parse(JSON.stringify(config));
  copy.inbounds = [
    { type: 'mixed', tag: 'probe-in', listen: '127.0.0.1', listen_port: port },
  ];
  // auto_detect_interface оставляем обязательно. Без него ядро не
  // привязывает свой сокет к физической карте, и если на этой машине уже
  // поднят туннель настольного клиента, проверка уходит в него: соединение
  // до сервера идёт через сервер и честно истекает по времени. Первый
  // прогон этой проверки провалился именно так.
  if (copy.route) copy.route.auto_detect_interface = true;
  delete copy.experimental;
  return copy;
}

/** Конфигурация Android: берём сгенерированную Kotlin-ом и ставим живой выход. */
function androidConfig(port) {
  const file = path.join(ANDROID_CONFIGS, 'default.json');
  if (!existsSync(file)) {
    console.error(`нет ${file} — сначала: node scripts/check-android-config.mjs`);
    process.exit(1);
  }
  const config = JSON.parse(readFileSync(file, 'utf8'));
  // outbounds[0] — образцовый ключ из проверок; заменяем настоящим,
  // всё остальное (dns, route, правила) остаётся как на телефоне
  const live = buildOutboundLikeAndroid(profile, 'proxy');
  config.outbounds[0] = live;
  return withLocalInbound(config, port);
}

/**
 * Выход по правилам Android-генератора. Повторено вручную, потому что тот
 * живёт в Kotlin; расхождение здесь сделало бы проверку бессмысленной,
 * поэтому набор полей сверен с core/ConfigBuilder.kt строка в строку.
 */
function buildOutboundLikeAndroid(p, tag) {
  const out = { type: p.type, tag, server: p.server, server_port: p.port };
  if (p.type === 'vless') {
    out.uuid = p.uuid;
    if (p.flow) out.flow = p.flow;
    out.packet_encoding = 'xudp';
  } else if (p.type === 'vmess') {
    out.uuid = p.uuid;
    out.security = p.security || 'auto';
    out.alter_id = p.alterId || 0;
    out.packet_encoding = 'xudp';
  } else if (p.type === 'trojan') {
    out.password = p.password;
  } else if (p.type === 'shadowsocks') {
    out.method = p.method;
    out.password = p.password;
  } else if (p.type === 'hysteria2') {
    out.password = p.password;
    if (p.obfsType) out.obfs = { type: p.obfsType, password: p.obfsPassword };
  }
  if (p.tls) out.tls = p.tls;
  if (p.transport) out.transport = p.transport;
  return out;
}

/** Настольная конфигурация — образец, про который известно, что он работает. */
function desktopConfig(port) {
  const config = buildConfig({
    profile,
    mode: 'tunnel',
    opts: {},
    paths: { srss: null },
  });
  return withLocalInbound(config, port);
}

/** Запускает ядро и качает через него страницу. */
async function probe(name, config, port) {
  const file = path.join(tmp, `${name}.json`);
  writeFileSync(file, JSON.stringify(config, null, 2), 'utf8');

  const child = spawn(CORE, ['run', '-c', file, '--disable-color'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (c) => (log += c));
  child.stderr.on('data', (c) => (log += c));

  // ядру нужно поднять выходы и DNS
  await new Promise((r) => setTimeout(r, 2500));

  let verdict;
  let detail = '';
  try {
    const started = Date.now();
    const out = execFileSync(
      'curl',
      [
        '-s',
        '-o',
        'NUL',
        '-w',
        '%{http_code} %{time_total} %{size_download}',
        '--max-time',
        '20',
        '--proxy',
        `http://127.0.0.1:${port}`,
        'https://www.gstatic.com/generate_204',
      ],
      { encoding: 'utf8' }
    );
    const [code, time] = out.trim().split(/\s+/);
    verdict = code === '204' || code === '200' ? 'ПРОШЁЛ' : `ОТКАЗ (код ${code})`;
    detail = `${time} c, всего ${((Date.now() - started) / 1000).toFixed(1)} c`;
  } catch (e) {
    verdict = 'НЕ ПРОШЁЛ';
    detail = String(e.stderr || e.message).trim().split('\n')[0];
  }

  child.kill();

  console.log(`  ${name.padEnd(10)} ${verdict}  ${detail}`);
  const problems = log
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /ERROR|FATAL|WARN/i.test(l))
    .slice(0, 4);
  problems.forEach((l) => console.log(`             ${l}`));
  return verdict.startsWith('ПРОШЁЛ');
}

console.log('');
console.log('качаю страницу через каждую конфигурацию:');
const androidOk = await probe('android', androidConfig(29301), 29301);
const desktopOk = await probe('desktop', desktopConfig(29302), 29302);

console.log('');
if (androidOk && desktopOk) {
  console.log('обе конфигурации пропускают трафик');
} else if (!androidOk && desktopOk) {
  console.log('мобильная конфигурация не пропускает трафик, настольная пропускает');
  console.log('значит дело в самой конфигурации, а не в ключе и не в сервере');
} else if (androidOk && !desktopOk) {
  console.log('настольная не пропускает, мобильная пропускает — неожиданно');
} else {
  console.log('не пропускает ни одна: дело в ключе, сервере или сети этой машины,');
  console.log('а не в генераторе конфигурации');
}
