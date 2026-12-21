'use strict';

const $ = (id) => document.getElementById(id);
const api = window.eva;

let state = null;
let keySelectionRequest = 0;

/* ------------------------------------------------------------------ */
/* Язык                                                                */
/* ------------------------------------------------------------------ */

let lang = 'ru';
/** Последняя удачная задержка: показывается, пока новая проба не пройдёт. */
let lastPing = null;
/** Перевод. До первого applyLang — тождество, то есть русский оригинал. */
let t = (s) => s;

/**
 * Статический текст разметки. Оригиналы снимаются один раз, до первой
 * отрисовки: иначе в «оригинал» попало бы уже подставленное значение
 * (например, имя ключа вместо «ключ не добавлен»).
 */
let i18nNodes = null;

function collectI18n() {
  i18nNodes = [];
  const cyr = /[А-Яа-яЁё]/;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeValue && cyr.test(n.nodeValue)) i18nNodes.push({ node: n, orig: n.nodeValue });
  }
  for (const el of document.querySelectorAll('[aria-label],[title],[placeholder]')) {
    for (const a of ['aria-label', 'title', 'placeholder']) {
      const v = el.getAttribute(a);
      if (v && cyr.test(v)) i18nNodes.push({ el, attr: a, orig: v });
    }
  }
}

function applyLang(next) {
  lang = next;
  t = window.I18N.translator(lang);
  if (!i18nNodes) collectI18n();
  for (const item of i18nNodes) {
    // пробелы по краям сохраняем: в разметке они держат вёрстку
    const lead = item.orig.match(/^\s*/)[0];
    const tail = item.orig.match(/\s*$/)[0];
    // Абзацы в разметке разбиты на строки, а в словаре записаны одной.
    // Без схлопывания пробелов такой текст просто не находится.
    const value = t(item.orig.trim().replace(/\s+/g, ' '));
    if (item.node) item.node.nodeValue = lead + value + tail;
    else item.el.setAttribute(item.attr, value);
  }
  document.documentElement.lang = lang;
}
/* ------------------------------------------------------------------ */
/* Утилиты                                                             */
/* ------------------------------------------------------------------ */

function fmtSpeed(bytes) {
  if (bytes < 1024) return bytes + t(' Б/с');
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + t(' КБ/с');
  return (bytes / 1048576).toFixed(1) + t(' МБ/с');
}

function fmtBytes(bytes) {
  if (bytes < 1024) return bytes + t(' Б');
  if (bytes < 1048576) return (bytes / 1024).toFixed(0) + t(' КБ');
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + t(' МБ');
  return (bytes / 1073741824).toFixed(2) + t(' ГБ');
}

function fmtUptime(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

let toastTimer = null;
function toast(text, kind) {
  const el = $('toast');
  el.textContent = t(text);
  el.className = 'toast show' + (kind ? ' ' + kind : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = 'toast'), 2600);
}

function keyIdOf(p) {
  if (!p) return '';
  return p.uuid || p.password || p.server;
}

