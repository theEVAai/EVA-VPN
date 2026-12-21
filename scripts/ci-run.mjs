/**
 * Запускает проверки по очереди, а при сбое показывает конец вывода прямо
 * в сводке GitHub: журнал открывается только после входа, сводка — всем.
 *
 *   node scripts/ci-run.mjs check-config check-roblox
 */
import { spawnSync } from 'node:child_process';

for (const name of process.argv.slice(2)) {
  const r = spawnSync(process.execPath, ['scripts/' + name + '.mjs'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const output = (r.stdout || '') + (r.stderr || '');
  process.stdout.write(output);
  if (r.status === 0) continue;
  const tail = output.trim().split('\n').slice(-40).join('\n');
  console.log('::error title=' + name + '::' + tail.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A'));
  process.exit(1);
}
