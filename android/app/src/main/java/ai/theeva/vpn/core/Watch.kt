package ai.theeva.vpn.core

import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.net.URL

/**
 * Сторож туннеля: жив ли сервер, в какой он стране и на какой уйти, если
 * замолчал. Здесь только вопросы наружу и выбор; переключает служба.
 */
object Watch {

    /** Замолчавший сервер не пробуем столько: иначе два мёртвых гоняли бы нас по кругу. */
    const val DEAD_COOLDOWN_MS = 5 * 60_000L

    private val ALIVE = listOf("https://www.gstatic.com/generate_204", "https://cp.cloudflare.com/generate_204")

    /** Локальный вход ядра: запрос через него уходит на сервер, минуя все правила. */
    private val probe get() = Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", ConfigBuilder.PROBE_PORT))

    private fun <T> ask(url: String, timeoutMs: Int, read: (HttpURLConnection) -> T): T? {
        var connection: HttpURLConnection? = null
        return try {
            connection = URL(url).openConnection(probe) as HttpURLConnection
            connection.connectTimeout = timeoutMs
            connection.readTimeout = timeoutMs
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.setRequestProperty("User-Agent", "EVA VPN")
            read(connection)
        } catch (e: Exception) {
            null
        } finally {
            connection?.disconnect()
        }
    }

    fun alive(timeoutMs: Int = 6000): Boolean = ALIVE.any { ask(it, timeoutMs) { c -> c.responseCode } == 204 }

    /**
     * Страны, в которых нас видят сайты, по двум независимым базам; пусто —
     * ответа нет. Базы расходятся, а какой верит Roblox, неизвестно, поэтому
     * хватает одной, назвавшей Россию.
     */
    fun countries(timeoutMs: Int = 8000): Set<String> = listOfNotNull(
        text(Roblox.TRACE_URL, timeoutMs)?.let(Roblox::countryOf),
        text(Roblox.COUNTRY_URL, timeoutMs)?.trim()?.takeIf { it.matches(Regex("[A-Z]{2}")) }
    ).toSet()

    private fun text(url: String, timeoutMs: Int): String? = ask(url, timeoutMs) { c ->
        if (c.responseCode == 200) c.inputStream.bufferedReader().use { it.readText() } else null
    }

    /**
     * Кого пробовать вместо замолчавшего: по порядку подписки со следующего за
     * ним, без недавно умерших. Hysteria2 — в конце: она на UDP, и заранее
     * узнать, отвечает ли сервер, по ней нельзя.
     */
    fun candidates(all: List<Profile>, currentId: String, deadUntil: Map<String, Long>, now: Long): List<Profile> {
        val at = all.indexOfFirst { it.id == currentId }
        val ordered = if (at < 0) all else all.drop(at + 1) + all.take(at)
        return ordered
            .filter { it.server.isNotEmpty() && it.port > 0 && (deadUntil[it.id] ?: 0) <= now }
            .sortedBy { it.type == "hysteria2" }
    }

    /** Есть ли у телефона интернет вообще, мимо туннеля: публичные DNS Яндекса и Cloudflare. */
    fun online(protect: (Socket) -> Boolean): Boolean =
        listOf("77.88.8.8", "1.1.1.1").any { connects(it, 53, protect, 2500) }

    /**
     * Отвечает ли сервер по TCP. protect выводит сокет из туннеля: в режиме
     * «только выбранные приложения» мы сами внутри него.
     */
    fun reachable(p: Profile, protect: (Socket) -> Boolean): Boolean = connects(p.server, p.port, protect, 2500)

    private fun connects(host: String, port: Int, protect: (Socket) -> Boolean, timeoutMs: Int): Boolean = try {
        Socket().use { s ->
            protect(s) && run {
                s.connect(InetSocketAddress(InetAddress.getByName(host), port), timeoutMs)
                true
            }
        }
    } catch (e: Exception) {
        false
    }
}
