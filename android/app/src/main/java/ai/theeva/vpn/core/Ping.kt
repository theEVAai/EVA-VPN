package ai.theeva.vpn.core

import android.os.Handler
import android.os.Looper
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.Executors

/**
 * «Пинг до сервера» — время одного круга до нашего сервера, как на компьютере
 * (владелец 11.12: «люди не понимают, что это пинг по серверу… выставь где-то
 * около 60»). Меряем установку TCP-соединения с самим сервером: ровно один
 * круг, без рукопожатия и запроса сверху.
 *
 * Приложение выведено из собственного туннеля (EvaVpnService), поэтому замер
 * честный и при включённом VPN. Исключение — чужой VPN на телефоне или режим
 * «только выбранные приложения», где мы сами внутри туннеля: тогда соединение
 * принимается на месте за 1–2 мс. До сервера в другом городе так не бывает —
 * такой ответ отбрасываем, прочерк честнее.
 */
object Ping {

    private const val TIMEOUT_MS = 2500
    private const val IMPLAUSIBLE_MS = 3

    private val pool = Executors.newFixedThreadPool(4)
    private val main = Handler(Looper.getMainLooper())

    /** Время соединения, мс; null — не ответил. DNS в замер не входит. */
    fun tcp(host: String, port: Int): Int? = try {
        val address = InetAddress.getByName(host)
        Socket().use { socket ->
            val started = System.nanoTime()
            socket.connect(InetSocketAddress(address, port), TIMEOUT_MS)
            val ms = ((System.nanoTime() - started) / 1_000_000).toInt().coerceAtLeast(1)
            if (ms < IMPLAUSIBLE_MS && !address.isLoopbackAddress) null else ms
        }
    } catch (e: Exception) {
        null
    }

    /** Пинг каждого ключа, ответ — по одному, в главном потоке, по мере готовности. */
    fun all(profiles: List<Profile>, onEach: (id: String, ms: Int?) -> Unit) {
        for (p in profiles) {
            if (p.server.isEmpty() || p.port <= 0) continue
            pool.execute {
                val ms = tcp(p.server, p.port)
                main.post { onEach(p.id, ms) }
            }
        }
    }
}
