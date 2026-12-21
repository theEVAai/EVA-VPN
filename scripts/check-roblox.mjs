/**
 * Проверка «Roblox только через VPN» (src/main/roblox.js, core.js, config.js).
 *
 * Настоящее ядро, настоящие соединения, но всё на loopback: «серверы» — местные,
 * страну выхода подставляем. Брандмауэр и прокси системы не трогаются: правила
 * собираются в памяти Windows и в политику не добавляются.
 *
 * Запуск: node scripts/check-roblox.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createNetworkFixture, freePort, delay } from './network-fixture.mjs';

const require = createRequire(import.meta.url);
const { removeFixtureDirectory } = require('./fixture-files.cjs');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE = path.join(ROOT, 'core', 'sing-box.exe');
const SRSS = path.join(ROOT, 'core', 'srss');
const netfix = require(path.join(ROOT, 'src/main/netfix.js'));
const roblox = require(path.join(ROOT, 'src/main/roblox.js'));
const { buildConfig, TUN_IPV4, TUN_IPV6 } = require(path.join(ROOT, 'src/main/config.js'));
const { parseLink } = require(path.join(ROOT, 'src/main/parse.js'));
const { Core } = require(path.join(ROOT, 'src/main/core.js'));
const { Failover } = require(path.join(ROOT, 'src/main/failover.js'));
const { RobloxRoute, flagCountry, HOME_ANSWERS } = require(path.join(ROOT, 'src/main/roblox-route.js'));
const { RobloxCleaner, REGION_KEYS } = require(path.join(ROOT, 'src/main/roblox-clean.js'));
const { profileTag } = require(path.join(ROOT, 'src/main/domain-rules.js'));

// Системное — в заглушки; curl к базам стран отвечает тем, что скажет проверка
const realRunCmd = netfix.runCmd;
let country = async () => '';
netfix.runCmd = async (cmd, args, ...rest) => {
  const url = args[args.length - 1];
  if (cmd !== 'curl') return realRunCmd(cmd, args, ...rest);
  const code = await country(url);
  return { code: 0, stderr: '', stdout: /ipinfo/.test(url) ? code + '\n' : code && 'ip=203.0.113.7\nloc=' + code + '\n' };
};
for (const name of ['setSystemProxy', 'clearSystemProxy', 'flushDns']) netfix[name] = async () => true;

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log('✓ ' + name); }
  catch (e) { failed++; console.error('✗ ' + name + ': ' + (e.stack || e.message)); }
}
const until = async (probe, what, ms = 8000) => {
  const end = Date.now() + ms;
  while (!(await probe())) { if (Date.now() > end) throw new Error('не дождались: ' + what); await delay(50); }
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'evacheck-'));
const tunV4 = TUN_IPV4.split('/')[0];
const tunV6 = TUN_IPV6.split('/')[0];

await check('правило закрывает все адреса, кроме туннеля и петли', () => {
  const n = (ip) => ip.split('.').reduce((a, b) => a * 256 + Number(b), 0);
  const ranges = roblox.outsideTunnel(tunV4, tunV6).split(',').filter((r) => !r.includes(':')).map((r) => r.split('-').map(n));
  const closed = (ip) => ranges.some(([a, b]) => n(ip) >= a && n(ip) <= b);
  for (const ip of ['192.168.0.50', '10.0.0.5', '100.64.1.2', '172.19.0.0', '172.19.0.2', '198.51.100.7', '26.1.2.3', '169.254.1.1', '0.0.0.0']) assert.ok(closed(ip), ip + ' должен быть закрыт');
  for (const ip of [tunV4, '127.0.0.1']) assert.ok(!closed(ip), ip + ' должен быть открыт');
});

await check('Windows принимает каждое правило, сценарий разбирается без ошибок', async () => {
  assert.equal(roblox.packageSid('microsoft.windowscalculator_8wekyb3d8bbwe'),
    'S-1-15-2-466767348-3739614953-2700836392-1801644223-4227750657-1087833535-2488631167');
  const rules = roblox.buildRules({ exes: ["C:\\Users\\O'Brien ’$(x)\\Roblox\\RobloxPlayerBeta.exe"], tunV4, tunV6 });
  assert.equal(rules.length, 3);
  // Тот же сценарий, но политика — список в памяти: ничего в систему не добавляется
  const fake = "$policy = [pscustomobject]@{ Rules = $null }\n$store = New-Object Collections.ArrayList\n" +
    "Add-Member -InputObject $store -MemberType ScriptMethod -Name Remove -Force -Value { param($n) foreach ($x in @($this)) { if ($x.Name -eq $n) { $this.RemoveAt($this.IndexOf($x)) } } }\n" +
    '$policy.Rules = $store';
  const swap = (s) => { const out = s.replace('$policy = New-Object -ComObject HNetCfg.FwPolicy2', () => fake); assert.notEqual(out, s); return out; };
  const script = roblox.syncScript(rules);
  const twice = swap(script) + "\nWrite-Output '---'\n" + script.replace('$policy = New-Object -ComObject HNetCfg.FwPolicy2', '') +
    "\nforeach ($r in $policy.Rules) { Write-Output ('APP:' + $r.ApplicationName + '|' + $r.Action + '|' + $r.Direction) }";
  const r = await netfix.runPs(twice);
  assert.equal(r.code, 0, r.stderr);
  assert.equal((r.stdout.match(/RULES:3/g) || []).length, 2, 'первый проход ставит три правила, второй ничего не дублирует:\n' + r.stdout);
  assert.equal((r.stdout.match(/NET:1/g) || []).length, 2, r.stdout);
  assert.ok(!/FAILED:\S/.test(r.stdout.replace(/FAILED:\s*\r?\n/g, '')), r.stdout);
  assert.equal((r.stdout.match(/\|0\|2/g) || []).length, 3, 'все правила — запрет исходящего');
});

await check('новая папка версии закрывается до того, как в ней появится игра', () => {
  const versions = path.join(tmp, 'Bloxstrap', 'Versions');
  fs.mkdirSync(path.join(versions, 'version-new'), { recursive: true });
  fs.mkdirSync(path.join(versions, 'version-old'));
  fs.writeFileSync(path.join(versions, 'version-old', 'RobloxPlayerBeta.exe'), '');
  fs.writeFileSync(path.join(versions, 'version-old', 'readme.exe'), '');
  const found = [...roblox.scanExes(path.join(tmp, 'Bloxstrap'))].map((f) => path.relative(versions, f));
  assert.ok(found.includes('version-new\\RobloxPlayerBeta.exe'));
  assert.deepEqual(found.filter((f) => f.startsWith('version-old')), ['version-old\\RobloxPlayerBeta.exe']);

  // Игру перенесли на другой диск ссылкой: правило нужно на настоящее место
  const moved = path.join(tmp, 'other-disk');
  fs.mkdirSync(path.join(moved, 'version-1'), { recursive: true });
  fs.writeFileSync(path.join(moved, 'version-1', 'RobloxPlayerBeta.exe'), '');
  fs.mkdirSync(path.join(tmp, 'Roblox'));
  fs.symlinkSync(moved, path.join(tmp, 'Roblox', 'Versions'), 'junction');
  assert.deepEqual([...roblox.scanExes(path.join(tmp, 'Roblox'))], [path.join(fs.realpathSync.native(moved), 'version-1', 'RobloxPlayerBeta.exe')]);
});

await check('без защиты конфиг прежний', () => {
  const p = { ...parseLink('trojan://pass@example.com:443?security=tls&sni=a.example.com#T'), id: 'a' };
  const cfg = buildConfig({ profile: p, mode: 'tun', opts: {}, paths: { srss: SRSS } });
  assert.ok(!JSON.stringify(cfg).includes('roblox'));
});

const fixture = await createNetworkFixture(CORE, { online: false });
const keys = fixture.links.map((link, i) => ({ ...parseLink(link), id: 'key-' + i }));
const mixedPort = await freePort();
const core = new Core({ coreExe: CORE, srss: SRSS, userData: tmp });
const fetchVia = (url) => new Promise((resolve) => {
  execFile('curl', ['-q', '-s', '--max-time', '6', '-x', 'socks5h://127.0.0.1:' + mixedPort, url], { windowsHide: true },
    (_e, out) => resolve(String(out).startsWith('EVA acceptance') ? 'server' : out ? 'direct' : 'closed'));
});
// Всё, что когда-либо уводило трафик мимо VPN, включено разом
const settings = {
  profiles: keys, mixedPort, clashPort: await freePort(), robloxGuard: true, bypassPrivate: false,
  ruDirect: true, trustedDirect: true, splitMode: 'include', splitApps: ['Nothing.exe'],
  domainRules: [{ id: 'd', name: '', enabled: true, domains: ['roblox.com', 'rbxcdn.com', '128.116.5.0/24'], target: { type: 'direct' } }]
};
const TARGETS = ['http://www.roblox.com/', 'http://tr.rbxcdn.com/', 'http://128.116.5.3/'];
const all = () => Promise.all(TARGETS.map(fetchVia));
/** Сколько соединений именно к Roblox дошло до каждого сервера (проверки связи не в счёт). */
const reached = () => ['Japan', 'Netherlands', 'Poland'].map((name) => fixture.output().split('\n')
  .filter((line) => line.includes('inbound/vless[' + name + ']') && /connection to (www\.roblox\.com|tr\.rbxcdn\.com|128\.116\.)/.test(line)).length);

