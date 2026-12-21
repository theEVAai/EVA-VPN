'use strict';

/**
 * Сервер Roblox: закреплён за ним и меняется только при сбое.
 *
 * Зачем (владелец 21.12): регион аккаунта у Roblox меняется неделями и держится
 * на том, что человек каждый раз приходит из одной и той же страны. Поэтому
 * у Roblox свой сервер (настройка robloxPin), и смена страны для всего
 * остального его не касается.
 *
 * Обычная автосмена (failover.js) следит за активным сервером, а закреплённый
 * может быть другим — за ним следим здесь. Замолчал — переводим Roblox на другой
 * сервер подписки: сначала той же страны, потом самый быстрый. Каждый сначала
 * проходит проверку страны (core.pointRoblox) и только потом открывается. Не
 * подошёл никто — Roblox остаётся закрыт: потерять связь можно, показать
 * настоящий адрес нельзя.
 *
 * Ожил закреплённый — возвращаемся, но не посреди игры: перевод рвёт соединение.
 */

const { profileTag } = require('./domain-rules');
const { BLOCKED_COUNTRIES } = require('./roblox');

const EVERY_MS = 30 * 1000;
const EVERY_LIVE_MS = 10 * 1000;   // Roblox открыт — следим чаще
const CONFIRM_MS = 1000;           // молчание переспрашиваем сразу
const STRIKES = 2;
/** Сервер отвечает, а его страну узнать не удаётся: дольше этого не ждём. */
const HELD_LIMIT_MS = 25 * 1000;
const COOLDOWN_MS = 20 * 1000;     // не нашли замены или только что ушли — пауза от карусели
/** Вернуться на закреплённый можно после стольких ответов подряд. */
const HOME_ANSWERS = 3;

/** Страна из флага в имени («🇳🇱 Амстердам» → NL). Подсказка: решает проверка адреса. */
function flagCountry(name) {
  const m = /\uD83C([\uDDE6-\uDDFF])\uD83C([\uDDE6-\uDDFF])/.exec(String(name || ''));
  return m ? String.fromCharCode(m[1].charCodeAt(0) - 0xDDE6 + 65, m[2].charCodeAt(0) - 0xDDE6 + 65) : '';
}

class RobloxRoute {
  /**
   * @param {object} o
   * @param {object} o.core                ядро: roblox, robloxLive, probeOutbound, pointRoblox
   * @param {() => object[]} o.candidates  серверы подписки кабинета
   * @param {() => object[]} o.profiles    все ключи человека
   * @param {() => object|null} o.home     закреплённый сервер (null — удалён)
   * @param {() => boolean} o.enabled      настройка «автосмена» включена
   * @param {(text: string) => void} o.log
   * @param {(to: object, home: object|null) => void} o.notify
   */
  constructor(o) {
    Object.assign(this, o);
    this.now = o.now || Date.now;
    this.countries = new Map();   // что показала проверка: id сервера → страна
    this.timer = null;
    this.busy = false;
    this.reset();
  }

  reset() {
    this.strikes = 0;
    this.heldSince = null;
    this.homeAnswers = 0;
    this.restUntil = 0;
  }

  /** Вызывается при каждом запуске ядра. */
  start() {
    this.stop();
    this.reset();
    this.plan(CONFIRM_MS);
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = null;
  }

  plan(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(async () => {
      let next = EVERY_MS;
      try { next = await this.tick(); } catch (e) { this.log('[roblox] ' + e.message); }
      if (this.timer) this.plan(next);
    }, ms);
    if (this.timer.unref) this.timer.unref();
  }

  countryOf(p) {
    return this.countries.get(p.id) || flagCountry(p.name);
  }

