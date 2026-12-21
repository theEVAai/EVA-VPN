// Обновляет src/main/roblox-net.json — сети самой Roblox (AS22697): вход в аккаунт,
// чат, вход в игру и игровые серверы. По ним брандмауэр не выпускает к Roblox ни одну
// программу мимо туннеля (roblox.js). CDN с картинками у Roblox чужой (CloudFront,
// Akamai) и сюда не входит: аккаунта он не видит.
//
// Источник — RIPEstat, открытые данные о маршрутах. Список меняется редко:
// перезапускать перед выпуском.
//
//   node scripts/update-roblox-net.mjs

import { writeFileSync } from 'node:fs';
import { BlockList } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ASN = 'AS22697';
const res = await fetch('https://stat.ripe.net/data/announced-prefixes/data.json?resource=' + ASN);
if (!res.ok) throw new Error('RIPEstat: HTTP ' + res.status);
const prefixes = ((await res.json()).data?.prefixes || []).map((p) => p.prefix);

// Сначала крупные: вложенные в них /24 и /48 правилу не нужны
const seen = new BlockList();
const cidrs = [];
for (const prefix of prefixes.sort((a, b) => a.split('/')[1] - b.split('/')[1])) {
  const [address, bits] = prefix.split('/');
  const family = address.includes(':') ? 'ipv6' : 'ipv4';
  if (seen.check(address, family)) continue;
  seen.addSubnet(address, Number(bits), family);
  cidrs.push(prefix);
}
// Без этой сети правило бесполезно: на ней весь вход в аккаунт. Нет её — ответ не тот
if (!seen.check('128.116.5.3', 'ipv4')) throw new Error('в ответе нет 128.116.0.0/17 — список не записан');

cidrs.sort((a, b) => a.includes(':') - b.includes(':') || a.localeCompare(b, 'en', { numeric: true }));
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main', 'roblox-net.json');
writeFileSync(file, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), asn: ASN, cidrs }, null, 1) + '\n');
console.log(`${ASN}: ${cidrs.length} сетей из ${prefixes.length} объявленных`);
