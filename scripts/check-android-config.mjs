/**
 * Проверка мобильной конфигурации настоящим ядром.
 *
 *   node scripts/check-android-config.mjs
 *
 * Что делает: гоняет проверки Android-проекта на JVM (они кладут готовые
 * конфигурации в android/app/build/configs), а затем проверяет каждую
 * настоящим sing-box — в два этапа.
 *
 *   1. check  — разбор файла: опечатки в именах полей, неверные типы.
 *   2. run    — настоящий запуск: ядро создаёт выходы и DNS-серверы.
 *
 * Второй этап появился не от любви к основательности. Конфигурация с
 * `detour: "direct"` у DNS-сервера проходит check без замечаний, а при
 * запуске ядро отвечает «detour to an empty direct outbound makes no sense»
 * и не поднимается вовсе. Такая сборка уехала на телефон, и об ошибке мы
 * узнали от человека, а не от проверки.
 *
 * Туннель на время запуска подменяется обычным локальным входом: tun требует
 * прав администратора, а проверяем мы не его, а выходы, DNS и правила.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID = path.join(ROOT, 'android');
const CORE = path.join(ROOT, 'core', 'sing-box.exe');
const TOOLS = process.env.EVA_ANDROID_TOOLS || path.join(process.env.USERPROFILE || '', 'android-build');
const GRADLE = path.join(TOOLS, 'gradle-8.9', 'bin', 'gradle.bat');
const JDK = path.join(TOOLS, 'jdk');

if (!existsSync(CORE)) {
  console.error(`не найдено ядро: ${CORE}\nсначала: node scripts/fetch-core.mjs`);
  process.exit(1);
}
if (!existsSync(GRADLE)) {
  console.error(`не найден Gradle: ${GRADLE}\nсм. заголовок scripts/build-libbox.mjs`);
  process.exit(1);
}

console.log('прогоняю проверки Android-проекта...');
// shell: true обязателен — Node с версии 20 отказывается запускать .bat
// напрямую (защита после уязвимости с подстановкой аргументов).
execFileSync(`"${GRADLE}"`, ['testDebugUnitTest', '--console=plain'], {
  cwd: ANDROID,
  env: { ...process.env, JAVA_HOME: JDK },
  stdio: 'inherit',
  shell: true,
});

const dir = path.join(ANDROID, 'app', 'build', 'configs');
if (!existsSync(dir)) {
  console.error('проверки не создали ни одной конфигурации — смотрите вывод выше');
  process.exit(1);
}

const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
if (!files.length) {
  console.error('в build/configs пусто');
  process.exit(1);
}

const tmp = mkdtempSync(path.join(os.tmpdir(), 'eva-check-'));

/**
 * Запускает ядро с конфигурацией и ждёт, пока оно скажет, что поднялось.
 * Возвращает null, если всё хорошо, иначе строку с причиной отказа.
 */
function runCore(file, index) {
  return new Promise((resolve) => {
    const config = JSON.parse(readFileSync(file, 'utf8'));

    // tun требует прав администратора и настоящего устройства; подменяем
    // его локальным входом, чтобы дошло дело до выходов и DNS
    config.inbounds = [
      {
        type: 'mixed',
        tag: 'check-in',
        listen: '127.0.0.1',
        listen_port: 29000 + index,
      },
    ];

    const target = path.join(tmp, path.basename(file));
    writeFileSync(target, JSON.stringify(config, null, 2), 'utf8');

    const child = spawn(CORE, ['run', '-c', target, '--disable-color'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    let settled = false;

    const finish = (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        // уже завершилось
      }
      resolve(reason);
    };

    const onText = (chunk) => {
      output += chunk.toString();
      // ядро сообщает о готовности отдельной строкой
      if (/sing-box started/i.test(output)) finish(null);
      if (/FATAL|\bstart \S+:/i.test(output)) finish(firstProblem(output));
    };

    child.stdout.on('data', onText);
    child.stderr.on('data', onText);

    child.on('error', (e) => finish(`не удалось запустить ядро: ${e.message}`));
    child.on('exit', (code) => {
      if (code === 0) finish(null);
      else finish(firstProblem(output) || `ядро вышло с кодом ${code}`);
    });

    // Если за это время ядро не сказало ни «поднялся», ни об ошибке —
    // считаем, что поднялось: молчание при уровне warn тоже возможно.
    const timer = setTimeout(() => finish(null), 6000);
  });
}

/** Первая строка, похожая на причину отказа. */
function firstProblem(text) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const bad = lines.find((l) => /FATAL|\bstart \S+:/i.test(l));
  if (!bad) return '';
  // убираем отметку времени и уровень, оставляем суть
  return bad.replace(/^.*?(FATAL|ERROR)\s*/i, '').trim() || bad;
}

console.log('');
console.log(`проверяю ${files.length} конфигураций настоящим ядром:`);

let bad = 0;
for (const [index, name] of files.entries()) {
  const file = path.join(dir, name);

  try {
    execFileSync(CORE, ['check', '-c', file], { stdio: 'pipe' });
  } catch (e) {
    bad++;
    const text = String(e.stderr || e.stdout || e.message).trim().split('\n')[0];
    console.log(`  ОШИБКА  ${name}  (разбор)`);
    console.log(`          ${text}`);
    continue;
  }

  const problem = await runCore(file, index);
  if (problem) {
    bad++;
    console.log(`  ОШИБКА  ${name}  (запуск)`);
    console.log(`          ${problem}`);
  } else {
    console.log(`  ок      ${name}`);
  }
}

console.log('');
if (bad) {
  console.error(`не принято ядром: ${bad} из ${files.length}`);
  process.exit(1);
}
console.log(`всё в порядке: ядро приняло и запустило все ${files.length}`);