function esc(str) {
  return String(str).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* ------------------------------------------------------------------ */
/* Цвет ключа                                                          */
/* ------------------------------------------------------------------ */

const KEY_COLORS = [
  ['#2450e8', 'EVA'],       ['#4a6ff0', 'Лазурь'],   ['#00b4d8', 'Циан'],
  ['#00d0a4', 'Мята'],      ['#14b88a', 'Изумруд'],  ['#64c832', 'Лайм'],
  ['#e8c020', 'Янтарь'],    ['#f08a24', 'Оранж'],    ['#e8503a', 'Алый'],
  ['#a8324f', 'Вино'],      ['#e0447a', 'Розовый'],  ['#b44ae8', 'Фиолет'],
  ['#7a5cff', 'Индиго'],    ['#8892a8', 'Сталь'],    ['#d8cdb8', 'Крем']
];

const DEFAULT_COLOR = KEY_COLORS[0][0];

let currentColor = null;
let firstPaint = true;

/** Цвет активного ключа виден в скважине сердца. Само сердце остаётся фирменным. */
function applyColor(hex) {
  const color = hex || DEFAULT_COLOR;
  if (color === currentColor) return;
  const changed = currentColor !== null;
  currentColor = color;
  document.documentElement.style.setProperty('--accent', color);
  if (changed && !firstPaint) {
    document.body.classList.remove('keyswap');
    void document.body.offsetWidth; // перезапуск анимации
    document.body.classList.add('keyswap');
    setTimeout(() => document.body.classList.remove('keyswap'), 950);
  }
}

function openPalette(chip, id, active) {
  const pop = $('palettePop');
  pop.innerHTML = KEY_COLORS.map(
    ([hex, name]) =>
      `<button class="swatch${hex === active ? ' active' : ''}" data-color="${hex}" data-for="${id}" style="background:${hex}" title="${t(name)}"></button>`
  ).join('');
  pop.hidden = false;

  // держим меню в пределах окна
  const r = chip.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  let left = r.left - 4;
  let top = r.bottom + 6;
  if (left + w > window.innerWidth - 8) left = window.innerWidth - w - 8;
  if (top + h > window.innerHeight - 8) top = r.top - h - 6;
  pop.style.left = Math.max(8, left) + 'px';
  pop.style.top = Math.max(8, top) + 'px';
}

function closePalette() {
  const pop = $('palettePop');
  if (pop) pop.hidden = true;
}

/* ------------------------------------------------------------------ */
/* Отрисовка состояния                                                 */
/* ------------------------------------------------------------------ */

let lastShape = '';

function render(s) {
  const shape = s.state + '|' + s.profiles.length;
  if (lastShape && shape !== lastShape && (s.state === 'running' || s.state === 'stopped')) setTimeout(refreshPings, 1500);
  lastShape = shape;
  state = s;
  if (s.lang && s.lang !== lang) applyLang(s.lang);
  const running = s.state === 'running';
  const busy = s.state === 'starting' || s.state === 'stopping';

  // туннеля нет, а killswitch ещё держит трафик — это не ошибка, это защита
  const locked = !running && !busy && s.guard && s.guard.killSwitch;

  document.body.classList.toggle('on', running);
  document.body.classList.toggle('busy', busy);
  document.body.classList.toggle('locked', locked);

  $('statusText').textContent = busy
    ? (s.state === 'starting' ? t('Подключение') : t('Отключение'))
    : running
      ? t('Защищено')
      : locked
        ? t('Сеть заблокирована')
        : t('Не защищено');

  // Подпись у ползунка: что случится по нажатию, а на включённом — сколько он работает
  $('cText').textContent = busy
    ? (s.state === 'starting' ? t('Подключаюсь…') : t('Отключаюсь…'))
    : running
      ? t('Подключено') + (s.uptime ? ' · ' + fmtUptime(s.uptime) : '')
      : locked
        ? t('Снять блокировку')
        : t('Подключиться');
  $('btnPower').setAttribute('aria-label', running ? t('Выключить VPN') : t('Включить VPN'));

  const p = s.profile;
  if (locked) {
    $('subText').textContent = t('// защита держит трафик — нажмите сердце внизу, чтобы снять');
  } else if (running && p) {
    $('subText').textContent = '// ' + p.name + ' · ' + (s.mode === 'tun' ? t('туннель') : t('прокси'));
  } else if (p) {
    $('subText').textContent = '// ' + p.name;
  } else {
    $('subText').textContent = t('// ключ не добавлен');
  }

  // служебная строка
  const guard = [];
  if (s.settings.killSwitch) guard.push(t('без утечек'));
  if (s.settings.vpnPriority) guard.push(t('приоритет'));
  if (s.settings.blockIpv6) guard.push('ipv6 off');
  const modeName = s.settings.mode === 'tun' ? t('весь компьютер') : t('прокси');
  $('stripMode').textContent = '// ' + modeName;
  $('stripGuard').textContent = guard.length ? '// ' + guard.join(' · ') : t('// защита выкл');
  $('stripGuard').classList.toggle('on', running && guard.length > 0);
  $('modeRow').textContent = modeName + (s.settings.killSwitch ? ' · ' + t('без утечек') : '');

  $('applyBar').hidden = !s.pendingRestart;
  $('metrics').hidden = !running;
  // после отключения старая задержка ничего не значит
  if (!running && lastPing) {
    lastPing = null;
    $('mPing').textContent = '—';
    $('mPing').classList.remove('stale');
  }
  $('keyVal').textContent = p ? keyIdOf(p) : t('ключ не добавлен');
  $('version').textContent = 'v' + s.version;
  $('aboutVer').textContent = t('Версия ') + s.version + ' · SING-BOX';
  $('keysCount').textContent = s.profiles.length ? s.profiles.length + t(' шт.') : t('нет');

  applyColor(p && p.color);

  document.querySelectorAll('input[name="mode"]').forEach((r) => {
    r.checked = r.value === s.settings.mode;
  });
  document.querySelectorAll('[data-set]').forEach((el) => {
    const key = el.dataset.set;
    if (el.type === 'checkbox') el.checked = !!s.settings[key];
    else if (document.activeElement !== el) el.value = s.settings[key];
  });

  renderRoblox(s);
  renderKeys(s);
  renderServers(s);
  renderBlocks(s);
  renderSplit(s);
  window.DomainRoutes.render(s);
  renderUpdate(s.update);
  if (s.justUpdated) showThanks(s.justUpdated);
  if (currentTab === 'panelAccount') renderAccount();
}

/* ------------------------------------------------------------------ */
/* Roblox только через VPN                                             */
/* ------------------------------------------------------------------ */

/** Что сейчас с Roblox, одной строкой. Сначала то, что требует действия. */
function robloxText(s) {
  const r = s.roblox || {};
  if (r.firewall === 'bypassed') return t('// брандмауэр Windows выключен — защита не держит, включите его');
  if (r.firewall === 'none') {
    return s.isAdmin
      ? t('// Windows не приняла правила — подробности в журнале')
      : t('// защита не стоит: нужны права администратора');
  }
  if (s.state !== 'running') return t('// VPN выключен — Roblox закрыт');
  if (s.mode === 'proxy') return t('// в режиме прокси открывается только сайт Roblox, игра закрыта');
  if (!r.exit) return t('// заработает после переподключения');
  if (r.exit.state === 'blocked') return t('// у сервера российский адрес — Roblox закрыт, выберите другой сервер');
  if (r.exit.state === 'open') return t('// открыт через VPN, страна для Roblox: ') + r.exit.country;
  return t('// проверяю адрес сервера…');
}

function renderRoblox(s) {
  const on = s.settings.robloxGuard !== false;
  $('robloxGuard').checked = on;
  $('robloxState').hidden = !on;
  if (on) $('robloxState').textContent = robloxText(s);
  document.querySelectorAll('.roblox-more').forEach((el) => { el.hidden = !on; });
  $('robloxCleanNow').hidden = !on || !s.settings.robloxClean;
  $('robloxCleanInfo').textContent = robloxCleanText(s.roblox && s.roblox.clean);
  robloxServers($('robloxServer'), s, s.settings.robloxPin);
  askRobloxFix(s);
}

function robloxCleanText(clean) {
  if (clean && clean.waiting) return t('жду, пока вы закроете Roblox и Studio');
  const last = clean && clean.last;
  if (!last) return t('пока ничего не удалялось');
  const at = new Date(last.at).toLocaleString(lang, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return at + ' · ' + t('журналов ') + last.logs + t(', кэшей ') + last.caches + (last.region ? t(', страна ') + last.region : '');
}

/** Список серверов для Roblox. Российские не предлагаем: с их адресом он закрыт. */
function robloxServers(select, s, chosen) {
  if (document.activeElement === select) return;   // человек как раз выбирает
  const fit = s.profiles.filter((p) => splitFlag(p.name).code !== 'RU' || p.id === chosen);
  const lost = chosen && !fit.some((p) => p.id === chosen);
  select.innerHTML =
    `<option value="">${t('Тот же, что для всего')}</option>` +
    (lost ? `<option value="${esc(chosen)}">${t('Сервер удалён — выберите другой')}</option>` : '') +
    fit.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  select.value = chosen || '';
}

let robloxFixShown = false;

/** Один раз, после «Спасибо за обновление»: у кого Roblox есть и сервер уже добавлен. */
function askRobloxFix(s) {
  if (robloxFixShown || s.settings.robloxAsked || s.justUpdated || !s.profiles.length) return;
  if (!s.roblox || !s.roblox.installed || $('modalThanks').classList.contains('show')) return;
  robloxFixShown = true;
  const fit = s.profiles.filter((p) => splitFlag(p.name).code !== 'RU');
  const first = fit.find((p) => p.id === s.activeId) || fit[0];
  robloxServers($('robloxFixServer'), s, first ? first.id : null);
  $('modalRobloxFix').classList.add('show');
}

async function answerRobloxFix(yes) {
  const pin = $('robloxFixServer').value || null;
  $('modalRobloxFix').classList.remove('show');
  if (yes) {
    await api.setSetting('robloxPin', pin);
    await api.setSetting('robloxClean', true);
  }
  let next = await api.setSetting('robloxAsked', true);
  // Защита обычно уже включена: повторное включение зря попросило бы переподключиться
  if ((next.settings.robloxGuard !== false) !== yes) next = await api.setSetting('robloxGuard', yes);
  render(next);
  if (yes) toast(t('Готово. Roblox открывается только через VPN'), 'ok');
}

/* ------------------------------------------------------------------ */
/* Раздельное туннелирование                                           */
/* ------------------------------------------------------------------ */

const SPLIT_ROW = {
  off: 'выключено',
  exclude: 'программ мимо VPN: ',
  include: 'программ через VPN: '
};

function renderSplit(s) {
  const mode = s.settings.splitMode || 'off';
  const apps = s.settings.splitApps || [];

  document.querySelectorAll('input[name="splitMode"]').forEach((r) => {
    r.checked = r.value === mode;
  });

  // Поиск и фильтр нужны, когда сайтов много; на трёх правилах они только пугают
  $('domainTools').hidden = (s.settings.domainRules || []).length < 6;

  $('splitRow').textContent =
    t('сайтов: ') + (s.settings.domainRules || []).filter((rule) => rule.enabled).length +
    (mode !== 'off' && apps.length ? ' · ' + t(SPLIT_ROW[mode]) + apps.length : '');

  const box = $('splitList');
  if (!apps.length) {
    box.innerHTML = t('<div class="appempty">список пуст — режим не действует</div>');
    return;
  }
  box.innerHTML = apps
    .map(
      (name) =>
        '<div class="appitem"><span>' + esc(name) + '</span>' +
        '<button class="appdel" data-app="' + esc(name) + t('" aria-label="Убрать">') +
        '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>'
    )
    .join('');
}

async function splitAddTyped() {
  const el = $('splitName');
  const text = el.value.trim();
  if (!text) return;
  const r = await api.splitAdd(text);
  el.value = '';
  render(await api.getState());
  toast(r.added ? t('Добавлено: ') + r.added : t('Уже в списке'), r.added ? 'ok' : 'err');
}
/* ------------------------------------------------------------------ */
/* Обновление                                                          */
/* ------------------------------------------------------------------ */

let upd = null;

/** Что делает большая кнопка в каждом из состояний. */
/**
 * Одна кнопка на весь путь: нажатие скачивает и ставит без второго
 * подтверждения. Промежуточные состояния только сообщают, что идёт работа.
 */
const UPD_BUTTON = {
  idle:        { text: 'Проверить', on: true },
  checking:    { text: 'Проверяю…', on: false },
  available:   { text: 'Обновить', on: true },
  downloading: { text: 'Подождите…', on: false },
  ready:       { text: 'Обновить', on: true },
  installing:  { text: 'Подождите…', on: false },
  error:       { text: 'Попробовать снова', on: true }
};

/** Момент запуска окна: по нему решаем, показывать ли полосу проверки. */
const BOOT_AT = Date.now();

function renderUpdate(u) {
  if (!u) return;
  upd = u;
  const has = Boolean(u.latest);

  // намёки снаружи панели
  $('menuDot').hidden = !has;
  $('rowUpdate').hidden = !has;
  if (has) $('updateRow').textContent = t('версия ') + u.latest.version + t(' готова к установке');

  $('updFrom').textContent = 'v' + u.current;
  $('updTo').textContent = has ? 'v' + u.latest.version : 'v' + u.current;

  const hint = $('updHint');
  if (u.state === 'error') hint.textContent = t('Не получилось: ') + (u.error || t('без описания'));
  else if (u.state === 'checking') hint.textContent = t('Смотрю, нет ли новой версии…');
  else if (u.state === 'installing') hint.textContent = t('Запускаю установщик. Приложение сейчас закроется и откроется заново.');
  else if (u.state === 'ready') hint.textContent = t('Файл загружен и проверен по контрольной сумме. Можно ставить.');
  else if (u.state === 'downloading') hint.textContent = u.progress && u.progress.attempt > 1
    ? t('Повторная загрузка: ') + u.progress.attempt + '/3'
    : t('Скачиваю обновление. Загрузку можно отменить.');
  else if (has) {
    const mb = (u.latest.size / 1048576).toFixed(1);
    hint.textContent = t('Скачать нужно ') + mb + t(' МБ. ') +
      (u.latest.notes ? u.latest.notes.split('\n')[0] : t('Установка идёт поверх текущей версии.'));
  } else {
    hint.textContent = u.error
      ? t('Проверить не вышло: ') + u.error
      : t('У вас последняя версия.');
  }

  // полоса прогресса
  const p = u.progress;
  const showProg = u.state === 'downloading' && p;
  $('updProg').hidden = !showProg;
  if (showProg) {
    $('updFill').style.width = p.percent + '%';
    $('updPct').textContent = p.percent + '%';
    $('updBytes').textContent = fmtBytes(p.received) + t(' из ') + fmtBytes(p.total);
    $('updSpeed').textContent = p.speed ? fmtSpeed(p.speed) : '';
  }

  const btn = UPD_BUTTON[u.state] || UPD_BUTTON.idle;
  $('btnUpdGo').textContent = t(btn.text);
  $('btnUpdGo').disabled = !btn.on;
  $('btnUpdCancel').hidden = u.state !== 'downloading';

  renderUpdateBar(u);
}

/**
 * Полоса внизу окна. При запуске показывает, что идёт проверка; дальше
 * живёт только когда есть о чём сказать. Прогресс рисуется заливкой самой
 * полосы, поэтому она остаётся одной строкой и ничего не загораживает.
 */
function renderUpdateBar(u) {
  const bar = $('updateBar');
  const btn = $('updateBarBtn');

  let show = true;
  let label = '';
  let action = null;
  let width = 0;

  switch (u.state) {
    case 'checking':
      // раз в шесть часов мигать полосой незачем: показываем только на старте
      show = Date.now() - BOOT_AT < 90000;
      label = t('// проверяю обновления…');
      break;
    case 'available':
      label = t('// вышла версия ') + u.latest.version;
      action = 'update';
      break;
    case 'downloading':
      width = u.progress ? u.progress.percent : 0;
      label = t('// подождите чуть-чуть · ') + width + '%';
      action = 'cancel';
      break;
    case 'ready':
      label = t('// обновление скачано');
      width = 100;
      break;
    case 'installing':
      label = t('// подождите, приложение перезапустится');
      width = 100;
      break;
    case 'error':
      label = t('// не получилось обновиться');
      action = 'update';
      break;
    default:
      show = false;
  }

  bar.hidden = !show;
  bar.classList.toggle('ready', u.state !== 'checking');
  $('updateBarText').textContent = label;
  $('updateBarFill').style.width = width + '%';

  btn.hidden = !action;
  if (action) {
    btn.textContent = action === 'cancel' ? t('Отменить') : t('Обновить');
    btn.dataset.act = action;
  }

  // две полосы в одном месте наложились бы: сдвигаем «применить» выше
  $('applyBar').style.bottom = show ? '112px' : '';
}

/**
 * Весь путь обновления по одному нажатию: проверить, скачать, поставить.
 * Второго подтверждения нет — человек уже сказал «обнови».
 */
let updateTask = null;
function runUpdate() {
  if (updateTask) return updateTask;
  updateTask = runUpdateInner().catch((e) => toast(e.message || t('Не получилось обновиться'), 'err'))
    .finally(() => { updateTask = null; });
  return updateTask;
}

async function runUpdateInner() {
  if (!upd) return;

  // ещё не знаем, есть ли что ставить
  if (!upd.latest) {
    const s = await api.updateCheck();
    renderUpdate(s);
    if (!s.latest) {
      toast(s.error ? t('Проверить не вышло: ') + s.error : t('Установлена последняя версия'),
            s.error ? 'err' : 'ok');
      return;
    }
  }

  // файл ещё не лежит на диске — качаем и сразу ставим
  if (upd.state !== 'ready') {
    const r = await api.updateDownload();
    if (!r.ok) {
      if (!r.cancelled) toast(r.error, 'err');
      return;
    }
  }

  const i = await api.updateInstall();
  if (!i.ok) toast(i.error, 'err');
}

/** Кнопка в панели: у неё же роль «просто проверить», когда обновления нет. */
async function updateAction() {
  if (!upd) return;
  if (upd.state === 'idle') {
    const s = await api.updateCheck();
    renderUpdate(s);
    if (!s.latest && !s.error) toast(t('Установлена последняя версия'), 'ok');
    return;
  }
  return runUpdate();
}

let thanksShown = false;

function showThanks(m) {
  if (thanksShown) return;
  thanksShown = true;
  $('thanksVer').textContent = t('Версия ') + m.to + t(' на месте. Ключи, вход в кабинет и настройки остались как были.');
  $('modalThanks').classList.add('show');
  api.updateSeen();
}

/* ------------------------------------------------------------------ */
/* Блокировки и обходы                                                 */
/* ------------------------------------------------------------------ */

function renderBlocks(s) {
  const box = $('blocksList');
  if (!box || !s.modules) return;

  const groups = [
    [t('// что режем'), 'reject'],
    [t('// что пускаем мимо vpn'), 'direct']
  ];
  box.innerHTML = groups
    .map(([label, action]) => {
      const rows = s.modules
        .filter((m) => m.action === action)
        .map(
          (m) =>
            `<label class="sw"><span>${esc(m.title)}` +
            (m.badge ? `<b class="must">${esc(m.badge)}</b>` : '') +
            `<em>${esc(m.hint)}</em></span>` +
            `<input type="checkbox" data-mod="${m.key}"${s.settings[m.key] ? ' checked' : ''} /><i></i></label>`
        )
        .join('');
      return `<div class="blockgroup"><div class="glabel">${label}</div>${rows}</div>`;
    })
    .join('');

  const on = s.modules.filter((m) => s.settings[m.key]).length;
  $('blocksCount').textContent = on + t(' из ') + s.modules.length + t(' включено');
}

let siteData = null;
let siteBusy = false;
let needCode = false;
// Код входа через сайт, пока человек подтверждает его в браузере
let linkCode = null;

function accountLinkHtml() {
  return `
    <div class="glabel">${t('// вход через сайт')}</div>
    <div class="card">
      <p class="note" style="padding-top:12px">${t('В браузере открылась страница входа. Войдите на сайте как обычно и подтвердите устройство — код там должен совпасть с этим:')}</p>
      <div class="linkcode">${esc(linkCode)}</div>
    </div>
    <div class="btnrow"><button class="ghost" id="siteLinkCancelBtn">${t('Отмена')}</button></div>`;
}

function accountLoginHtml(error) {
  if (linkCode) return accountLinkHtml();
  return `
    <p class="hint">${t('Войдите тем же логином и паролем, что на сайте, — серверы вашей подписки появятся на главном сами.')}</p>
    <div class="card">
      <label class="field"><span>${t('Почта')}</span><input type="email" id="siteEmail" spellcheck="false" autocomplete="off" /></label>
      <label class="field"><span>${t('Пароль')}</span><input type="password" id="sitePass" autocomplete="off" /></label>
      ${needCode ? `<label class="field"><span>${t('Код 2FA')}</span><input type="text" id="siteCode" inputmode="numeric" autocomplete="off" /></label>` : ''}
    </div>
    ${error ? `<p class="note" style="color:var(--danger)">${esc(error)}</p>` : ''}
    <div class="btnrow"><button class="primary" id="siteLoginBtn">${t('Войти')}</button></div>
    <div class="btnrow">
      <button class="ghost" id="siteLinkBtn">${t('Войти через сайт')}</button>
      <button class="ghost" data-link="https://panda.theeva.ai/login">${t('Регистрация')}</button>
    </div>
    <p class="hint">${t('Входите через Telegram? Нажмите «Войти через сайт»: подтвердите вход в браузере, и приложение войдёт само.')}</p>`;
}

/**
 * Кабинет: баланс и тариф одним блоком, как на сайте (владелец 11.12: «баланс
 * тарифа совместили в одно»). Выбора серверов здесь больше нет — они на
 * главном, в один клик.
 */
function accountDashHtml(d) {
  const me = d.me || {};
  const plan = me.plan;
  const key = d.key;

  const days = me.daysUnlimited
    ? t('без ограничения по сроку')
    : me.expiresAt
      ? t('хватит на ') + me.daysLeft + t(' дн. · до ') + new Date(me.expiresAt).toLocaleDateString(lang === 'en' ? 'en-GB' : 'ru-RU')
      : '';
  let traffic = '';
  if (plan && plan.trafficGb) {
    const used = key && key.trafficUsedGb != null ? key.trafficUsedGb : 0;
    traffic = plan.trafficGb >= 99999
      ? `<p class="acc-note">${t('Трафик: ')}${used}${t(' ГБ · без ограничения')}</p>`
      : `<p class="acc-note">${t('Трафик: ')}${used}${t(' из ')}${plan.trafficGb}${t(' ГБ')}</p>` +
        `<div class="accbar"><i style="width:${Math.min(100, Math.round((used / plan.trafficGb) * 100))}%"></i></div>`;
  }

  // Лояльность: удвоенные дни — главный повод позвать друзей. Скидка
  // действует только на PRO (loyaltyDiscount с сайта); статус без PRO —
  // повод сменить тариф, а не «дни идут медленнее»
  const loy = d.loyalty;
  let loyalty = '';
  if (me.loyaltyDiscount) loyalty = t('Лояльность активна: дни идут вдвое медленнее');
  else if (me.isLoyal) loyalty = t('Лояльность заработана — скидка действует на тарифе PRO');
  else if (loy && loy.required) loyalty = t('Лояльность: друзей ') + (loy.signupsAfterMe || 0) + ' / ' + loy.required;

  const news = d.news
    ? `<div class="acc-news"><b>${esc(d.news.title)}</b><p>${esc(d.news.body)}</p></div>`
    : '';

  return `
    ${news}
    <div class="acc-hero">
      <span class="acc-kicker">${esc(me.displayName || t('аккаунт'))}</span>
      <span class="acc-balance">${me.balanceRub != null ? esc(me.balanceRub) + ' ₽' : '—'}</span>
      <p class="acc-plan">${plan ? t('Тариф ') + '<b>' + esc(plan.nameRu) + '</b>' : t('Тариф не выбран')}${days ? ' · ' + esc(days) : ''}</p>
      ${traffic}
      ${loyalty ? `<p class="acc-note">${esc(loyalty)}</p>` : ''}
    </div>
    <div class="card">
      <button class="row" data-link="https://panda.theeva.ai/dashboard">
        <span class="ricon"><svg viewBox="0 0 24 24"><path d="M3 10h18M7 15h4"/><rect x="3" y="5" width="18" height="14" rx="2"/></svg></span>
        <span class="rtext">${t('Пополнить и сменить тариф')}<em>${t('на сайте')}</em></span>
        <svg class="chev" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>
      </button>
      <button class="row" id="siteImportBtn">
        <span class="ricon"><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/></svg></span>
        <span class="rtext">${t('Обновить серверы')}<em>${t('если на сайте что-то поменялось')}</em></span>
      </button>
      <button class="row" data-open="panelSupport">
        <span class="ricon"><svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg></span>
        <span class="rtext">${t('Поддержка')}<em>${t('чат с нами')}</em></span>
        <svg class="chev" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>
      </button>
    </div>
    ${(d.errors || []).length ? '<p class="note" style="color:var(--danger)">' + esc(d.errors.map(t).join(' · ')) + '</p>' : ''}
    <div class="btnrow"><button class="ghost" id="siteLogoutBtn">${t('Выйти')}</button></div>`;
}

function renderAccount(error) {
  const box = $('accountBox');
  if (!box || !state) return;
  if (siteBusy) {
    box.innerHTML = `<div class="emptyhint">${t('Загрузка…')}</div>`;
    return;
  }
  if (!state.site || !state.site.authorized) {
    box.innerHTML = accountLoginHtml(error);
    return;
  }
  if (!siteData) {
    box.innerHTML = '<div class="emptyhint">' + (error ? esc(error) : t('Нет данных')) + '</div>' +
      `<div class="btnrow"><button class="primary" id="siteReloadBtn">${t('Обновить')}</button></div>`;
    return;
  }
  box.innerHTML = accountDashHtml(siteData);
}

async function refreshAccount() {
  if (!state || !state.site || !state.site.authorized) return renderAccount();
  siteBusy = true;
  renderAccount();
  const res = await api.siteRefresh();
  siteBusy = false;
  if (res.ok) {
    siteData = res.data;
    renderAccount();
  } else {
    siteData = null;
    if (res.code === 'UNAUTHORIZED') render(await api.getState());
    renderAccount(res.error);
  }
}

/** Ключи из подписки кабинета и все прочие («свои»). */
function splitProfiles(s) {
  const account = new Set(s.accountSubIds || []);
  const mine = (p) => account.has(p.source);
  return { account: s.profiles.filter(mine), own: s.profiles.filter((p) => !mine(p)) };
}

function renderKeys(s) {
  const box = $('keysList');
  if (!s.profiles.length) {
    box.innerHTML = `<div class="emptyhint">${t('Серверов пока нет. Войдите в кабинет — серверы подписки придут сами. Или добавьте свой ключ.')}</div>`;
    return;
  }
  const subName = (id) => {
    const sub = s.subs.find((x) => x.id === id);
    return sub ? sub.name : null;
  };
  const card = (p) => {
    const active = p.id === s.activeId;
    const from = p.source && p.source !== 'manual' ? subName(p.source) : null;
    const meta = from && !(s.accountSubIds || []).includes(p.source) ? t('из подписки ') + from : t('свой ключ');
    const color = p.color || DEFAULT_COLOR;
    return `<div class="keyitem">
      <div class="keycard${active ? ' active' : ''}" data-id="${p.id}">
        <button class="kcolor" data-colorbtn="${p.id}" title="${t('Цвет ключа')}"><i style="background:${color}"></i></button>
        <span class="kinfo"><span class="kname">${esc(p.name)}</span>${(s.accountSubIds || []).includes(p.source) ? '' : `<span class="kmeta">${esc(meta)}</span>`}</span>
        <button class="kdel" data-del="${p.id}" title="${t('Удалить')}">
          <svg viewBox="0 0 24 24"><path d="M5 7h14M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V5h6v2"/></svg>
        </button>
      </div>
    </div>`;
  };
  const { account, own } = splitProfiles(s);
  box.innerHTML =
    (account.length ? `<div class="glabel">${t('// ваша подписка')}</div>` + account.map(card).join('') : '') +
    (own.length ? `<div class="glabel">${t('// свои ключи')}</div>` + own.map(card).join('') : '');
}

/* ------------------------------------------------------------------ */
/* Серверы на главном                                                  */
/* ------------------------------------------------------------------ */

/** Пинг каждого ключа, мс (ping.js в главном процессе). */
let pings = {};
let pingTimer = null;
let pingBusy = false;
/** Ключ, на который человек только что нажал: подсвечиваем, пока ядро переключается */
let pendingKey = null;

/**
 * «🇳🇱 Amsterdam» → флаг и город; «VPN 🇩🇪 DE» → код страны DE.
 * Флаг в начале имени рисуется крупно вместо кружка. Если флаг внутри имени
 * (так подписаны выходы «VPN …»), в кружке — первая буква кода страны
 * (владелец 11.12: «Финляндия F, Германия D»): флаг — это пара региональных
 * символов, их номера в блоке и есть буквы кода.
 */
function splitFlag(name) {
  const text = String(name || '');
  const lead = text.match(/^\s*((?:\uD83C[\uDDE6-\uDDFF]){2})\s*(.*)$/);
  const pair = text.match(/\uD83C([\uDDE6-\uDDFF])\uD83C([\uDDE6-\uDDFF])/);
  const code = pair ? String.fromCharCode(pair[1].charCodeAt(0) - 0xDDE6 + 65, pair[2].charCodeAt(0) - 0xDDE6 + 65) : '';
  return lead ? { flag: lead[1], code, title: lead[2] || lead[1] } : { flag: '', code, title: text };
}

function pingClass(ms) {
  if (ms == null) return '';
  return ms < 90 ? 'good' : ms < 180 ? 'ok' : 'bad';
}

async function refreshPings() {
  if (pingBusy || !state || !state.profiles.length) return;
  pingBusy = true;
  try {
    pings = await api.pingKeys();
    if (state) renderServers(state);
  } catch { /* следующая проба через минуту */ }
  finally { pingBusy = false; }
}

/** Раз в минуту, пока окно на экране: скрытое окно не должно дёргать серверы. */
function schedulePings() {
  clearInterval(pingTimer);
  pingTimer = setInterval(() => { if (!document.hidden) refreshPings(); }, 60000);
}

/**
 * Список серверов на главном экране (владелец 11.12: «поменять сервер в один
 * клик… человеку не нужно знать VLESS, TCP, reality»): флаг, город, пинг —
 * и всё. Сначала серверы подписки из кабинета, ниже свои ключи, если есть.
 */
function renderServers(s) {
  const box = $('srvList');
  if (!box) return;
  const { account, own } = splitProfiles(s);
  $('srvCount').textContent = s.profiles.length ? String(s.profiles.length) : '';
  if (!s.profiles.length) {
    box.innerHTML = `<div class="srvempty">${t('Серверов пока нет. Войдите в кабинет — серверы вашей подписки появятся здесь сами.')}` +
      `<button class="primary" data-tab="panelAccount">${t('Войти')}</button></div>`;
    return;
  }
  // Значок Roblox — у сервера, через который он ходит. Стоит на замене — у закреплённого значок бледный
  const exit = s.roblox && s.roblox.exit;
  const pin = s.settings.robloxPin;
  const via = s.settings.robloxGuard === false ? null : (exit && exit.profileId) || pin || (s.settings.robloxAsked ? s.activeId : null);
  const roblox = (p) => {
    if (p.id !== via && (p.id !== pin || !via)) return '';
    const hint = p.id === via ? t('Roblox ходит через этот сервер') : t('Сервер Roblox не отвечает, вернёмся на него позже');
    return `<img class="sroblox${p.id === via ? '' : ' away'}" src="assets/img/roblox.png" alt="Roblox" title="${hint}" />`;
  };
  const row = (p) => {
    const { flag, code, title } = splitFlag(p.name);
    const ms = pings[p.id];
    const active = p.id === s.activeId;
    return `<button class="srvrow${active ? ' active' : ''}${pendingKey === p.id ? ' pending' : ''}" data-key="${p.id}">` +
      (flag ? `<span class="sflag">${flag}</span>` : `<span class="sflag none">${esc((code[0] || title[0] || '?').toUpperCase())}</span>`) +
      `<span class="sname"><b>${esc(title)}</b></span>` + roblox(p) +
      `<span class="sping ${pingClass(ms)}">${ms != null ? ms + t(' мс') : '—'}</span>` +
      '<span class="scheck"><svg viewBox="0 0 12 12"><path d="M2.5 6.2 5 8.6 9.6 3.6"/></svg></span>' +
      '</button>';
  };
  box.innerHTML = account.map(row).join('') +
    (own.length ? (account.length ? `<div class="srvgrp">${t('// свои ключи')}</div>` : '') + own.map(row).join('') : '');
}

/** Выбор ключа — общий для списка на главном и панели ключей. */
async function chooseKey(id) {
  const request = ++keySelectionRequest;
  pendingKey = id;
  if (state) renderServers(state);
  const next = await api.selectKey(id);
  if (request !== keySelectionRequest) return;
  pendingKey = null;
  render(next);
  toast(next.selectionError || t('Сервер выбран'), next.selectionError ? 'err' : 'ok');
}

/* ------------------------------------------------------------------ */
/* Панели                                                              */
/* ------------------------------------------------------------------ */

const panelStack = [];

/** Вкладки внизу окна: главная, кабинет, настройки. Панели выезжают поверх них. */
const TABS = ['viewHome', 'panelAccount', 'panelMenu'];
let currentTab = 'viewHome';

function switchTab(id) {
  if (!TABS.includes(id)) return;
  closeAllPanels();
  currentTab = id;
  for (const tab of TABS) $(tab).classList.toggle('open', tab === id);
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === id));
  if (id === 'panelAccount') refreshAccount();
  if (id === 'viewHome') refreshPings();
}

