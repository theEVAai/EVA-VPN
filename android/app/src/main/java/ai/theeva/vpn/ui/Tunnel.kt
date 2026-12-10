package ai.theeva.vpn.ui

import ai.theeva.vpn.bg.EvaVpnService
import ai.theeva.vpn.core.Store
import android.content.Context
import android.content.Intent
import android.provider.Settings
import androidx.core.content.ContextCompat

/**
 * Команды службе туннеля из экранов.
 *
 * Собраны в одном месте, потому что выбирать ключ теперь можно в двух:
 * на главном экране и в разделе «Ключи». Раньше второй требовал сначала
 * отключиться, а первого не было вовсе; два разных поведения одной кнопки
 * человек принял бы за поломку.
 */
object Tunnel {

    fun running(): Boolean =
        EvaVpnService.status == EvaVpnService.Status.Started ||
            EvaVpnService.status == EvaVpnService.Status.Starting

    fun start(ctx: Context) {
        ContextCompat.startForegroundService(
            ctx,
            Intent(ctx, EvaVpnService::class.java).setAction(EvaVpnService.ACTION_START)
        )
    }

    fun stop(ctx: Context) {
        ctx.startService(Intent(ctx, EvaVpnService::class.java).setAction(EvaVpnService.ACTION_STOP))
    }

    fun restart(ctx: Context) {
        ctx.startService(Intent(ctx, EvaVpnService::class.java).setAction(EvaVpnService.ACTION_RESTART))
    }

    /**
     * Сделать ключ активным. Если туннель поднят — сразу переключиться на
     * него: человек выбирает сервер, чтобы через него и пойти, а не чтобы
     * потом ещё выключить и включить. Возвращает true, если пошёл перезапуск.
     */
    fun select(ctx: Context, store: Store, id: String): Boolean {
        val changed = store.activeProfile()?.id != id
        store.setActiveId(id)
        if (!changed || !running()) return false
        restart(ctx)
        return true
    }

    /**
     * После обновления подписки. Если ключа, на котором стоит туннель, больше
     * нет или у него сменился адрес (сервер переехал), переподключаемся на
     * актуальный сразу: старый адрес после переезда ведёт в никуда, а
     * человек увидел бы «подключено» без единого открывающегося сайта.
     */
    fun followActive(ctx: Context, store: Store) {
        val current = EvaVpnService.runningProfile ?: return
        val active = store.activeProfile() ?: return
        if (running() && (current.id != active.id || current.link != active.link)) restart(ctx)
    }

    /**
     * Системный экран VPN: там включается «Постоянная VPN» и «Блокировать
     * соединения без VPN». Приложение само их включить не может — это
     * решение человека, и Android даёт его принять только в настройках.
     */
    fun openSystemVpnSettings(ctx: Context): Boolean = try {
        ctx.startActivity(Intent(Settings.ACTION_VPN_SETTINGS))
        true
    } catch (e: Exception) {
        false
    }
}
