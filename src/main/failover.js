'use strict';

/**
 * Автосмена сервера при сбое (владелец 13.12: «если пинг резко подскакивает —
 * автоматически сменить на другой сервер… только у кого сразу несколько
 * серверов в одной подписке»).
 *
 * Зачем. Провайдер (у владельца — МГТС) время от времени «замораживает»
 * соединение с сервером: TCP идёт, а ответа нет, приложение висит
 * «подключено». По разборам 2026 года блок держится на паре «адрес человека +
 * сервер», а частые переподключения к тому же серверу его только продлевают.
 * Лечится уходом на другой сервер — переключение у нас бесшовное (селектор
 * в ядре), открытые соединения на живом сервере не рвутся.
 *
 * Как решаем. Ядро раз в 30 с (при открытом Roblox — раз в 10) меряет задержку
 * через активный ключ (core 'ping'), а не получив ответа, переспрашивает через
 * секунду. Сбой — два замера подряд без ответа или со скачком: втрое
 * выше обычного и не меньше чем на 400 мс. Тогда меряем остальные серверы
 * подписки кабинета и уходим на самый быстрый. Брошенный сервер 10 минут не
 * предлагаем, сами не переключаемся чаще раза в 2 минуты (с совсем замолчавшего —
 * раза в 20 секунд) — чтобы не устроить
 * ту самую карусель переподключений.
 *
 * Только серверы подписки кабинета: свои ключи человека мы не знаем и не
 * трогаем. Меньше двух серверов — переключаться некуда, модуль молчит.
 */

const { profileTag } = require('./domain-rules');

const STRIKES = 2;
const SPIKE_FACTOR = 3;
const SPIKE_MIN_MS = 400;
const COOLDOWN_MS = 2 * 60 * 1000;
/** Сервер молчит совсем — ждать две минуты незачем: пауза только от карусели. */
const DEAD_COOLDOWN_MS = 20 * 1000;
const PENALTY_MS = 10 * 60 * 1000;
const HISTORY = 5;

class Failover {
  /**
   * @param {object} o
   * @param {object} o.core           ядро (probeOutbound, state)
   * @param {() => object[]} o.candidates  серверы подписки кабинета
   * @param {() => object|null} o.active  активный ключ
   * @param {() => boolean} o.enabled  настройка «автосмена» включена
   * @param {(p: object, o: {previousDead: boolean}) => Promise<boolean>} o.switchTo  бесшовная смена
   * @param {(text: string) => void} o.log
   * @param {(from: object, to: object) => void} o.notify
   */
  constructor(o) {
    Object.assign(this, o);
    this.now = o.now || Date.now;
    this.reset();
    this.penalty = new Map();
    this.lastSwitch = -Infinity;
    this.busy = false;
  }

  /** Новый сервер или новое подключение — прошлые замеры к нему не относятся. */
  reset() {
    this.history = [];
    this.strikes = 0;
    this.watching = null;
  }

  baseline() {
    if (!this.history.length) return null;
    const s = [...this.history].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  }

  /** Очередной замер задержки активного ключа, мс (null — не ответил). */
  async onPing(delay) {
    const active = this.active();
    if (!active || this.core.state !== 'running') return;
    if (this.watching !== active.id) { this.reset(); this.watching = active.id; }

    const base = this.baseline();
    const spike = delay != null && base != null && delay > base * SPIKE_FACTOR && delay - base >= SPIKE_MIN_MS;
    if (delay != null && !spike) {
      this.history = [...this.history, delay].slice(-HISTORY);
      this.strikes = 0;
      return;
    }
    this.strikes += 1;
    if (this.strikes < STRIKES) return;
    this.strikes = 0;
    await this.failOver(active, delay == null ? 'не отвечает' : `задержка ${delay} мс при обычной ${base}`, delay == null);
  }

  async failOver(active, reason, dead = false) {
    if (this.busy || !this.enabled()) return;
    const now = this.now();
    if (now - this.lastSwitch < (dead ? DEAD_COOLDOWN_MS : COOLDOWN_MS)) return;
    for (const [id, until] of this.penalty) if (until <= now) this.penalty.delete(id);
    const pool = this.candidates().filter((p) => p.id !== active.id && !this.penalty.has(p.id));
    if (!pool.length) return;
    this.busy = true;
    try {
      this.log(`[автосмена] ${active.name}: ${reason} — проверяю другие серверы подписки`);
      const delays = await Promise.all(pool.map((p) => this.core.probeOutbound(profileTag(p.id), 4000)));
      const best = pool
        .map((p, i) => ({ p, d: delays[i] }))
        .filter((x) => x.d != null)
        .sort((a, b) => a.d - b.d)[0];
      if (!best) {
        // Молчат все — дело не в сервере (интернет пропал); прыгать некуда и незачем
        this.log('[автосмена] другие серверы тоже не отвечают — остаюсь');
        return;
      }
      if (this.active()?.id !== active.id) return; // человек успел выбрать сам
      if (await this.switchTo(best.p, { previousDead: dead })) {
        this.penalty.set(active.id, now + PENALTY_MS);
        this.lastSwitch = this.now();
        this.reset();
        this.log(`[автосмена] ${active.name} → ${best.p.name}`);
        this.notify(active, best.p);
      }
    } finally {
      this.busy = false;
    }
  }
}

module.exports = { Failover, STRIKES, COOLDOWN_MS, DEAD_COOLDOWN_MS, PENALTY_MS };