function openPanel(id) {
  if (TABS.includes(id)) return switchTab(id);
  const el = $(id);
  if (!el) return;
  el.classList.add('open');
  panelStack.push(id);
  document.body.classList.add('panelopen');
  if (id === 'panelLogs') loadLogs();
  if (id === 'panelSupport') loadSupport();
}

/* ------------------------------------------------------------------ */
/* Поддержка                                                           */
/* ------------------------------------------------------------------ */

let supportBusy = false;

function supportHtml(data, error) {
  const msgs = (data && data.messages) || [];
  const list = msgs.length
    ? msgs.map((m) =>
        `<div class="supmsg ${m.sender === 'USER' ? 'mine' : 'theirs'}">` +
        `<span>${m.sender === 'USER' ? t('Вы') : t('Поддержка')} · ${esc(new Date(m.createdAt).toLocaleString())}</span>` +
        `<p>${esc(m.body || (m.hasImage ? t('[фото — откройте на сайте]') : ''))}</p></div>`).join('')
    : `<div class="emptyhint">${t('Сообщений пока нет. Напишите — ответим здесь и в Telegram.')}</div>`;
  return `
    <div class="suplist" id="supList">${list}</div>
    ${error ? `<p class="note" style="color:var(--danger)">${esc(error)}</p>` : ''}
    <textarea id="supText" rows="3" maxlength="2000" placeholder="${t('Сообщение')}"></textarea>
    <div class="btnrow">
      <button class="ghost" id="supReload">${t('Обновить')}</button>
      <button class="primary" id="supSend">${t('Отправить')}</button>
    </div>`;
}

