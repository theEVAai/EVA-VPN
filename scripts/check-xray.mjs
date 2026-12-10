/**
 * Самопроверка второго ядра (src/main/xray.js): какие ключи уходят в Xray,
 * собирается ли конфиг и принимает ли его сам `xray run -test`, и как такой
 * ключ выглядит для sing-box (локальный SOCKS + правило «Xray мимо туннеля»).
 * Сеть не трогает, туннель не поднимает.
 *
 * Запуск: node scripts/check-xray.mjs
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { needsXray, buildXrayConfig } = require(path.join(ROOT, 'src/main/xray.js'));
const { parseLink } = require(path.join(ROOT, 'src/main/parse.js'));
const { buildConfig, buildOutbound } = require(path.join(ROOT, 'src/main/config.js'));
const { profileTag } = require(path.join(ROOT, 'src/main/domain-rules.js'));

const XRAY = path.join(ROOT, 'core', 'xray.exe');
const SB = path.join(ROOT, 'core', 'sing-box.exe');
const PBK = 'qF79-3Hn7wBEfANaVGjJTNEAEDwUfxffj5Y0mcpUTxc';
const ID = '11111111-2222-3333-4444-555555555555';

const L = {
  reality: `vless://${ID}@example.com:443?encryption=none&security=reality&sni=www.amd.com&fp=chrome&pbk=${PBK}&sid=ab&type=tcp&flow=xtls-rprx-vision#R`,
  realityPq: `vless://${ID}@example.com:443?encryption=none&security=reality&sni=www.amd.com&fp=chrome&pbk=${PBK}&sid=ab&type=tcp&support-x25519mlkem768=true#PQ`,
  grpc: `vless://${ID}@example.com:2083?encryption=none&security=reality&sni=www.amd.com&fp=chrome&pbk=${PBK}&sid=ab&type=grpc&serviceName=abc#G`,
  xhttp: `vless://${ID}@example.com:2087?encryption=none&security=reality&sni=www.amd.com&fp=chrome&pbk=${PBK}&sid=ab&type=xhttp&path=%2Fx&mode=auto&extra=%7B%22xPaddingBytes%22%3A%22100-1000%22%7D#X`,
  xhttpTls: `vless://${ID}@example.com:443?security=tls&sni=example.com&type=xhttp&path=%2Fp#XT`,
  ws: `vless://${ID}@example.com:443?security=tls&sni=example.com&type=ws&path=%2Fws&host=example.com#W`,
  trojan: `trojan://secret@example.com:443?sni=example.com#T`,
  ss: 'ss://' + Buffer.from('2022-blake3-aes-128-gcm:AAAAAAAAAAAAAAAAAAAAAA==').toString('base64') + '@example.com:8388#S',
  hy2: 'hysteria2://pass@example.com:443?sni=example.com#H'
};

let failed = 0;
const check = (name, fn) => {
  try { fn(); console.log('✓ ' + name); }
  catch (e) { failed++; console.log('✗ ' + name + ' — ' + e.message); }
};

check('auto: Xray только для XHTTP и ключей с ML-KEM', () => {
  assert.equal(needsXray(L.reality, 'auto'), false);
  assert.equal(needsXray(L.grpc, 'auto'), false);
  assert.equal(needsXray(L.ws, 'auto'), false);
  assert.equal(needsXray(L.xhttp, 'auto'), true);
  assert.equal(needsXray(L.realityPq, 'auto'), true);
  assert.equal(needsXray(L.hy2, 'auto'), false);
});
check('xray: всё, что Xray умеет; Hysteria2 остаётся sing-box', () => {
  for (const k of ['reality', 'grpc', 'xhttp', 'ws', 'trojan', 'ss']) assert.equal(needsXray(L[k], 'xray'), true, k);
  assert.equal(needsXray(L.hy2, 'xray'), false);
});
check('sing-box: Xray не используется никогда', () => {
  assert.equal(needsXray(L.xhttp, 'sing-box'), false);
});
check('XHTTP импортируется, но sing-box его сам не собирает', () => {
  const p = parseLink(L.xhttp);
  assert.ok(!p.error, p.error);
  assert.throws(() => buildOutbound(p, 'x'), /Xray/);
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'evaxray-'));
try {
  const keys = ['reality', 'grpc', 'xhttp', 'xhttpTls', 'ws', 'trojan', 'ss'];
  const { config, errors } = buildXrayConfig(keys.map((k, i) => ({ tag: k, link: L[k], port: 30100 + i })));
  check('конфиг Xray собирается для всех ключей', () => assert.deepEqual(errors, {}));
  check('у каждого выхода свой DNS (без петли через туннель)', () => {
    for (const o of config.outbounds.filter((x) => x.tag.startsWith('x-'))) {
      assert.equal(o.streamSettings.sockopt.domainStrategy, 'UseIPv4', o.tag);
    }
    assert.ok(config.dns.servers.length);
  });
  if (fs.existsSync(XRAY)) {
    const file = path.join(tmp, 'xray.json');
    fs.writeFileSync(file, JSON.stringify(config));
    check('xray run -test принимает конфиг', () => execFileSync(XRAY, ['run', '-test', '-c', file], { stdio: 'pipe' }));
  } else {
    console.log('… core/xray.exe нет — проверка самим Xray пропущена (node scripts/fetch-core.mjs)');
  }

  const profiles = [parseLink(L.xhttp), parseLink(L.reality), parseLink(L.hy2)];
  const tag = profileTag(profiles[0].id);
  const xrayExe = 'C:\\Program Files\\EVA VPN\\resources\\core\\xray.exe';
  const cfg = buildConfig({ profile: profiles[0], profiles, mode: 'tun', opts: { xrayPorts: { [tag]: 30200 }, xrayExe },
    paths: { srss: path.join(ROOT, 'core', 'srss') } });
  check('для sing-box ключ Xray — SOCKS на loopback', () => {
    const o = cfg.outbounds.find((x) => x.tag === tag);
    assert.deepEqual({ type: o.type, server: o.server, port: o.server_port }, { type: 'socks', server: '127.0.0.1', port: 30200 });
  });
  check('процесс Xray идёт мимо туннеля, правило раньше перехвата DNS', () => {
    const rules = cfg.route.rules;
    const i = rules.findIndex((r) => r.process_path_regex && r.outbound === 'direct');
    const dns = rules.findIndex((r) => r.action === 'hijack-dns');
    assert.ok(i >= 0 && i < dns, 'правило не найдено или стоит после hijack-dns');
    assert.ok(new RegExp(rules[i].process_path_regex[0].replace('(?i)', ''), 'i').test(xrayExe.toUpperCase()));
  });
  if (fs.existsSync(SB)) {
    const file = path.join(tmp, 'sb.json');
    fs.writeFileSync(file, JSON.stringify(cfg));
    check('sing-box check принимает конфиг туннеля с ключом Xray', () => execFileSync(SB, ['check', '-c', file], { stdio: 'pipe', cwd: path.dirname(SB) }));
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failed) {
  console.log(`\nПровалено: ${failed}`);
  process.exit(1);
}
console.log('\nВсё в порядке.');
