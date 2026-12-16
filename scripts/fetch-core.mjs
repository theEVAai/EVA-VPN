/**
 * Скачивает ядра (sing-box и Xray) и наборы правил в ./core.
 * Запуск: node scripts/fetch-core.mjs [версия sing-box] [версия Xray]
 * Используется и локально, и в CI — бинарник ядра не хранится в репозитории.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = path.join(ROOT, 'core');
const SRSS = path.join(CORE, 'srss');

const VERSION = process.argv[2] || '1.13.12';
const ARCH = 'amd64';
const NAME = `sing-box-${VERSION}-windows-${ARCH}`;
const ZIP_URL = `https://github.com/SagerNet/sing-box/releases/download/v${VERSION}/${NAME}.zip`;
// Xray — второе ядро для ключей, которые sing-box не умеет (XHTTP, VLESS Encryption,
// REALITY с ML-KEM). Клиент новее сервера совместим: гибридный ключ он шлёт вместе с X25519.
const XRAY_VERSION = process.argv[3] || '26.11.9';
const XRAY_URL = `https://github.com/XTLS/Xray-core/releases/download/v${XRAY_VERSION}/Xray-windows-64.zip`;

// Наборы правил SagerNet (тот же автор, что и у ядра). geoip-ru — российские
// адреса для «Российские сайты мимо VPN»: часть российских сервисов стоит на
// доменах не в .ru (защита СДЕК — servicepipe.tech), а выходы закрывают всё
// российское, и такой кусок сайта через VPN не открывается (владелец 16.12)
const RULE_SETS = [
  { name: 'geosite-private', repo: 'sing-geosite' },
  { name: 'geoip-ru', repo: 'sing-geoip' }
];

async function download(url, dest) {
  // Сборочная машина GitHub иногда получает обрыв или 5xx на скачивании релиза:
  // три попытки с паузой дешевле, чем перезапуск всей сборки
  for (let attempt = 1; ; attempt++) {
    process.stdout.write(`↓ ${url}${attempt > 1 ? ` (попытка ${attempt})` : ''}\n`);
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status} для ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(dest, buf);
      return dest;
    } catch (err) {
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 3000 * attempt));
    }
  }
}

function unzip(zip, out) {
  fs.mkdirSync(out, { recursive: true });
  // Системный tar (bsdtar, есть в Windows с 1803) понимает zip и не зависит от
  // PowerShell: Expand-Archive, запущенный из pwsh шага CI, подхватывает чужой
  // PSModulePath и может не загрузить свой модуль
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  if (fs.existsSync(tar)) {
    execFileSync(tar, ['-xf', zip, '-C', out], { stdio: 'inherit' });
    return;
  }
  execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${out}' -Force`
  ], { stdio: 'inherit', env: { ...process.env, PSModulePath: '' } });
}

// Журнал шага CI открывается только после входа в GitHub, а аннотации видны
// всем: строка ::error:: выносит причину падения туда
try {
  fs.mkdirSync(CORE, { recursive: true });
  fs.mkdirSync(SRSS, { recursive: true });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'evacore-'));
  const zip = path.join(tmp, NAME + '.zip');

  await download(ZIP_URL, zip);
  unzip(zip, tmp);
  fs.copyFileSync(path.join(tmp, NAME, 'sing-box.exe'), path.join(CORE, 'sing-box.exe'));
  console.log('✓ sing-box.exe', VERSION);

  const xrayZip = path.join(tmp, 'xray.zip');
  const xrayDir = path.join(tmp, 'xray');
  await download(XRAY_URL, xrayZip);
  unzip(xrayZip, xrayDir);
  fs.copyFileSync(path.join(xrayDir, 'xray.exe'), path.join(CORE, 'xray.exe'));
  console.log('✓ xray.exe', XRAY_VERSION);

  for (const rs of RULE_SETS) {
    await download(
      `https://raw.githubusercontent.com/SagerNet/${rs.repo}/rule-set/${rs.name}.srs`,
      path.join(SRSS, rs.name + '.srs')
    );
  }
  console.log('✓ наборы правил:', RULE_SETS.map((rs) => rs.name).join(', '));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Готово →', CORE);
} catch (err) {
  console.error(err);
  if (process.env.GITHUB_ACTIONS) {
    console.log(`::error title=fetch-core::${String(err?.stack || err).replace(/\r?\n/g, '%0A')}`);
  }
  process.exit(1);
}