async function loadSupport(text) {
  const box = $('supportBox');
  if (!box || supportBusy) return;
  if (!state || !state.site || !state.site.authorized) {
    box.innerHTML = `<div class="emptyhint">${t('Чтобы написать в поддержку, войдите в личный кабинет.')}</div>` +
      `<div class="btnrow"><button class="primary" data-open-account>${t('Войти')}</button></div>`;
    return;
  }
  supportBusy = true;
  if (!text) box.innerHTML = `<div class="emptyhint">${t('Загрузка…')}</div>`;
  const res = await api.siteSupport(text || '');
  supportBusy = false;
  box.innerHTML = supportHtml(res.ok ? res.data : null, res.ok ? null : res.error);
  const list = $('supList');
  if (list) list.scrollTop = list.scrollHeight;
  if (!res.ok && text) {
    const area = $('supText');
    if (area) area.value = text;
  }
}

function closePanel() {
  closePalette();
  const id = panelStack.pop();
  if (id) $(id).classList.remove('open');
  if (!panelStack.length) document.body.classList.remove('panelopen');
}

function closeAllPanels() {
  while (panelStack.length) closePanel();
}

async function loadLogs() {
  const lines = await api.logs();
  const box = $('logsBox');
  box.textContent = lines.join('\n');
  box.parentElement.scrollTop = box.parentElement.scrollHeight;
}