try {
  await check('пока страна не проверена, Roblox закрыт; никто не ответил — остаётся закрыт', async () => {
    country = async () => '';
    const res = await core.start(keys[0], 'proxy', settings);
    assert.ok(res.ok, res.error);
    assert.deepEqual(await all(), ['closed', 'closed', 'closed']);
    assert.equal(core.roblox.state, 'held');
    assert.equal(reached()[0], 0, 'к серверу не ушло ни одного соединения');
  });

  await check('страна не российская — открыт, и только через сервер, вопреки всем правилам «напрямую»', async () => {
    country = async () => 'NL';
    await until(() => core.roblox.state === 'open', 'открытие');
    assert.deepEqual(await all(), ['server', 'server', 'server']);
    assert.deepEqual(reached(), [3, 0, 0]);
  });

  await check('смена сервера: до проверки нового Roblox закрыт, потом идёт через новый', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    country = async () => { await gate; return 'PL'; };
    const before = reached();
    assert.ok((await core.switchTo(keys[1])).ok);
    assert.equal(core.roblox.state, 'held');
    assert.deepEqual(await all(), ['closed', 'closed', 'closed']);
    release();
    await until(() => core.roblox.state === 'open', 'открытие на новом сервере');
    assert.equal(core.roblox.country, 'PL');
    assert.deepEqual(await all(), ['server', 'server', 'server']);
    const after = reached();
    assert.equal(after[0], before[0], 'старый сервер больше не используется');
    assert.ok(after[1] >= before[1] + 3);
  });

  await check('ответ о прежнем сервере не открывает новый', async () => {
    const answers = [];
    country = () => new Promise((r) => answers.push(r));
    await core.switchTo(keys[2]);
    await until(() => answers.length === 2, 'первая проверка');
    await core.switchTo(keys[0]);
    await until(() => answers.length === 4, 'вторая проверка');
    answers[0]('NL'); answers[1]('NL');
    await delay(400);
    assert.equal(core.roblox.state, 'held');
    assert.equal(await fetchVia(TARGETS[0]), 'closed');
    answers[2]('NL'); answers[3]('NL');
    await until(() => core.roblox.state === 'open', 'открытие');
  });

  await check('сервер с российским адресом: Roblox закрыт, даже если так считает одна база из двух', async () => {
    country = async (url) => (/ipinfo/.test(url) ? 'RU' : 'NL');
    const before = reached()[1];
    await core.switchTo(keys[1]);
    await until(() => core.roblox.state === 'blocked', 'закрытие');
    assert.equal(core.roblox.country, 'RU');
    assert.deepEqual(await all(), ['closed', 'closed', 'closed']);
    assert.equal(reached()[1], before);
  });

  await check('выход сервера стал российским во время игры: живое соединение рвётся', async () => {
    country = async () => 'NL';
    await core.switchTo(keys[0]);
    await until(() => core.roblox.state === 'open', 'открытие');
    const net = await import('node:net');
    const socket = net.connect(mixedPort, '127.0.0.1');
    let closed = false;
    socket.on('close', () => { closed = true; }).on('error', () => {});
    await new Promise((r) => socket.once('connect', r));
    socket.write(Buffer.from([5, 1, 0]));
    await new Promise((r) => socket.once('data', r));
    socket.write(Buffer.from([5, 1, 0, 1, 128, 116, 5, 3, 0, 80]));
    await new Promise((r) => socket.once('data', r));
    // начатый и не законченный запрос держит соединение открытым
    socket.write('GET /game HTTP/1.1\r\nHost: www.roblox.com\r\n');
    await delay(500);
    assert.equal(closed, false);
    country = async () => 'RU';
    await core.verifyRoblox();
    await until(() => closed, 'обрыв соединения', 3000);
  });

  await check('свой сервер у Roblox: смена активного его не касается и не закрывает', async () => {
    country = async () => 'NL';
    assert.ok(core.rehomeRoblox({ ...settings, robloxPin: 'key-1' }), 'без перезапуска');
    await until(() => core.roblox.state === 'open' && core.roblox.via === profileTag('key-1'), 'открытие на своём сервере');
    const before = reached();
    assert.ok((await core.switchTo(keys[2])).ok);
    assert.equal(core.roblox.state, 'open', 'смена активного сервера Roblox не закрыла');
    assert.deepEqual(await all(), ['server', 'server', 'server']);
    const after = reached();
    assert.equal(after[1], before[1] + 3);
    assert.deepEqual([after[0], after[2]], [before[0], before[2]]);
  });

  await check('закреплённый сервер замолчал: Roblox переходит на другой, а без замены закрыт', async () => {
    const list = keys.map((k, i) => ({ ...k, name: ['🇳🇱 A', '🇳🇱 B', '🇵🇱 C'][i] }));
    const real = core.probeOutbound;
    const dead = new Set([profileTag('key-1')]);
    // Свою пробу ядро шлёт на https, а у местных «серверов» сертификата нет: задержку подставляем
    core.probeOutbound = async (tag) => (dead.has(tag) ? null : tag === profileTag('key-2') ? 20 : 40);
    const told = [];
    const route = new RobloxRoute({ core, candidates: () => list, profiles: () => list, home: () => list[1], enabled: () => true, log: () => {}, notify: (to) => told.push(to.id) });
    try {
      await route.tick();
      assert.equal(core.roblox.via, profileTag('key-1'), 'одно молчание — ещё не сбой');
      const before = reached();
      await route.tick();
      assert.deepEqual(told, ['key-0'], 'первой — та же страна');
      assert.equal(core.roblox.state, 'open');
      assert.deepEqual(await all(), ['server', 'server', 'server']);
      assert.equal(reached()[0], before[0] + 3);

      // Свой сервер ожил: возвращаемся, но только когда игра закрыта
      dead.clear();
      route.restUntil = 0;
      core.robloxLive = true;
      for (let i = 0; i < HOME_ANSWERS + 1; i++) { core.robloxLive = true; await route.tick(); }
      assert.equal(core.roblox.via, profileTag('key-0'), 'посреди игры не переводим');
      await until(async () => { core.robloxLive = false; await route.tick(); return core.roblox.via === profileTag('key-1'); }, 'возвращение');

      // Замолчали все, страну тоже никто не скажет: закрыт
      for (const k of keys) dead.add(profileTag(k.id));
      country = async () => 'RU';
      await core.verifyRoblox();
      route.restUntil = 0;
      await route.tick();
      assert.deepEqual(await all(), ['closed', 'closed', 'closed']);

      // Все живы, но с российским адресом: тоже закрыт
      dead.clear();
      route.restUntil = 0;
      await route.tick();
      assert.notEqual(core.roblox.state, 'open');
      assert.deepEqual(await all(), ['closed', 'closed', 'closed']);
      assert.equal(told.length, 1);
    } finally { core.probeOutbound = real; }
  });

  await check('закреплённый сервер удалён из ключей: сам на чужой не открывается', async () => {
    country = async () => 'NL';
    await core.stop();
    assert.ok((await core.start(keys[0], 'proxy', { ...settings, robloxPin: 'gone' })).ok);
    await delay(1500);
    assert.equal(core.roblox.state, 'held');
    assert.deepEqual(await all(), ['closed', 'closed', 'closed']);
  });
} finally {
  await core.stop();
  await fixture.close();
}

