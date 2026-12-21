package ai.theeva.vpn.bg

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * После перезагрузки телефона и после обновления приложения заглушка для
 * Roblox пропадает вместе со службой — ставим её снова.
 */
class GuardReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_BOOT_COMPLETED && intent?.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        try {
            EvaVpnService.guard(context)
        } catch (e: Exception) {
            Log.w("EvaVpn", "заглушка Roblox после запуска телефона не встала", e)
        }
    }
}
