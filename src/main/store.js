'use strict';
/** Хранилище настроек и профилей: обычный JSON в userData. */

const fs = require('fs');
const path = require('path');
const { normalizeRule, validateRules } = require('./domain-rules');

// Номер набора умолчаний. Растёт, когда умолчание надо сменить и у тех, кто уже ставил
// приложение: перевод делается один раз (load), дальше выбор человека сохраняется
const SETTINGS_REV = 2;

const DEFAULTS = {
  profiles: [],
  subs: [],
  activeId: null,
  settings: {
    mode: 'tun',                 // tun | proxy
    // Панда: приложение «поставил и забыл» — само стартует с Windows и само
    // подключается; защита от утечек и приоритет туннеля включены сразу
    autoConnect: true,
    autoStart: true,
    blockTrackers: true,
    // Российские сайты по умолчанию идут в туннель (владелец 14.12): входящий сервер каскада
    // сам отпускает их из России с российским адресом; включить можно в «Правилах», выбор сохраняется
    ruDirect: false,
    kodikDirect: true,
    deadlockDirect: true,
    cs2Direct: true,
    dotaDirect: true,
    torrentDirect: false,
    trustedDirect: true,
    killSwitch: true,
    // Roblox только через VPN (roblox.js): держится и при выключенном приложении,
    // поэтому отдельно от killSwitch — тот снимается при отключении
    robloxGuard: true,
    // Сервер, закреплённый за Roblox (id ключа): регион аккаунта держится на том, что
    // страна всегда одна (roblox-route.js). Пусто — Roblox идёт вместе со всем остальным
    robloxPin: null,
    // Убирать с компьютера следы прежней страны Roblox (roblox-clean.js)
    robloxClean: false,
    // Вопрос «нужен ли фикс Roblox» уже задан
    robloxAsked: false,
    // Сервер подписки перестал отвечать — уйти на другой сервер той же подписки (failover.js)
    autoFailover: true,
    vpnPriority: true,
    // IPv6 не режем: у части провайдеров без него ломаются сайты и игры,
    // а утечку через v6 закрывает kill switch
    blockIpv6: false,
    allowLan: false,
    bypassPrivate: true,
    splitMode: 'off',          // off | exclude | include
    splitApps: [],
    domainRules: [],
    tunStack: 'gvisor',          // gvisor | mixed | system
    mtu: 9000,
    connectTimeout: 30,
    mixedPort: 2080,
    clashPort: 19090,
    dnsRemote: 'https://1.1.1.1/dns-query',
    dnsDirect: '77.88.8.8',
    logLevel: 'info',
    language: 'auto',             // auto | ru | en
    coreMode: 'auto',             // auto | sing-box | xray — см. xray.js
    minimizeToTray: true,
    siteBase: '',            // пусто = https://panda.theeva.ai
    settingsRev: SETTINGS_REV
  }
};

/**
 * Тот же ли это ключ подписки: по ссылке, а если её сменили (новый ключ
 * шифрования, другой адрес) — по типу, имени, адресу и порту. Так же
 * replaceSubProfiles узнаёт ключ при обновлении подписки.
 */