/* ------------------------------------------------------------------ */
/* Действия                                                            */
/* ------------------------------------------------------------------ */

let toggleBusy = false;

async function toggleVpn() {
  // A second click cancels the current attempt; it never queues another start.
  if (state && state.state === 'starting') {
    await api.disconnect();
    return;
  }
  if (toggleBusy || document.body.classList.contains('busy')) return;

  if (document.body.classList.contains('locked')) {
    toggleBusy = true;
    await api.releaseGuards();
    toggleBusy = false;
    toast(t('Блокировка снята'), 'ok');
    render(await api.getState());
    return;
  }
  toggleBusy = true;
  let res;
  try { res = await api.toggle(); }
  finally { toggleBusy = false; }
  if (res && res.error === 'busy') return;
  if (res && res.error === 'need-admin') {
    $('modalAdmin').classList.add('show');
    return;
  }
  if (res && res.ok === false && res.error) toast(res.error, 'err');
}

async function addFromInput() {
  const text = $('addInput').value.trim();
  if (!text) return toast(t('Вставьте ключ или ссылку'), 'err');
  $('btnAdd').disabled = true;
  $('btnAdd').textContent = t('Загрузка…');
  const res = await api.addKey(text);
  $('btnAdd').disabled = false;
  $('btnAdd').textContent = t('Добавить');
  if (!res.ok) return toast(res.error, 'err');
  $('addInput').value = '';
  toast(
    res.kind === 'sub'
      ? t('Подписка добавлена: ') + res.added + t(' серверов')
      : t('Добавлено ключей: ') + res.added,
    'ok'
  );
  render(await api.getState());
  closePanel();
  if (!panelStack.includes('panelKeys')) openPanel('panelKeys');
}