  /** Один осмотр. Возвращает, через сколько смотреть снова. */
  async tick() {
    const { core } = this;
    // Не закреплён — Roblox ходит вместе с активным сервером, за ним следит failover.js
    if (core.state !== 'running' || !core.roblox || !core.roblox.pinned || this.busy) return EVERY_MS;
    const via = core.roblox.via;
    const home = this.home();
    const homeTag = home && profileTag(home.id);
    const every = core.robloxLive ? EVERY_LIVE_MS : EVERY_MS;

    // Ядро помнит ключи до перезапуска: удалённый человеком в нём ещё работает
    const here = this.profiles().find((p) => profileTag(p.id) === via);

    if (core.roblox.state === 'open') {
      this.heldSince = null;
      if (here) this.countries.set(here.id, core.roblox.country);
    } else if (this.heldSince == null) this.heldSince = this.now();

    const delay = here ? await core.probeOutbound(via, 4000) : null;
    if (!core.roblox || core.roblox.via !== via) return CONFIRM_MS;   // пока мерили, сервер сменили
    this.strikes = delay == null ? this.strikes + 1 : 0;

    const reason = !here ? 'сервер Roblox удалён из ключей'
      : core.roblox.state === 'blocked' ? 'у сервера российский адрес'
      : this.strikes >= STRIKES ? 'сервер не отвечает'
      : this.heldSince != null && this.now() - this.heldSince >= HELD_LIMIT_MS ? 'не удаётся узнать страну сервера'
      : null;
    if (reason) {
      if (this.enabled() && this.now() >= this.restUntil) await this.leave(via, reason);
      return core.robloxLive ? EVERY_LIVE_MS / 2 : EVERY_LIVE_MS;
    }
    if (delay == null) return CONFIRM_MS;

    // Стоим на замене: ждём, пока закреплённый оживёт, а игра закончится
    if (homeTag && homeTag !== via) {
      this.homeAnswers = await core.probeOutbound(homeTag, 4000) == null ? 0 : this.homeAnswers + 1;
      if (this.homeAnswers >= HOME_ANSWERS && !core.robloxLive && this.now() >= this.restUntil &&
          core.roblox && core.roblox.via === via) {
        this.reset();
        this.restUntil = this.now() + COOLDOWN_MS;
        const state = await core.pointRoblox(homeTag);
        this.log(`[roblox] закреплённый сервер снова отвечает: ${home.name} — ${state}`);
        return EVERY_LIVE_MS;
      }
    }
    return core.roblox && core.roblox.state === 'open' ? every : EVERY_LIVE_MS / 2;
  }

  async leave(via, reason) {
    const { core } = this;
    this.busy = true;
    try {
      const home = this.home();
      const want = home && this.countryOf(home);
      const pool = this.candidates().filter((p) => profileTag(p.id) !== via && !BLOCKED_COUNTRIES.has(this.countryOf(p)));
      this.log(`[roblox] ${reason} — ищу другой сервер, доступно: ${pool.length}`);
      const delays = await Promise.all(pool.map((p) => core.probeOutbound(profileTag(p.id), 4000)));
      const order = pool
        .map((p, i) => ({ p, d: delays[i], same: Boolean(want) && this.countryOf(p) === want }))
        .filter((x) => x.d != null)
        .sort((a, b) => b.same - a.same || a.d - b.d);
      if (core.roblox && core.roblox.via !== via) return;   // человек успел выбрать сам
      for (const { p } of order) {
        const state = await core.pointRoblox(profileTag(p.id), { dropOld: true });
        if (state === 'stale') return;
        if (state === 'open') {
          this.countries.set(p.id, core.roblox.country);
          this.log(`[roblox] переведён на ${p.name}, страна ${core.roblox.country}`);
          this.notify(p, home);
          return;
        }
      }
      // Никто не подошёл — чаще всего пропал сам интернет. Ждём там же, где были
      if (order.length && this.profiles().some((p) => profileTag(p.id) === via)) await core.pointRoblox(via, { dropOld: true });
      this.log('[roblox] подходящего сервера нет — Roblox закрыт, пока связь не вернётся');
    } finally {
      this.reset();
      this.restUntil = this.now() + COOLDOWN_MS;
      this.busy = false;
    }
  }
}

module.exports = { RobloxRoute, flagCountry, COOLDOWN_MS, HELD_LIMIT_MS, HOME_ANSWERS };
