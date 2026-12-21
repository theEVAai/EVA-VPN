/**
 * Защита Roblox на настоящем брандмауэре Windows. Нужны права администратора.
 *
 *   node scripts/check-roblox-firewall.mjs
 *
 * Ставит те же правила, что и приложение, и смотрит, что Windows на самом деле
 * выпускает мимо туннеля. К Roblox не обращается ни разу: вместо её адреса —
 * приманка из TEST-NET-1, вместо игры — копия curl под её именем. Иначе сама
 * проверка с российского компьютера показала бы Roblox то, что мы прячем.
 *
 * После себя убирает правила, только если до запуска их не было: на
 * компьютере с установленным приложением они должны остаться.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { RobloxGuard, physicalAddresses, probeLeak, FW_GROUP } = require('../src/main/roblox.js');
const { TUN_IPV4, TUN_IPV6 } = require('../src/main/config.js');

const ps = (script) => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' }).trim();
if (ps("([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)") !== 'True') {
  console.error('нужны права администратора: без них правила брандмауэра не поставить');
  process.exit(1);
}
const standing = () => Number(ps("$p = New-Object -ComObject HNetCfg.FwPolicy2; @($p.Rules | Where-Object { $_.Grouping -eq '" + FW_GROUP + "' }).Count"));

const before = standing();
const tunV4 = TUN_IPV4.split('/')[0];
const guard = new RobloxGuard({ tunV4, tunV6: TUN_IPV6.split('/')[0], log: (line) => console.log('  ' + line) });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eva-roblox-'));
const game = path.join(dir, 'RobloxPlayerBeta.exe');
const curl = path.join(process.env.SystemRoot, 'System32', 'curl.exe');
fs.copyFileSync(curl, game);

/** Выходит ли программа в интернет с адреса обычной сетевой карты. */
const goesOut = (exe, address) => spawnSync(exe, ['-q', '-s', '-o', 'NUL', '--interface', address, '--max-time', '10', 'https://example.com/']).status === 0;
const ok = (text) => console.log('✓ ' + text);

try {
  const addresses = physicalAddresses(tunV4).filter((a) => goesOut(curl, a));
  assert.ok(addresses.length, 'нет сетевой карты с выходом в интернет мимо VPN: проверять нечего (включён killswitch?)');
  if (!before) {
    assert.ok(addresses.some((a) => goesOut(game, a)), 'копия curl не выходит в сеть ещё до правил');
    ok('до защиты «игра» выходит в интернет напрямую');
  }

  await guard.start({ enabled: true, admin: true });
  guard.noticeProcess(game);
  await guard.sync();
  assert.equal(guard.status.firewall, 'ok');
  assert.ok(standing() >= 3);
  ok('правила стоят, приложение это подтверждает');

  for (const address of addresses) {
    assert.equal(await probeLeak(address), true, 'адрес сетей Roblox доступен с ' + address);
    assert.equal(goesOut(game, address), false, 'программа Roblox вышла в интернет с ' + address);
    assert.equal(goesOut(curl, address), true, 'правило задело чужую программу');
  }
  ok('мимо VPN Roblox не выходит ни по адресу, ни по программе, остальные работают');

  const count = standing();
  await guard.sync({ force: true });
  assert.equal(standing(), count);
  ok('повторный запуск правил не плодит');

  if (!before) {
    await guard.setEnabled(false);
    assert.equal(standing(), 0);
    assert.ok(addresses.some((a) => goesOut(game, a)));
    ok('выключатель убирает всё');
  }
  console.log('\nВсё в порядке.');
} finally {
  clearInterval(guard.timer);
  if (!before && standing()) await guard.setEnabled(false);
  for (const w of guard.watchers.values()) w.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
