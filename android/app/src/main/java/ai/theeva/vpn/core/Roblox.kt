package ai.theeva.vpn.core

import android.content.Context

/**
 * Roblox только через VPN (владелец 20.12).
 *
 * Roblox, один раз увидев российский адрес, отбирает у аккаунта чат, и вернуть
 * его нельзя. Поэтому правило здесь строже обычного: лучше Roblox не откроется
 * совсем, чем выйдет в сеть мимо туннеля хоть на секунду.
 *
 * Здесь — что считать Roblox и как понять, откуда нас видят сайты. Сам
 * туннель и заглушку на время его отсутствия держит bg/EvaVpnService.
 */
object Roblox {

    /** Приложение Roblox и его отдельная вьетнамская сборка. */
    val PACKAGES = listOf("com.roblox.client", "com.roblox.client.vnggames")

    /** Адреса и сети — те же, что на компьютере (src/main/roblox.js, roblox-net.json). */
    val DOMAINS = listOf(
        "roblox.com", "rbxcdn.com", "rbx.com", "robloxlabs.com", "rbxinfra.com", "robloxdev.com", "rbxtrk.com"
    )
    val CIDRS = listOf(
        "103.140.28.0/23", "128.116.0.0/17", "141.193.3.0/24", "205.201.62.0/24",
        "2620:2b:e000::/48", "2620:135:6000::/40"
    )

    /** Страны, адрес которых Roblox видеть не должен, даже если это адрес сервера. */
    val BLOCKED_COUNTRIES = setOf("RU")

    /** Ответ Cloudflare о том, откуда пришёл запрос: строка «loc=DE». */
    const val TRACE_URL = "https://www.cloudflare.com/cdn-cgi/trace"

    /** Вторая база: код страны одной строкой. */
    const val COUNTRY_URL = "https://ipinfo.io/country"
    private val LOC = Regex("^loc=([A-Z]{2})\\s*$", RegexOption.MULTILINE)

    fun countryOf(trace: String): String? = LOC.find(trace)?.groupValues?.get(1)

    /** Какие из приложений Roblox стоят на телефоне. */
    fun installed(ctx: Context): List<String> = PACKAGES.filter {
        try {
            ctx.packageManager.getPackageInfo(it, 0)
            true
        } catch (e: Exception) {
            false
        }
    }

    /**
     * Список приложений для туннеля с учётом защиты: сколько бы Roblox ни
     * исключали из VPN, он остаётся внутри.
     */
    fun splitInclude(apps: List<String>, installed: List<String>): List<String> = (apps + installed).distinct()
    fun splitExclude(apps: List<String>): List<String> = apps - PACKAGES.toSet()
}
