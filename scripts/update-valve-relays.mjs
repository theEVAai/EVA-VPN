// Обновляет src/main/valve-relays.json — адреса ретрансляторов Valve, через которые
// идут матчи Deadlock, CS2 и Dota 2 (правила «… напрямую», rules.js).
//
// Игровые серверы Valve напрямую не видны: клиент ходит к ним через свои
// ретрансляторы (Steam Datagram Relay). Их список Valve отдаёт открыто, по игре.
// Правило по процессу игры ловит всё и так, адреса — подстраховка на случай,
// когда ядро не узнало процесс у UDP-соединения. Список меняется редко:
// перезапускать перед выпуском, если давно не обновлялся.
//
//   node scripts/update-valve-relays.mjs

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const GAMES = { deadlock: 1422450, cs2: 730, dota2: 570 };
const out = { updated: new Date().toISOString().slice(0, 10) };

for (const [key, appid] of Object.entries(GAMES)) {
  const res = await fetch(`https://api.steampowered.com/ISteamApps/GetSDRConfig/v1/?appid=${appid}`);
  if (!res.ok) throw new Error(`${key}: HTTP ${res.status}`);
  const data = await res.json();
  const ips = new Set();
  for (const pop of Object.values(data.pops || {})) {
    for (const relay of pop.relays || []) if (/^\d+\.\d+\.\d+\.\d+$/.test(relay.ipv4 || '')) ips.add(relay.ipv4);
  }
  if (ips.size < 20) throw new Error(`${key}: слишком мало ретрансляторов (${ips.size}) — ответ Valve изменился?`);
  out[key] = [...ips].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((ip) => ip + '/32');
  console.log(`${key}: ${ips.size} ретрансляторов`);
}

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'main', 'valve-relays.json');
writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
console.log('записано', file);