/* ------------------------------------------------------------------ */
/* Слушатели                                                           */
/* ------------------------------------------------------------------ */

function wire() {
  window.DomainRoutes.init({ api, render, translate: (value) => t(value), esc });
  $('btnPower').addEventListener('click', toggleVpn);
  $('btnMin').addEventListener('click', () => api.minimize());
  $('btnClose').addEventListener('click', () => api.close());

  $('btnShare').addEventListener('click', async () => {
    if (!state || !state.profile) return toast(t('Нет активного ключа'), 'err');
    await api.copyKey(state.profile.id);
    toast(t('Ссылка на ключ скопирована'), 'ok');
  });

  $('btnCopy').addEventListener('click', () => {
    if (!state || !state.profile) return;
    api.copy(keyIdOf(state.profile));
    toast(t('ID ключа скопирован'), 'ok');
  });

  // Глазик: ID ключа размывается, как пароль. Выбор помнится между запусками
  $('btnEye').addEventListener('click', () => setKeyHidden(!document.body.classList.contains('keyhidden')));

  $('scrim').addEventListener('click', closeAllPanels);

  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closePanel));
  // Кнопки с data-open / data-tab / data-link есть и в разметке, которую
  // рисует код (кабинет, пустой список) — поэтому один общий слушатель
  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-open]');
    if (open) return openPanel(open.dataset.open);
    const tab = e.target.closest('[data-tab]');
    if (tab) return switchTab(tab.dataset.tab);
    const link = e.target.closest('[data-link]');
    if (link) api.openExternal(link.dataset.link);
  });

  $('srvList').addEventListener('click', (e) => {
    const row = e.target.closest('[data-key]');
    if (row && row.dataset.key !== (state && state.activeId)) chooseKey(row.dataset.key);
  });

  $('btnAdd').addEventListener('click', addFromInput);
  $('btnPaste').addEventListener('click', async () => {
    $('addInput').value = await api.paste();
  });

  $('keysList').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      render(await api.removeKey(del.dataset.del));
      return;
    }

    const colorBtn = e.target.closest('[data-colorbtn]');
    if (colorBtn) {
      const id = colorBtn.dataset.colorbtn;
      const profile = state.profiles.find((x) => x.id === id);
      const pop = $('palettePop');
      if (!pop.hidden && pop.dataset.owner === id) closePalette();
      else {
        pop.dataset.owner = id;
        openPalette(colorBtn, id, (profile && profile.color) || DEFAULT_COLOR);
      }
      return;
    }

    const card = e.target.closest('.keycard');
    if (card) chooseKey(card.dataset.id);
  });

  $('btnRefreshAccount').addEventListener('click', refreshAccount);

  $('supportBox').addEventListener('click', async (e) => {
    if (e.target.closest('#supReload')) return loadSupport();
    if (e.target.closest('[data-open-account]')) return openPanel('panelAccount');
    if (e.target.closest('#supSend')) {
      const text = (($('supText') || {}).value || '').trim();
      if (!text) return;
      await loadSupport(text);
    }
  });

  $('accountBox').addEventListener('click', async (e) => {
    if (e.target.closest('#siteLoginBtn')) {
      const email = ($('siteEmail') || {}).value;
      const pass = ($('sitePass') || {}).value;
      const code = ($('siteCode') || {}).value;
      if (!email || !pass) return renderAccount(t('Заполните почту и пароль'));
      siteBusy = true;
      renderAccount();
      const res = await api.siteLogin(email, pass, code);
      siteBusy = false;
      if (!res.ok) {
        needCode = res.code === 'TOTP_REQUIRED' || res.code === 'TOTP_BAD_CODE';
        renderAccount(res.error);
        return;
      }
      needCode = false;
      render(await api.getState());
      await refreshAccount();
      toast(t('Вход выполнен'), 'ok');
      return;
    }

    if (e.target.closest('#siteLinkBtn')) {
      // Повторное нажатие, пока старый код ещё ждёт, начинает вход заново
      const res = await api.siteLinkStart();
      if (!res.ok) return renderAccount(res.error);
      linkCode = res.code;
      renderAccount();
      return;
    }

    if (e.target.closest('#siteLinkCancelBtn')) {
      await api.siteLinkCancel();
      return;
    }

    if (e.target.closest('#siteLogoutBtn')) {
      await api.siteLogout();
      siteData = null;
      render(await api.getState());
      renderAccount();
      return;
    }

    if (e.target.closest('#siteReloadBtn')) return refreshAccount();

    if (e.target.closest('#siteImportBtn')) {
      toast(t('Обновляю серверы…'));
      const res = await api.siteImport();
      if (!res.ok) return toast(res.error, 'err');
      toast(t('Серверы обновлены'), 'ok');
      render(await api.getState());
      await refreshAccount();
      refreshPings();
    }
  });

  $('blocksList').addEventListener('change', async (e) => {
    const el = e.target.closest('[data-mod]');
    if (!el) return;
    const wasRunning = state && state.state === 'running';
    render(await api.setSetting(el.dataset.mod, el.checked));
    if (wasRunning) toast(t('Применится после переподключения'));
  });

  $('applyBtn').addEventListener('click', async () => {
    toast(t('Переподключаю…'));
    const res = await api.reapply();
    if (res && res.ok === false && res.error) toast(res.error, 'err');
    else toast(t('Изменения применены'), 'ok');
    render(await api.getState());
  });

  $('palettePop').addEventListener('click', async (e) => {
    const sw = e.target.closest('[data-color]');
    if (!sw) return;
    closePalette();
    render(await api.setKeyColor(sw.dataset.for, sw.dataset.color));
  });

  document.addEventListener('mousedown', (e) => {
    if (!$('palettePop').hidden && !e.target.closest('#palettePop') && !e.target.closest('[data-colorbtn]')) {
      closePalette();
    }
  });

  $('btnRefreshSubs').addEventListener('click', async () => {
    toast(t('Обновляю подписки…'));
    const res = await api.updateSubs(null);
    if (!res.ok) return toast(res.error, 'err');
    toast(t('Обновлено серверов: ') + res.added, 'ok');
    render(await api.getState());
  });

  $('btnRepair').addEventListener('click', async () => {
    toast(t('Восстанавливаю сеть…'));
    const report = await api.repairNetwork(false);
    toast(report[report.length - 1] || t('Готово'), 'ok');
    render(await api.getState());
  });

  $('btnOpenLogs').addEventListener('click', () => api.openLogs());

  $('btnSelfTest').addEventListener('click', async () => {
    toast(t('Проверяю соединение…'));
    const res = await api.selfTest();
    if (!res.ok) return toast(res.error || t('Проверка не удалась'), 'err');
    const t = res.test;
    const foreign = (res.foreign || []).map((x) => x.name).join(', ');
    if (t.ok) {
      toast(t('Трафик проходит · ') + (t.delay != null ? t.delay + t(' мс') : t('без пинга')) +
        (foreign ? t(' · рядом: ') + foreign : ''), 'ok');
    } else {
      toast(t('Трафик НЕ проходит') + (foreign ? t(' · мешает ') + foreign : '') + t(' — смотрите журнал'), 'err');
    }
    loadLogs();
  });

  $('btnCopyLogs').addEventListener('click', async () => {
    const lines = await api.logs();
    api.copy(lines.join('\n'));
    toast(t('Журнал скопирован'), 'ok');
  });

  document.querySelectorAll('input[name="mode"]').forEach((r) =>
    r.addEventListener('change', async () => {
      if (r.checked) render(await api.setSetting('mode', r.value));
    })
  );

  document.querySelectorAll('[data-set]').forEach((el) => {
    const key = el.dataset.set;
    if (el.type === 'checkbox') {
      el.addEventListener('change', async () => render(await api.setSetting(key, el.checked)));
    } else {
      el.addEventListener('change', async () => {
        const val = el.type === 'number' ? Number(el.value) : el.value.trim();
        render(await api.setSetting(key, val));
      });
    }
  });

  // Выключение — через вопрос: случайное нажатие стоит человеку аккаунта
  $('robloxGuard').addEventListener('change', async () => {
    if ($('robloxGuard').checked) return render(await api.setSetting('robloxGuard', true));
    $('robloxGuard').checked = true;
    $('modalRoblox').classList.add('show');
  });
  $('robloxKeep').addEventListener('click', () => $('modalRoblox').classList.remove('show'));
  $('robloxOff').addEventListener('click', async () => {
    $('modalRoblox').classList.remove('show');
    render(await api.setSetting('robloxGuard', false));
  });
  $('robloxServer').addEventListener('change', async () => {
    const id = $('robloxServer').value || null;
    $('robloxServer').blur();
    render(await api.setSetting('robloxPin', id));
  });
  $('robloxCleanNow').addEventListener('click', async () => {
    const res = await api.cleanRoblox();
    render(res.state);
    const d = res.done;
    if (!d) toast(t('Закройте Roblox и Studio — уберу сразу после этого'), 'err');
    else toast(d.logs || d.caches || d.region ? t('Следы прежней страны убраны') : t('Чистить нечего'), 'ok');
  });
  $('robloxFixYes').addEventListener('click', () => answerRobloxFix(true));
  $('robloxFixNo').addEventListener('click', () => answerRobloxFix(false));
  $('modalRoblox').addEventListener('click', (e) => {
    if (e.target === $('modalRoblox')) $('modalRoblox').classList.remove('show');
  });

  $('admProxy').addEventListener('click', async () => {
    $('modalAdmin').classList.remove('show');
    await api.setSetting('mode', 'proxy');
    toggleVpn();
  });
  $('admRestart').addEventListener('click', async () => {
    $('admRestart').disabled = true;
    try {
      if (await api.relaunchAdmin()) $('modalAdmin').classList.remove('show');
      else toast(t('Перезапуск отменён'), 'err');
    } finally { $('admRestart').disabled = false; }
  });
  $('modalAdmin').addEventListener('click', (e) => {
    if (e.target === $('modalAdmin')) $('modalAdmin').classList.remove('show');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('palettePop').hidden) closePalette();
      else if ($('modalAdmin').classList.contains('show')) $('modalAdmin').classList.remove('show');
      else if ($('modalRoblox').classList.contains('show')) $('modalRoblox').classList.remove('show');
      else if (panelStack.length) closePanel();
    }
  });

  document.querySelectorAll('input[name="splitMode"]').forEach((r) => {
    r.addEventListener('change', async () => {
      if (!r.checked) return;
      await api.setSetting('splitMode', r.value);
      render(await api.getState());
    });
  });
  $('btnSplitAdd').addEventListener('click', async () => {
    const r = await api.splitPick();
    render(await api.getState());
    if (r.added) toast(t('Добавлено: ') + r.added, 'ok');
  });
  $('btnSplitName').addEventListener('click', splitAddTyped);
  $('splitName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') splitAddTyped();
  });
  $('splitList').addEventListener('click', async (e) => {
    const btn = e.target.closest('.appdel');
    if (!btn) return;
    render(await api.splitRemove(btn.dataset.app));
  });

  $('btnUpdGo').addEventListener('click', updateAction);
  $('updateBarBtn').addEventListener('click', () => {
    if ($('updateBarBtn').dataset.act === 'cancel') api.updateCancel();
    else runUpdate();
  });
  $('btnUpdCancel').addEventListener('click', () => api.updateCancel());
  $('thanksOk').addEventListener('click', () => {
    $('modalThanks').classList.remove('show');
    if (state) askRobloxFix(state);
  });

  api.on('update', (u) => renderUpdate(u));
  api.on('state', (s) => render(s));
  api.on('stats', (s) => {
    $('mDown').textContent = fmtSpeed(s.down);
    $('mUp').textContent = fmtSpeed(s.up);
    if (state && state.state === 'running') {
      $('subText').textContent =
        '// ' + (state.profile ? state.profile.name : '') + ' · ' + fmtBytes(s.downTotal + s.upTotal);
      $('cText').textContent = t('Подключено') + ' · ' + fmtUptime(s.uptime);
    }
  });
  // Одна неудачная проба — не повод стирать значение: раньше именно из-за
  // этого поле подолгу стояло прочерком, и живой туннель выглядел мёртвым.
  // Последнее значение остаётся, но приглушается, пока проба не пройдёт.
  api.on('ping', ({ delay }) => {
    const el = $('mPing');
    if (delay) {
      lastPing = delay;
      el.textContent = delay + t(' мс');
      el.classList.remove('stale');
      // тот же замер — и в списке серверов, чтобы цифры не расходились
      if (state && state.activeId) {
        pings[state.activeId] = delay;
        renderServers(state);
      }
    } else if (lastPing) {
      el.classList.add('stale');
    } else {
      el.textContent = '—';
    }
  });
  api.on('toast', ({ text, kind }) => toast(text, kind));
  api.on('site-link', async ({ status }) => {
    linkCode = null;
    if (status === 'APPROVED') {
      render(await api.getState());
      await refreshAccount();
      toast(t('Вход выполнен'), 'ok');
      return;
    }
    renderAccount(status === 'REJECTED' ? t('Вход отклонён на сайте') : status === 'EXPIRED' ? t('Код устарел — начните вход заново') : null);
  });
  api.on('selftest', (result) => {
    if (result && !result.ok) toast(t('Туннель поднят, но трафик не проходит'), 'err');
  });
  api.on('log', () => {
    if (panelStack.includes('panelLogs')) loadLogs();
  });
}

/* ------------------------------------------------------------------ */

function setKeyHidden(hidden) {
  document.body.classList.toggle('keyhidden', hidden);
  $('btnEye').setAttribute('aria-label', hidden ? t('Показать ID ключа') : t('Скрыть ID ключа'));
  $('btnEye').title = $('btnEye').getAttribute('aria-label');
  try { localStorage.setItem('eva-keyid-hidden', hidden ? '1' : ''); } catch { /* без памяти — до перезапуска */ }
}

(async function init() {
  collectI18n();
  wire();
  let hidden = false;
  try { hidden = localStorage.getItem('eva-keyid-hidden') === '1'; } catch { /* нет хранилища */ }
  setKeyHidden(hidden);
  render(await api.getState());
  firstPaint = false;
  window.Startup.ready();
  refreshPings();
  schedulePings();
})();