function sameKey(a, b) {
  if (a.link && a.link === b.link) return true;
  return a.type === b.type && a.name === b.name && a.server === b.server && a.port === b.port;
}

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    // Первый запуск на этой машине: умолчания вроде автозапуска надо не
    // сверить с системой, а применить к ней (main.js)
    this.firstRun = !fs.existsSync(this.file);
    this.data = JSON.parse(JSON.stringify(DEFAULTS));
    this.load();
    if (this.migrated) this.save();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      const known = {};
      for (const key of Object.keys(DEFAULTS.settings)) {
        if (parsed.settings && key in parsed.settings) known[key] = parsed.settings[key];
      }
      // Набор 2 (14.12): «Российские сайты мимо VPN» выключается у всех один раз
      const rev = Number(known.settingsRev) || 1;
      if (rev < 2) known.ruDirect = false;
      this.migrated = rev < SETTINGS_REV;
      known.settingsRev = SETTINGS_REV;
      this.data = {
        profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
        subs: Array.isArray(parsed.subs) ? parsed.subs : [],
        activeId: parsed.activeId || null,
        settings: Object.assign({}, DEFAULTS.settings, known)
      };
    } catch {
      /* первый запуск — остаются значения по умолчанию */
    }
    return this.data;
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (e) {
      console.error('store.save', e);
    }
  }

  get settings() {
    return this.data.settings;
  }

  setSetting(key, value) {
    this.data.settings[key] = value;
    this.save();
    return this.data.settings;
  }

  get profiles() {
    return this.data.profiles;
  }

  activeProfile() {
    return this.data.profiles.find((p) => p.id === this.data.activeId) || this.data.profiles[0] || null;
  }

  setActive(id) {
    if (this.data.profiles.some((p) => p.id === id)) {
      this.data.activeId = id;
      this.save();
    }
    return this.activeProfile();
  }

  /** Добавляет профили, отбрасывая дубликаты по ссылке. Возвращает число добавленных. */
  addProfiles(list, source) {
    let added = 0;
    for (const p of list) {
      if (!p || !p.server) continue;
      if (this.data.profiles.some((x) => x.link === p.link)) continue;
      p.source = source || 'manual';
      this.data.profiles.push(p);
      added++;
    }
    if (added && !this.data.activeId) this.data.activeId = this.data.profiles[0].id;
    if (added) this.save();
    return added;
  }

  /** Цвет ключа: метка страны или сервера, видна в скважине сердца. */
  setProfileColor(id, hex) {
    const p = this.data.profiles.find((x) => x.id === id);
    if (!p) return false;
    p.color = hex;
    this.save();
    return true;
  }

  /** keepSub — подписку не убирать, даже если удалён последний её ключ (подписка кабинета: сайт завёл бы её снова). */
  removeProfile(id, keepSub = false) {
    const idx = this.data.profiles.findIndex((p) => p.id === id);
    if (idx < 0) return false;
    const [gone] = this.data.profiles.splice(idx, 1);
    // Ключ из подписки при следующем её обновлении пришёл бы снова (владелец
    // 14.12: «удалил половину — после перезапуска вернулись все»). Запоминаем
    // его в подписке как скрытый; удалён последний её ключ — человеку не
    // нужна вся подписка, убираем и её
    const sub = this.data.subs.find((s) => s.id === gone.source);
    if (sub) {
      if (keepSub || this.data.profiles.some((p) => p.source === sub.id)) {
        const mark = { link: gone.link, type: gone.type, name: gone.name, server: gone.server, port: gone.port };
        sub.hidden = (sub.hidden || []).filter((h) => !sameKey(h, mark)).concat(mark);
      } else {
        this.data.subs = this.data.subs.filter((s) => s.id !== sub.id);
      }
    }
    if (this.data.activeId === id) {
      this.data.activeId = this.data.profiles.length ? this.data.profiles[0].id : null;
    }
    this.save();
    return true;
  }

  saveDomainRule(input) {
    const current = this.settings.domainRules;
    const existing = input?.id ? current.find((rule) => rule.id === input.id) : null;
    if (input?.id && !existing) throw new Error('Правило уже удалено. Создайте его заново.');
    const rule = normalizeRule(input, existing?.id);
    if (rule.target.type === 'profile') {
      const profile = this.profiles.find((p) => p.id === rule.target.profileId);
      if (!profile) throw new Error('Выбранный ключ удалён. Выберите другой ключ.');
      rule.target.profileName = profile.name;
    }
    const next = existing ? current.map((r) => r.id === rule.id ? rule : r) : [...current, rule];
    this.settings.domainRules = validateRules(next);
    this.save();
    return rule;
  }

  toggleDomainRule(id, enabled) {
    const next = this.settings.domainRules.map((rule) => rule.id === id ? { ...rule, enabled: Boolean(enabled) } : rule);
    this.settings.domainRules = validateRules(next);
    this.save();
  }

  removeDomainRule(id) {
    this.settings.domainRules = this.settings.domainRules.filter((rule) => rule.id !== id);
    this.save();
  }

  /** Заменяет все профили подписки на новые. */
  replaceSubProfiles(subId, list) {
    const hidden = this.data.subs.find((s) => s.id === subId)?.hidden || [];
    if (hidden.length) list = list.filter((p) => !hidden.some((h) => sameKey(h, p)));
    const active = this.activeProfile();
    const remaining = this.profiles.filter((p) => p.source === subId);
    const others = this.profiles.filter((p) => p.source !== subId);
    const incoming = [];
    for (const p of list) {
      let index = remaining.findIndex((old) => old.link && old.link === p.link);
      if (index < 0) index = remaining.findIndex((old) => old.type === p.type && old.name === p.name && old.server === p.server && old.port === p.port);
      // Keep bindings across address/key rotation only when the name/type
      // identifies one server unambiguously in both subscription versions.
      if (index < 0) {
        const oldMatches = remaining.map((old, i) => ({ old, i })).filter(({ old }) => old.type === p.type && old.name === p.name);
        if (oldMatches.length === 1 && list.filter((item) => item.type === p.type && item.name === p.name).length === 1) index = oldMatches[0].i;
      }
      if (index >= 0) {
        const old = remaining.splice(index, 1)[0];
        p.id = old.id;
        if (old.color) p.color = old.color;
      }
      p.source = subId;
      incoming.push(p);
    }
    this.data.profiles = others.concat(incoming);
    const same = this.data.profiles.find((p) => p.id === active?.id);
    if (same) this.data.activeId = same.id;
    else if (!this.data.profiles.some((p) => p.id === this.data.activeId)) {
      this.data.activeId = this.data.profiles.length ? this.data.profiles[0].id : null;
    }
    this.save();
    return list.length;
  }

  /** Подписку добавили заново вручную — скрытые в ней ключи человек хочет обратно. */
  unhideSub(id) {
    const sub = this.data.subs.find((s) => s.id === id);
    if (sub && sub.hidden) { delete sub.hidden; this.save(); }
  }

  addSub(url, name) {
    const existing = this.data.subs.find((s) => s.url === url);
    if (existing) return existing;
    const sub = { id: 'sub_' + Date.now().toString(36), url, name: name || url, lastUpdate: 0, userinfo: null };
    this.data.subs.push(sub);
    this.save();
    return sub;
  }

  removeSub(id) {
    this.data.subs = this.data.subs.filter((s) => s.id !== id);
    this.data.profiles = this.data.profiles.filter((p) => p.source !== id);
    if (!this.data.profiles.some((p) => p.id === this.data.activeId)) {
      this.data.activeId = this.data.profiles.length ? this.data.profiles[0].id : null;
    }
    this.save();
  }
}

module.exports = { Store, DEFAULTS };