await check('страна из флага в имени', () => {
  assert.deepEqual(['🇳🇱 Амстердам', 'VPN 🇩🇪 DE', 'Мой', '🇷🇺 RU 2'].map(flagCountry), ['NL', 'DE', '', 'RU']);
});

await check('чистка: российские следы убраны, журналы наших серверов, вход и Studio целы', async () => {
  const base = path.join(tmp, 'clean');
  const local = path.join(base, 'Local');
  const temp = path.join(base, 'Temp');
  const launcher = path.join(base, 'Games', 'Bloxstrap');
  const outside = path.join(base, 'outside');
  const put = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
  const now = Date.now();
  const rb = path.join(local, 'Roblox');
  const storage = path.join(rb, 'LocalStorage', 'appStorage.json');
  const region = Object.fromEntries(REGION_KEYS.map((k) => [k, 'old']));
  const account = { UserId: '1', Username: 'u', CredentialValue: 'c', AppInstallationId: 'i', BrowserTrackerId: 'b' };
  const write = (code) => put(storage, JSON.stringify({ ...account, ...region, CountryCode: code }));
  const log = (kind, at) => put(path.join(rb, 'logs', '0.700.0.7000000_' + stamp(at) + '_' + kind + '_AAAAA_last.log'));
  write('RU');
  const gone = [
    log('Player', now - 9e6), log('Player', now - 8e6),
    put(path.join(rb, 'logs', 'crashes', 'attachments', 'guid', 'attachment_0.700.0.1_' + stamp(now - 9e6) + '_Player_B_last.log')),
    put(path.join(launcher, 'Logs', 'Bloxstrap_' + stamp(now - 9e6) + '.log')),
    put(path.join(temp, 'Roblox', 'http', 'a')), put(path.join(temp, 'Roblox', 'http-wob', 'a')), put(path.join(temp, 'Roblox', 'cache', 'flag_cache.dat')),
    put(path.join(rb, 'UniversalApp', 'WebView2', 'EBWebView', 'Default', 'Cache', 'a'))
  ];
  const kept = [
    log('Studio', now - 9e6),
    put(path.join(rb, 'logs', 'crashes', 'attachments', 'guid', 'attachment_0.700.0.1_' + stamp(now - 9e6) + '_Studio_B_last.log')),
    put(path.join(rb, 'LocalStorage', 'RobloxCookies.dat')), put(path.join(rb, 'GlobalBasicSettings_13.xml')),
    put(path.join(rb, 'Plugins', 'my.rbxm')), put(path.join(rb, 'RobloxStudio', 'autosave.rbxl')),
    put(path.join(temp, 'Roblox', 'ContentProvider_1', 'a')), put(path.join(temp, 'Roblox', 'RobloxStudioInstaller.exe')),
    put(path.join(rb, 'UniversalApp', 'WebView2', 'EBWebView', 'Default', 'Cookies')),
    put(path.join(launcher, 'Settings.json')), put(path.join(outside, 'mine'))
  ];
  // Папка-ссылка: за неё чистка не заходит
  fs.symlinkSync(outside, path.join(temp, 'Roblox', 'raknet'), 'junction');

  let open = true;
  let enabled = false;
  const make = () => new RobloxCleaner({
    file: path.join(base, 'state.json'), local, temp, roots: async () => [path.join(local, 'Roblox'), launcher],
    enabled: () => enabled, running: async () => open, log: () => {}
  });
  let cleaner = make();
  await cleaner.clean(['NL']);
  for (const f of gone) assert.ok(fs.existsSync(f), 'выключено — не трогаем: ' + f);
  enabled = true;
  assert.equal(await cleaner.clean(['NL']), null);
  assert.equal(cleaner.status().waiting, true);
  for (const f of gone) assert.ok(fs.existsSync(f), 'Roblox открыт — ждём: ' + f);

  open = false;
  const done = await cleaner.clean();
  assert.equal(done.logs, 4);
  assert.equal(done.region, 'RU');
  for (const f of gone) assert.ok(!fs.existsSync(f), 'должен быть удалён: ' + f);
  for (const f of kept) assert.ok(fs.existsSync(f), 'должен остаться: ' + f);
  assert.deepEqual(JSON.parse(fs.readFileSync(storage, 'utf8')), account);

  // Дальше человек играет под защитой: Roblox записал страну сервера и свои журналы
  cleaner.protect(true);
  await new Promise((r) => setTimeout(r, 1100));   // в имени журнала — целые секунды
  write('NL');
  const ours = log('Player', Date.now() + 1000);
  const cache = put(path.join(temp, 'Roblox', 'http', 'a'));
  assert.deepEqual(await cleaner.clean(['NL']), { logs: 0, caches: 0, region: null });
  // Приложение перезапустили — помним
  cleaner.stop(); cleaner = make(); cleaner.protect(true);
  await cleaner.clean(['NL']);
  for (const f of [ours, cache]) assert.ok(fs.existsSync(f));
  assert.equal(JSON.parse(fs.readFileSync(storage, 'utf8')).CountryCode, 'NL');

  // Защиту сняли, Roblox зашёл напрямую: чужие — только эти следы
  cleaner.protect(false);
  const leaked = log('Player', Date.now() + 120000);
  fs.utimesSync(leaked, new Date(Date.now() + 180000), new Date(Date.now() + 180000));
  write('RU');
  await cleaner.clean(['NL']);
  assert.ok(!fs.existsSync(leaked));
  assert.ok(fs.existsSync(ours), 'журнал наших серверов остаётся');
  assert.ok(!('CountryCode' in JSON.parse(fs.readFileSync(storage, 'utf8'))));

  // Незнакомый формат хранилища не портим
  put(storage, 'не json');
  await cleaner.clean(['NL']);
  assert.equal(fs.readFileSync(storage, 'utf8'), 'не json');
  cleaner.stop();
});

await check('сервер замолчал: уходим на живой без долгих пауз, старые соединения закрываются сразу', async () => {
  let now = 0;
  let active = { id: 'a', name: 'A' };
  const list = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase() }));
  const moves = [];
  const f = new Failover({
    now: () => now, core: { state: 'running', probeOutbound: async () => 50 },
    candidates: () => list, active: () => active, enabled: () => true, log: () => {}, notify: () => {},
    switchTo: async (p, o) => { moves.push([p.id, o.previousDead]); active = p; return true; }
  });
  for (let i = 0; i < 3; i++) await f.onPing(50);
  await f.onPing(null);
  assert.equal(moves.length, 0, 'одно молчание — ещё не сбой');
  await f.onPing(null);
  assert.deepEqual(moves, [['b', true]]);
  now += 10000; await f.onPing(null); await f.onPing(null);
  assert.equal(moves.length, 1, 'карусели нет');
  now += 15000; await f.onPing(null); await f.onPing(null);
  assert.deepEqual(moves[1], ['c', true]);
});

removeFixtureDirectory(tmp, 'evacheck-');
if (failed) { console.error('\nОшибок: ' + failed); process.exit(1); }
console.log('\nВсё в порядке.');
process.exit(0);
