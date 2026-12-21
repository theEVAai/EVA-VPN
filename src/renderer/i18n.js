/**
 * Перевод интерфейса.
 *
 * Ключ словаря — сама русская строка, как она написана в коде. Так не нужно
 * выдумывать имена вроде `settings.killswitch.hint` и невозможно потерять
 * строку: если перевода нет, показывается русский оригинал — читаемо, пусть
 * и не на том языке. Обратное (пустое место вместо текста) было бы хуже.
 *
 * Файл лежит в папке окна, потому что окно подключает его тегом <script>,
 * а главный процесс забирает через require. Одна копия словаря на обоих.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.I18N = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LANGS = [
    { code: 'ru', label: 'Русский' },
    { code: 'en', label: 'English' }
  ];

  const EN = {
    /* Site routing */
    'Программы': 'Apps',
    'Наборы': 'Presets',
    'Правила трафика': 'Traffic rules',
    'Новое правило': 'New rule',
    'Название, необязательно': 'Name, optional',
    'Куда направлять': 'Route through',
    'Выбранные ключи': 'Selected keys',
    'Ключ удалён': 'Key removed',
    'Ключ удалён — выберите другой': 'Key removed — choose another',
    'Неизвестный маршрут': 'Unknown route',
    'Включено': 'Enabled',
    'Выключено': 'Disabled',
    'Выберите другой ключ. Пока правило включено, эти домены заблокированы.': 'Choose another key. These domains remain blocked while this rule is enabled.',
    'Изменить': 'Edit',
    'Удалить правило': 'Delete rule',
    'Будут сохранены: ': 'Domains to save: ',
    'Правило сохранено.': 'Rule saved.',
    'Правило удалено.': 'Rule deleted.',
    'Нажмите «Применить», чтобы переподключить VPN с новыми правилами.': 'Click Apply to reconnect the VPN with the new rules.',
    'Применится при следующем подключении.': 'Applies on the next connection.',
    'Не удалось сохранить правило. Повторите попытку.': 'Could not save the rule. Try again.',
    'Укажите домен или HTTP(S)-ссылку.': 'Enter a domain or an HTTP(S) URL.',
    'Не удалось прочитать адрес сайта.': 'Could not read the website address.',
    'Ссылка не должна содержать логин или пароль.': 'The URL must not contain a username or password.',
    'Укажите домен, например example.com.': 'Enter a domain, for example example.com.',
    'Нужен полный домен, например example.com. IP-адреса и маски внутри домена не поддерживаются.': 'Enter a full domain such as example.com. IP addresses and wildcards inside domains are not supported.',
    'В одном правиле может быть не больше 1000 доменов.': 'Each rule can contain up to 1000 domains.',
    'Добавьте хотя бы один домен.': 'Add at least one domain.',
    'Не удалось прочитать правило.': 'Could not read the rule.',
    'Выберите действие для доменов.': 'Choose an action for the domains.',
    'Выберите ключ для этого правила.': 'Choose a key for this rule.',
    'Список доменных правил повреждён или содержит больше 300 правил.': 'The domain rule list is invalid or contains more than 300 rules.',
    'В списке доменных правил повторяется идентификатор.': 'The domain rule list contains duplicate identifiers.',
    'Правило уже удалено. Создайте его заново.': 'This rule was deleted. Create it again.',
    'Выбранный ключ удалён. Выберите другой ключ.': 'The selected key was removed. Choose another key.',
    /* ---------------- главный экран ---------------- */
    'ЗАЩИЩЕНО': 'PROTECTED',
    '// ключ не добавлен': '// no key added',
    'ключ не добавлен': 'no key added',
    '// приём': '// down',
    '// отдача': '// up',
    '// защита держит трафик — нажмите сердце внизу, чтобы снять':
      '// protection is holding traffic — press the heart below to release',
    'туннель': 'tunnel',
    'прокси': 'proxy',
    '// защита выкл': '// protection off',

    /* ---------------- меню ---------------- */
    'Ключи и подписки': 'Keys and subscriptions',
    'Блокировки и обходы': 'Blocking and bypass',
    'Раздельное туннелирование': 'Split tunnelling',
    'Настройки': 'Settings',
    'Восстановить сеть': 'Repair network',
    'если интернет пропал': 'if the internet is gone',
    'Журнал подключения': 'Connection log',
    'Обновление': 'Update',
    'О программе': 'About',
    'нет': 'none',
    'выключено': 'off',
    ' шт.': '',

    /* ---------------- ключи ---------------- */
    'Вставьте ключ': 'Paste a key',
    'Вставьте ключ или ссылку': 'Paste a key or a link',
    'Нет активного ключа': 'No active key',
    'Ссылка на ключ скопирована': 'Key link copied',
    'ID ключа скопирован': 'Key ID copied',
    'из ': 'of ',

    /* ---------------- цвета ключа ---------------- */
    'Лазурь': 'Azure',
    'Циан': 'Cyan',
    'Мята': 'Mint',
    'Изумруд': 'Emerald',
    'Лайм': 'Lime',
    'Янтарь': 'Amber',
    'Оранж': 'Orange',
    'Алый': 'Scarlet',
    'Вино': 'Wine',
    'Розовый': 'Pink',
    'Фиолет': 'Violet',
    'Индиго': 'Indigo',
    'Сталь': 'Steel',
    'Крем': 'Cream',

    /* ---------------- кабинет ---------------- */
    'Почта': 'Email',
    'Пароль': 'Password',
    'Сервер': 'Server',
    'Цвет ключа': 'Key colour',
    'Удалить': 'Delete',
    'Подписка добавлена: ': 'Subscription added: ',
    ' серверов': ' servers',
    'Добавлено ключей: ': 'Keys added: ',
    'Обновлено серверов: ': 'Servers updated: ',
    ' дн. · до ': ' days · until ',
    'Заполните почту и пароль': 'Fill in the email and password',
    'Вход выполнен': 'Signed in',
    'Авто': 'Auto',
    'Поддержка': 'Support',
    'чат с нами': 'chat with us',
    'Вы': 'You',
    '[фото — откройте на сайте]': '[photo — open it on the website]',
    'Сообщений пока нет. Напишите — ответим здесь и в Telegram.': 'No messages yet. Write to us — we reply here and in Telegram.',
    'Сообщение': 'Message',
    'Чтобы написать в поддержку, войдите в личный кабинет.': 'Sign in to your account to write to support.',
    'Автозапуск включён при первом запуске': 'Autostart enabled on first launch',
    'Этот ключ (XHTTP или VLESS Encryption) работает только с ядром Xray — выберите «Авто» или «Xray» в «Дополнительно»': 'This key (XHTTP or VLESS Encryption) works only with the Xray core — choose “Auto” or “Xray” in Settings',
    'Ядро Xray не принимает ключ: ': 'The Xray core rejects the key: ',
    '» пропущен: ядро Xray его не принимает (': '” skipped: the Xray core rejects it (',
    'Ядро Xray не принимает конфигурацию: ': 'The Xray core rejects the configuration: ',
    '[xray] не запустился: ': '[xray] failed to start: ',
    '[xray] ядро завершилось (код ': '[xray] core exited (code ',
    '), перезапуск ': '), restart ',
    'Ядро Xray падает раз за разом — ключи XHTTP сейчас не работают. Подробности в журнале.': 'The Xray core keeps crashing — XHTTP keys do not work right now. See the log for details.',
    ' ключ(ей) через Xray)': ' key(s) via Xray)',
    'Ядро Xray не запустилось — подробности в журнале': 'The Xray core did not start — see the log for details',
    'запуск Xray': 'Xray start',
    '// вход через сайт': '// sign in via the website',
    'В браузере открылась страница входа. Войдите на сайте как обычно и подтвердите устройство — код там должен совпасть с этим:':
      'A sign-in page has opened in your browser. Sign in on the website as usual and confirm this device — the code there must match this one:',
    'Входите через Telegram? Нажмите «Войти через сайт»: подтвердите вход в браузере, и приложение войдёт само.':
      'Signing in with Telegram? Press “Sign in via website”: confirm in your browser and the app signs in by itself.',
    'Вход отклонён на сайте': 'Sign-in was declined on the website',
    'Код устарел — начните вход заново': 'The code expired — start signing in again',

    /* ---------------- блокировки ---------------- */
    '// что режем': '// what we block',
    '// что пускаем мимо vpn': '// what goes outside the vpn',
    ' включено': ' on',

    /* ---------------- раздельное туннелирование ---------------- */
    'Выключено': 'Off',
    'Имя файла': 'File name',
    'мимо VPN: ': 'outside VPN: ',
    '<div class="appempty">список пуст — режим не действует</div>':
      '<div class="appempty">the list is empty — the mode has no effect</div>',
    '" aria-label="Убрать">': '" aria-label="Remove">',
    'Добавлено: ': 'Added: ',
    'Уже в списке': 'Already in the list',

    /* ---------------- настройки ---------------- */
    'Туннель': 'Tunnel',
    'Системный прокси': 'System proxy',
    'Сворачивать в трей': 'Minimise to tray',
    'DNS через VPN': 'DNS over VPN',
    'Локальный DNS': 'Local DNS',
    'Ожидание подключения, с': 'Connection timeout, s',
    'Порт прокси': 'Proxy port',
    'Доступ из локальной сети': 'Allow access from the local network',
    // название языка не переводится: так его узнают в любом интерфейсе
    'Русский': 'Русский',
    'Как в системе': 'Same as system',

    /* ---------------- журнал ---------------- */
    'Журнал скопирован': 'Log copied',
    'Обновить подписки': 'Refresh subscriptions',
    'Проверить соединение': 'Test connection',
    'Открыть папку журналов': 'Open the log folder',
    'Обновляю подписки…': 'Refreshing subscriptions…',
    'Восстанавливаю сеть…': 'Repairing the network…',
    'Готово': 'Done',
    'Проверяю соединение…': 'Testing the connection…',
    'Проверка не удалась': 'The test failed',
    'Трафик проходит · ': 'Traffic is flowing · ',
    ' мс': ' ms',
    'без пинга': 'no ping',
    ' · рядом: ': ' · nearby: ',
    'Трафик НЕ проходит': 'Traffic is NOT flowing',
    ' · мешает ': ' · blocked by ',
    ' — смотрите журнал': ' — see the log',
    'Туннель поднят, но трафик не проходит': 'The tunnel is up, but no traffic passes',
    'Блокировка снята': 'The block has been lifted',
    'Применится после переподключения': 'Will apply after reconnecting',
    'Переподключаю…': 'Reconnecting…',
    'Изменения применены': 'Changes applied',

    /* ---------------- о программе ---------------- */
    'Клиент VLESS / Reality на ядре sing-box. Открытый код, без телеметрии и без вмешательства в чужие подключения.':
      'A VLESS / Reality client on the sing-box core. Open source, no telemetry, and no interference with other people’s connections.',
    'Исходный код': 'Source code',

    /* ---------------- обновление ---------------- */
    '// новая версия': '// new version',
    'Проверяю…': 'Checking…',
    '// проверяю обновления…': '// checking for updates…',
    '// вышла версия ': '// new version out: ',
    '// подождите чуть-чуть · ': '// hold on a moment · ',
    '// подождите, приложение перезапустится': '// hold on, the app will restart',
    '// не получилось обновиться': '// the update did not go through',
    'версия ': 'version ',
    ' готова к установке': ' is ready to install',
    'Не получилось: ': 'It did not work: ',
    'без описания': 'no description',
    'Смотрю, нет ли новой версии…': 'Looking for a newer version…',
    'Запускаю установщик. Приложение сейчас закроется и откроется заново.':
      'Starting the installer. The app will now close and open again.',
    'Файл загружен и проверен по контрольной сумме. Можно ставить.':
      'The file is downloaded and its checksum verified. Ready to install.',
    'Скачать нужно ': 'Needs to download ',
    ' МБ. ': ' MB. ',
    'Установка идёт поверх текущей версии.': 'It installs over the current version.',
    'Проверить не вышло: ': 'The check failed: ',
    'У вас последняя версия.': 'You have the latest version.',
    ' из ': ' of ',
    'Установлена последняя версия': 'The latest version is installed',
    'Версия ': 'Version ',
    ' на месте. Ключи, вход в кабинет и настройки остались как были.':
      ' is in place. Your keys, account sign-in and settings are untouched.',
    'Приложение скачивает установщик из релизов на GitHub и сверяет его контрольную сумму sha256 с той, что отдаёт API. Если суммы разойдутся, файл удаляется и ничего не ставится. Установка идёт поверх текущей версии: ключи, вход в кабинет и настройки остаются на месте, а туннель поднимется сам, если был поднят до обновления.':
      'The app downloads the installer from GitHub releases and compares its sha256 checksum with the one the API reports. If they differ, the file is deleted and nothing is installed. It installs over the current version: keys, account sign-in and settings stay in place, and the tunnel comes back up by itself if it was up before the update.',
    '// обновление установлено': '// update installed',

    /* ---------------- права и панель применения ---------------- */
    '// требуются права': '// rights required',
    '// изменения ждут переподключения': '// changes are waiting for a reconnect',

    /* ---------------- подписи кнопок окна ---------------- */
    'Свернуть': 'Minimise',
    'Закрыть': 'Close',
    'Поделиться ключом': 'Share the key',
    'Включить VPN': 'Turn the VPN on',
    'Скопировать': 'Copy',
    'Назад': 'Back',

    /* ---------------- названия модулей (rules.js) ---------------- */
    'Трекеры и метрики': 'Trackers and analytics',
    'Яндекс.Метрика, Google Analytics, Meta Pixel и ещё 30 счётчиков':
      'Yandex.Metrica, Google Analytics, Meta Pixel and thirty more counters',
    'Российские сайты мимо VPN': 'Russian sites bypass the VPN',
    '.ru, .su, .рф, банки, госуслуги, маркетплейсы — быстрее и без блокировок за иностранный адрес':
      '.ru, .su, .рф, banks, government services, marketplaces — faster and without being blocked for a foreign address',
    'Починить Kodik': 'Fix Kodik',
    'Плеер аниме и фильмов не отдаёт видео через прокси — пускаем напрямую':
      'The anime and film player refuses to serve video over a proxy — we let it go direct',
    'Deadlock напрямую': 'Deadlock direct',
    'Через VPN игра со временем начинает дёргаться и пинг растёт до перезахода — пускаем её мимо':
      'Over a VPN the game starts to stutter after a while and ping climbs until you rejoin — it goes direct instead',
    'CS2 напрямую': 'CS2 direct',
    'Матчи Counter-Strike 2 идут мимо VPN — без лишней задержки и рывков':
      'Counter-Strike 2 matches bypass the VPN — no extra delay or stutter',
    'Dota 2 напрямую': 'Dota 2 direct',
    'Матчи Dota 2 идут мимо VPN — без лишней задержки и рывков':
      'Dota 2 matches bypass the VPN — no extra delay or stutter',
    'Торренты мимо VPN': 'Torrents bypass the VPN',
    'Раздача и закачка идут напрямую через провайдера. Разгружает туннель, но ваш настоящий адрес виден каждому участнику раздачи':
      'Seeding and downloading go straight through your provider. It unloads the tunnel, but every peer in the swarm sees your real address',
    'App Store мимо VPN': 'App Store bypasses the VPN',
    'Apple обрывает загрузки через прокси: магазин виснет на «Ожидание», обновления не докачиваются':
      'Apple breaks downloads over a proxy: the store hangs on “Waiting”, updates never finish',
    'обязательно включить': 'keep this on',

    /* ---------------- ошибки кабинета (site.js) ---------------- */
    'Сессия истекла, войдите заново': 'The session has expired, please sign in again',
    'Нужен код из приложения': 'A code from your authenticator app is required',
    'Код не подошёл': 'That code did not work',
    'На аккаунте нет активного тарифа': 'The account has no active plan',
    'Тариф BASIC не включает ПК — нужен PRO или выше': 'The BASIC plan does not cover PCs — PRO or above is needed',
    'Подтвердите почту в кабинете': 'Confirm your email in the account area',
    'Закончился баланс — пополните в кабинете': 'Your balance has run out — top it up in the account area',
    'Выбор страны не входит в ваш тариф': 'Choosing a country is not part of your plan',
    'Свободных серверов сейчас нет': 'There are no free servers right now',
    'В этом направлении нет серверов': 'There are no servers in that direction',
    'Слишком часто — подождите минуту': 'Too often — wait a minute',
    'Сайт не ответил вовремя (502) — панель могла не успеть выдать ключ':
      'The site did not answer in time (502) — the panel may not have finished issuing the key',
    'Сайт не ответил вовремя (504)': 'The site did not answer in time (504)',
    'Сервер не принял запрос': 'The server rejected the request',
    'Сайт недоступен: ': 'The site is unreachable: ',
    'нет ответа': 'no answer',
    'Сайт не выдал сессию': 'The site did not issue a session',

    /* ---------------- разбор ключей ---------------- */
    'vless: не хватает UUID или адреса': 'vless: the UUID or the address is missing',
    'vmess: не удалось разобрать ссылку': 'vmess: could not parse the link',
    'ss: не удалось разобрать ссылку': 'ss: could not parse the link',
    'Неподдерживаемый тип ключа: ': 'Unsupported key type: ',

    /* ---------------- трей и события приложения (main.js) ---------------- */
    'версия ': 'version ',
    ' · сборка от ': ' · built ',
    'упакована': 'packaged',
    'режим разработки': 'development mode',
    'подключён': 'connected',
    'отключён': 'disconnected',
    'Ключ не добавлен': 'No key added',
    'Отключить': 'Disconnect',
    'Подключить': 'Connect',
    'Показать окно': 'Show the window',
    'Снять блокировку сети': 'Lift the network block',
    'Сеть восстановлена': 'The network has been repaired',
    'Выход': 'Quit',
    'операция: ': 'operation: ',
    'Сначала добавьте ключ доступа': 'Add an access key first',
    'Нет ключа': 'No key',
    'Подключение: ': 'Connecting: ',
    '), режим ': '), mode ',
    'Не удалось подключиться: ': 'Could not connect: ',
    'Рядом работает чужой туннель: ': 'Another tunnel is running alongside: ',
    ' (маршрутов по умолчанию: ': ' (default routes: ',
    'Рядом работает ': 'Running alongside: ',
    ' — подавлен на время сессии': ' — suppressed for this session',
    ' — включите приоритет или выключите соседа': ' — turn on priority or switch the other one off',
    'Killswitch блокировал системный трафик — снимаю его':
      'The killswitch was blocking system traffic — lifting it',
    'Killswitch блокировал трафик — снят, соединение работает':
      'The killswitch was blocking traffic — lifted, the connection works',
    'Трафик не проходит даже без killswitch — смотрите журнал':
      'Traffic does not pass even without the killswitch — see the log',
    'Туннель поднят, но трафик не проходит — смотрите журнал':
      'The tunnel is up, but no traffic passes — see the log',
    'Отключение по команде пользователя': 'Disconnected on the user’s command',
    'Переподключение остановлено: ': 'Reconnecting stopped: ',
    ' обрывов за 10 минут. Смотрите журнал выше.': ' drops in 10 minutes. See the log above.',
    'Туннель падает раз за разом — переподключение остановлено':
      'The tunnel keeps dying — reconnecting has been stopped',
    'Обрыв ': 'Drop ',
    ', повтор через ': ', retry in ',
    ' с': ' s',
    'Переподключение (': 'Reconnecting (',
    'автоповтор': 'auto-retry',
    'подключение': 'connect',
    'отключение': 'disconnect',
    'В подписке нет ключей': 'The subscription has no keys',
    'Пусто': 'Empty',
    'Подписка не загрузилась: ': 'The subscription did not load: ',
    'Не похоже на ключ или ссылку подписки': 'This does not look like a key or a subscription link',
    'Нет подписок': 'No subscriptions',
    'Брандмауэр Windows выключен — killswitch не удержит трафик':
      'The Windows firewall is off — the killswitch will not hold traffic',
    'Выберите программы': 'Choose applications',
    'Программы': 'Applications',
    'Не выполнен вход': 'Not signed in',
    'Сайт не отдал ключ': 'The site did not return a key',
    'снятие блокировки': 'lifting the block',
    'Блокировка сети снята вручную': 'The network block was lifted manually',
    'Туннель не запущен': 'The tunnel is not running',
    'Ошибка ядра: ': 'Core error: ',
    'Восстановление после сбоя: ': 'Recovery after a crash: ',
    'Не найдено ядро sing-box:\n': 'The sing-box core was not found:\n',
    'Обновление установлено: ': 'Update installed: ',
    'Автозапуск восстановлен после обновления': 'Autostart restored after the update',

    /* ---------------- ядро (core.js) ---------------- */
    'Запуск уже идёт — повторный запрос отброшен': 'A start is already in progress — the repeat request was dropped',
    'Подключение уже выполняется': 'A connection is already being made',
    'системный прокси': 'system proxy',
    'Не удалось запустить ядро: ': 'Could not start the core: ',
    'Ядро завершилось (код ': 'The core exited (code ',
    'Ядро не ответило вовремя': 'The core did not answer in time',
    'Системный прокси включён: 127.0.0.1:': 'System proxy enabled: 127.0.0.1:',
    'Приоритет туннеля: метрика 1': 'Tunnel priority: metric 1',
    ' · подавлены: ': ' · suppressed: ',
    ' (метрика 9000': ' (metric 9000',
    ', снято маршрутов ': ', routes removed: ',
    ', DNS очищен': ', DNS cleared',
    'Killswitch включён: исходящий трафик мимо туннеля заблокирован':
      'Killswitch on: outbound traffic outside the tunnel is blocked',
    'Брандмауэр Windows выключен (': 'The Windows firewall is off (',
    ') — killswitch не удержит трафик. Включите брандмауэр.':
      ') — the killswitch will not hold traffic. Turn the firewall on.',
    'Killswitch снят': 'Killswitch lifted',
    'нет потока': 'no stream',
    'трафик системы идёт через туннель': 'system traffic goes through the tunnel',
    'ядро работает, но трафик системы наружу не выпускается (killswitch или маршруты)':
      'the core works, but system traffic is not let out (killswitch or routes)',
    'ядро не отдаёт трафик': 'the core passes no traffic',
    'Самопроверка: ': 'Self-test: ',
    ' · системой ': ' · by the system ',
    ' за ': ' in ',
    ' · через ядро ': ' · through the core ',
    ' · задержка ': ' · latency ',
    'Сетевой адаптер занят прошлым запуском': 'The network adapter is held by the previous run',
    'Ядро уже запущено: файл кэша занят другим экземпляром':
      'The core is already running: the cache file is held by another instance',
    'Нет прав администратора для режима туннеля': 'No administrator rights for tunnel mode',
    'Порт занят другим приложением': 'The port is taken by another application',
    'Ключ не поддерживается ядром': 'The core does not support this key',
    'Сервер отклонил подключение (проверьте ключ)': 'The server refused the connection (check the key)',

    /* ---------------- обновление (updater.js) ---------------- */
    'GitHub ответил ': 'GitHub answered ',
    'GitHub не дал контрольную сумму, ставить такое нельзя':
      'GitHub gave no checksum; installing that is not acceptable',
    'Доступно обновление ': 'Update available ',
    'Обновление ': 'Update ',
    'Обновление не загрузилось: ': 'The update did not download: ',
    'отменено': 'cancelled',

    /* ---------------- смена сервера и время подключения ---------------- */
    'Сервер переключён без перезапуска: ': 'Server switched without a restart: ',
    'Ядро не приняло смену сервера: ': 'The core did not accept the server switch: ',
    'Переключение без перезапуска не удалось (': 'Switching without a restart failed (',
    ') — перезапускаю ядро': ') — restarting the core',
    'смена сервера': 'server switch',
    'ключа нет в работающем ядре': 'the key is not in the running core',
    'Новый сервер не пропускает трафик — смотрите журнал': 'The new server passes no traffic — see the log',
    'Самопроверка не завершилась: ': 'The self-test did not finish: ',
    'Подключение за ': 'Connected in ',
    ' с: ': ' s: ',
    'остановка прошлого ядра': 'stopping the previous core',
    'поиск хвостов': 'looking for leftovers',
    'ожидание адаптера': 'waiting for the adapter',
    'запуск ядра': 'core start',
    'маршруты и защита': 'routes and protection',
    'Ключ «': 'Key «',
    '» пропущен: ядро его не принимает (': '» skipped: the core does not accept it (',
    '» пропущен: ядро его не принимает': '» skipped: the core does not accept it',
    'Ядро не принимает конфигурацию': 'The core does not accept the configuration',
    'Прошлое ядро ещё работает — повторите подключение': 'The previous core is still running — connect again',
    'Прошлый сервер не отвечает — его соединения переведены на новый: ':
      'The previous server does not answer — its connections moved to the new one: ',
    'Удалённый ключ: его соединения переведены на ': 'Deleted key: its connections moved to ',

    /* ---------------- единицы ---------------- */
    ' Б/с': ' B/s',
    ' КБ/с': ' KB/s',
    ' МБ/с': ' MB/s',
    ' Б': ' B',
    ' КБ': ' KB',
    ' МБ': ' MB',
    ' ГБ': ' GB',

    /* Окно 0.9: вкладки, серверы на главном, кабинет */
    '// туннель': '// tunnel',
    'Не защищено': 'Not protected',
    '// до сервера': '// to server',
    '// серверы': '// servers',
    'Все ключи': 'All keys',
    '// ID ключа': '// key ID',
    'Подключиться': 'Connect',
    'Кабинет': 'Account',
    '// подключение': '// connection',
    'Режим и защита': 'Mode and protection',
    'Что идёт мимо VPN': 'What skips the VPN',
    '// ключи': '// keys',
    'Добавить свой ключ': 'Add your own key',
    'или подписку': 'or subscription',
    '// приложение': '// app',
    'Главная': 'Home',
    'Свой ключ': 'Your own key',
    'Серверы вашей подписки приходят сами после входа в кабинет. Сюда — только если у вас есть особый ключ или подписка: вставьте ссылку, можно несколько строк.': 'Your subscription servers arrive on their own once you sign in. Use this only for a special key or subscription: paste the link, several lines are fine.',
    'Из буфера': 'Paste',
    'Добавить': 'Add',
    '// как подключаться': '// how to connect',
    'Весь компьютер': 'Whole computer',
    'Через VPN идёт всё: браузер, игры, программы. Нужны права администратора.': 'Everything goes through the VPN: browser, games, apps. Needs administrator rights.',
    'Только браузер и программы с прокси': 'Only the browser and proxy-aware apps',
    'Без прав администратора, но игры и часть программ пойдут напрямую.': 'No administrator rights needed, but games and some apps will go direct.',
    '// защита': '// protection',
    'Не пускать мимо VPN': 'Never bypass the VPN',
    'Если связь с сервером оборвётся, интернет встанет, а не пойдёт напрямую': 'If the server connection drops, the internet stops instead of going direct',
    'Главнее других VPN': 'Take priority over other VPNs',
    'Перебивать чужие VPN-программы на этом компьютере': 'Override other VPN apps on this computer',
    'Выключить IPv6': 'Turn off IPv6',
    'Только если сайты видят ваш настоящий адрес': 'Only if websites see your real address',
    '// запуск': '// startup',
    'Запускать вместе с Windows': 'Start with Windows',
    'Сразу подключаться': 'Connect right away',
    'Язык': 'Language',
    'Для опытных': 'Advanced',
    'Ядро': 'Core',
    'Авто — sing-box, а ключи XHTTP и REALITY новых серверов — через Xray. Меняется после переподключения.': 'Auto uses sing-box, and XHTTP or new-server REALITY keys go through Xray. Takes effect after reconnecting.',
    'Журнал': 'Log',
    'Флаги стран — Twemoji (CC BY 4.0), шрифт Twemoji Country Flags.': 'Country flags: Twemoji (CC BY 4.0), Twemoji Country Flags font.',
    'Сайты': 'Websites',
    'Готовое': 'Presets',
    'Выберите сайты, которым VPN не нужен (банки, госуслуги) или которые надо закрыть совсем. Всё остальное идёт через VPN.': 'Pick websites that don\'t need the VPN (banks, government services) or that should be blocked. Everything else goes through the VPN.',
    'Добавить сайт': 'Add website',
    'Можно вставить ссылку целиком. Поддомены входят сами.': 'You can paste a full link. Subdomains are included.',
    'Через VPN': 'Through VPN',
    'Мимо VPN': 'Skip VPN',
    'Закрыто': 'Blocked',
    'Закрытые': 'Blocked',
    'Отмена': 'Cancel',
    'Мои сайты': 'My websites',
    'Все': 'All',
    'Видео и приложениям бывают нужны ещё адреса их серверов — добавьте их в то же правило.': 'Video and apps sometimes need their server addresses too — add them to the same rule.',
    'Игры и программы, которым VPN не нужен, — или наоборот, только они через VPN.': 'Games and apps that don\'t need the VPN — or the other way round, only they go through it.',
    'Все программы через VPN': 'All apps through the VPN',
    'Список ниже не действует.': 'The list below is not used.',
    'Программы из списка — мимо VPN': 'Listed apps skip the VPN',
    'Остальное идёт через VPN.': 'Everything else goes through the VPN.',
    'Через VPN — только список': 'Only the list goes through the VPN',
    'Остальное идёт напрямую.': 'Everything else goes direct.',
    'Выбрать файл': 'Choose file',
    'Правила сайтов важнее правил программ.': 'Website rules win over app rules.',
    'Готовые наборы: что закрыть и что пустить мимо VPN.': 'Ready-made sets: what to block and what to let skip the VPN.',
    'Отменить': 'Cancel',
    'Проверить': 'Check',
    'Обновить': 'Update',
    'Подождите…': 'Please wait…',
    'Попробовать снова': 'Try again',
    'Спасибо, что установили новую версию!': 'Thanks for installing the new version!',
    'Поехали': 'Let\'s go',
    'Нужен администратор': 'Administrator needed',
    'Режим «весь компьютер» создаёт системный сетевой адаптер — Windows разрешает это только с правами администратора.': 'Whole-computer mode creates a system network adapter, and Windows only allows that with administrator rights.',
    'Обойтись прокси': 'Use proxy instead',
    'Перезапустить': 'Restart',
    'Применить': 'Apply',
    'Не удалось открыть интерфейс': 'The interface failed to open',
    'Перезапустите окно. Если ошибка повторяется, скачайте установщик новой версии из релизов EVA VPN.': 'Reload the window. If the error repeats, download the latest installer from the EVA VPN releases.',
    'ПЕРЕЗАГРУЗИТЬ ОКНО': 'RELOAD WINDOW',
    'ЗАКРЫТЬ ПРИЛОЖЕНИЕ': 'QUIT APP',
    'Сколько идёт ответ от сервера и обратно. В играх пинг до игрового сервера будет больше: к нему добавляется путь от нашего сервера до игры.': 'Round trip to our server. In games the ping to the game server is higher: it adds the way from our server to the game.',
    'Скрыть ID ключа': 'Hide key ID',
    'Показать ID ключа': 'Show key ID',
    'Разделы': 'Sections',
    'Скопировать ссылку на выбранный ключ': 'Copy the link to the selected key',
    'Например, банк': 'For example, bank',
    'Найти сайт': 'Find a website',
    'Подключение': 'Connecting',
    'Отключение': 'Disconnecting',
    'Защищено': 'Protected',
    'Сеть заблокирована': 'Network blocked',
    'Подключаюсь…': 'Connecting…',
    'Отключаюсь…': 'Disconnecting…',
    'Подключено': 'Connected',
    'Снять блокировку': 'Release the block',
    'Выключить VPN': 'Turn VPN off',
    'без утечек': 'no leaks',
    'приоритет': 'priority',
    'весь компьютер': 'whole computer',
    'сайтов: ': 'websites: ',
    'программ мимо VPN: ': 'apps skipping VPN: ',
    'программ через VPN: ': 'apps through VPN: ',
    'Повторная загрузка: ': 'Retrying download: ',
    'Скачиваю обновление. Загрузку можно отменить.': 'Downloading the update. You can cancel it.',
    '// обновление скачано': '// update downloaded',
    'Не получилось обновиться': 'The update failed',
    'Войдите тем же логином и паролем, что на сайте, — серверы вашей подписки появятся на главном сами.': 'Sign in with the same login and password as on the website — your subscription servers will appear on the home screen.',
    'Код 2FA': '2FA code',
    'Войти': 'Sign in',
    'Войти через сайт': 'Sign in via website',
    'Регистрация': 'Sign up',
    'без ограничения по сроку': 'no expiry',
    'хватит на ': 'enough for ',
    'Трафик: ': 'Traffic: ',
    ' ГБ · без ограничения': ' GB · unlimited',
    'Лояльность активна: дни идут вдвое медленнее': 'Loyalty is on: days run twice as slow',
    'Лояльность: друзей ': 'Loyalty: friends ',
    'Лояльность заработана — скидка действует на тарифе PRO': 'Loyalty earned — the discount applies on the PRO plan',
    'Roblox только через VPN': 'Roblox through the VPN only',
    'Без VPN Roblox не откроется совсем — ни игра, ни сайт, даже когда приложение закрыто. Российский адрес в Roblox не попадёт, и аккаунт не потеряет чат': 'Without the VPN Roblox won\'t open at all, neither the game nor the website, even when this app is closed. Roblox never sees a Russian address, so the account keeps its chat',
    '// брандмауэр Windows выключен — защита не держит, включите его': '// Windows Firewall is off, so the protection doesn\'t hold: turn it on',
    '// Windows не приняла правила — подробности в журнале': '// Windows rejected the rules, see the log',
    '// защита не стоит: нужны права администратора': '// not protected: administrator rights are needed',
    '// VPN выключен — Roblox закрыт': '// the VPN is off, Roblox is closed',
    '// в режиме прокси открывается только сайт Roblox, игра закрыта': '// in proxy mode only the Roblox website opens, the game is closed',
    '// заработает после переподключения': '// takes effect after reconnecting',
    '// у сервера российский адрес — Roblox закрыт, выберите другой сервер': '// this server has a Russian address: Roblox is closed, pick another server',
    '// открыт через VPN, страна для Roblox: ': '// open through the VPN, country Roblox sees: ',
    '// проверяю адрес сервера…': '// checking the server\'s address…',
    '// защита аккаунта': '// account protection',
    'Выключить защиту Roblox?': 'Turn off Roblox protection?',
    'Roblox сможет выйти в интернет без VPN. Если он увидит российский адрес, аккаунт может потерять чат — вернуть его мы не сможем.': 'Roblox will be able to go online without the VPN. If it sees a Russian address, the account may lose its chat, and we can\'t bring it back.',
    'Выключить': 'Turn off',
    'Оставить': 'Keep it on',
    'Без VPN Roblox не откроется — это защита вашего аккаунта': 'Roblox won\'t open without the VPN: this protects your account',
    'Roblox закрыт: у этого сервера российский адрес. Выберите другой сервер': 'Roblox is closed: this server has a Russian address. Pick another server',
    'Брандмауэр Windows выключен — Roblox без VPN не удержать. Включите брандмауэр': 'Windows Firewall is off, so Roblox can\'t be held without the VPN. Turn the firewall on',
    'Защита Roblox выключена пользователем': 'Roblox protection turned off by the user',
    'Roblox закрыт: адрес сервера относится к стране ': 'Roblox is closed: the server\'s address belongs to ',
    'Roblox открыт через VPN, страна выхода: ': 'Roblox is open through the VPN, exit country: ',
    'Сервер для Roblox': 'Server for Roblox',
    'Roblox всегда ходит через этот сервер, какой бы вы ни выбрали для остального. Замолчит — перейдёт на другой из подписки и потом вернётся.': 'Roblox always uses this server, whichever one you pick for everything else. If it goes silent, Roblox moves to another one from your subscription and comes back later.',
    'Убирать следы прежней страны': 'Remove traces of the previous country',
    'Когда Roblox закрыт, удаляет его журналы, кэш и запомненную страну, если они не от наших серверов. Вход в аккаунт, настройки игр и Studio не трогает': 'While Roblox is closed, deletes its logs, cache and remembered country unless they come from our servers. Your login, game settings and Studio stay untouched',
    'Очистить сейчас': 'Clean now',
    'жду, пока вы закроете Roblox и Studio': 'waiting for you to close Roblox and Studio',
    'пока ничего не удалялось': 'nothing removed yet',
    'журналов ': 'logs: ',
    ', кэшей ': ', caches: ',
    ', страна ': ', country: ',
    'Тот же, что для всего': 'Same as everything else',
    'Сервер удалён — выберите другой': 'Server removed, pick another',
    'Нужен фикс Roblox и голосового чата?': 'Need the Roblox and voice chat fix?',
    'Roblox будет ходить только через один сервер и никогда — с вашего настоящего адреса. Упадёт VPN — перейдёт на другой сервер или закроется. Следы прежней страны на компьютере уберутся сами.': 'Roblox will use one server only and never your real address. If the VPN drops, it moves to another server or closes. Traces of the previous country on this computer are removed automatically.',
    'Регион аккаунта Roblox меняет сам и не сразу. Без фикса Roblox сможет выйти в сеть и без VPN. Изменить решение можно всегда: Настройки → Режим и защита.': 'Roblox changes the account region itself, and not right away. Without the fix Roblox can go online without the VPN. You can always change this in Settings → Mode and protection.',
    'Не нужен': 'No thanks',
    'Включить': 'Turn on',
    'Готово. Roblox открывается только через VPN': 'Done. Roblox opens through the VPN only',
    'Roblox ходит через этот сервер': 'Roblox uses this server',
    'Сервер Roblox не отвечает, вернёмся на него позже': 'The Roblox server is not responding, we\'ll return to it later',
    'Закройте Roblox и Studio — уберу сразу после этого': 'Close Roblox and Studio, cleaning starts right after',
    'Следы прежней страны убраны': 'Traces of the previous country removed',
    'Чистить нечего': 'Nothing to clean',
    'Сервер Roblox не отвечает — перевёл Roblox на ': 'The Roblox server is not responding, moved Roblox to ',
    'Автосмена сервера': 'Auto server switch',
    'Сервер перестал отвечать — сразу перейти на другой из вашей подписки': 'If a server stops responding, move to another one from your subscription right away',
    'Сервер ': 'Server ',
    ' перестал отвечать — переключил на ': ' stopped responding — switched to ',
    'аккаунт': 'account',
    'Тариф ': 'Plan ',
    'Тариф не выбран': 'No plan selected',
    'Пополнить и сменить тариф': 'Top up and change plan',
    'на сайте': 'on the website',
    'Обновить серверы': 'Refresh servers',
    'если на сайте что-то поменялось': 'if something changed on the website',
    'Выйти': 'Sign out',
    'Загрузка…': 'Loading…',
    'Нет данных': 'No data',
    'Серверов пока нет. Войдите в кабинет — серверы подписки придут сами. Или добавьте свой ключ.': 'No servers yet. Sign in and your subscription servers will arrive on their own. Or add your own key.',
    'из подписки ': 'from subscription ',
    'свой ключ': 'your own key',
    '// ваша подписка': '// your subscription',
    '// свои ключи': '// your own keys',
    'Серверов пока нет. Войдите в кабинет — серверы вашей подписки появятся здесь сами.': 'No servers yet. Sign in and your subscription servers will appear here.',
    'Сервер выбран': 'Server selected',
    'Отправить': 'Send',
    'Обновляю серверы…': 'Refreshing servers…',
    'Серверы обновлены': 'Servers refreshed',
    'Перезапуск отменён': 'Restart cancelled',
    'Через конкретный сервер': 'Through a specific server',
    'Сохраняю…': 'Saving…',
    'Сохранить': 'Save',
    'Изменить сайт': 'Edit website',
    'Новый сайт': 'New website',
    'Сайт откроется без VPN и увидит ваш обычный адрес.': 'The website opens without the VPN and sees your usual address.',
    'Сайт не откроется совсем.': 'The website won\'t open at all.',
    'Через сервер, выбранный на главном экране.': 'Through the server picked on the home screen.',
    'Всегда через этот сервер, какой бы ни был выбран на главном.': 'Always through this server, whatever is picked on the home screen.',
    'Ничего не нашлось.': 'Nothing found.',
    'Пока пусто: все сайты идут через VPN.': 'Empty for now: all websites go through the VPN.',
  };

  const DICTS = { ru: null, en: EN };

  /**
   * Текущий язык для главного процесса.
   *
   * Модуль в Node загружается один раз, поэтому main, core и updater
   * пользуются общим состоянием: достаточно один раз вызвать setLang.
   * У окна свой экземпляр, ему язык ставит applyLang.
   */
  let active = 'ru';

  function setLang(lang) {
    active = DICTS[lang] ? lang : 'ru';
    return active;
  }

  /** Перевод по текущему языку. Незнакомая строка возвращается как есть. */
  function t(s) {
    const dict = DICTS[active];
    const key = String(s);
    if (!dict) return key;
    return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
  }

  /** Возвращает функцию перевода для языка. Для русского — тождество. */
  function translator(lang) {
    const dict = DICTS[lang];
    if (!dict) return (s) => s;
    return (s) => {
      const key = String(s);
      return Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
    };
  }

  /** Язык по коду локали системы: русский только для явно русской локали. */
  function fromLocale(locale) {
    return /^ru\b/i.test(String(locale || '')) ? 'ru' : 'en';
  }

  /** Приводит настройку к рабочему коду языка. */
  function resolve(setting, locale) {
    if (setting === 'ru' || setting === 'en') return setting;
    return fromLocale(locale);
  }

  return { LANGS, DICTS, translator, fromLocale, resolve, setLang, t };
});
