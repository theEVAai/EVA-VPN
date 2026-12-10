package ai.theeva.vpn.core

import ai.theeva.vpn.R
import android.content.Context
import android.os.SystemClock
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URL
import java.util.concurrent.Executors

/**
 * Проверка связи по просьбе человека. Неудачная проверка никогда не
 * останавливает и не перезапускает VPN.
 *
 * Подробности (время ответа, таймаут) собираются сразу строками из
 * ресурсов: их показывают как есть и на главном экране, и в журнале.
 */
object SelfTest {
    private val pool = Executors.newSingleThreadExecutor()
    private val targets = listOf(
        "https://www.gstatic.com/generate_204",
        "https://cp.cloudflare.com/generate_204"
    )

    data class Result(
        val directOk: Boolean?,
        val directDetail: String,
        val tunnelOk: Boolean,
        val tunnelDetail: String,
        val serverOk: Boolean? = null,
        val serverDetail: String = ""
    )

    private fun measure(ctx: Context, proxy: Proxy, timeoutMs: Int): Pair<Boolean, String> {
        val failures = ArrayList<String>()
        for (target in targets) {
            val started = SystemClock.elapsedRealtime()
            var connection: HttpURLConnection? = null
            try {
                connection = URL(target).openConnection(proxy) as HttpURLConnection
                connection.connectTimeout = timeoutMs
                connection.readTimeout = timeoutMs
                connection.instanceFollowRedirects = false
                connection.useCaches = false
                connection.setRequestProperty("User-Agent", "EVA VPN")
                val code = connection.responseCode
                val ms = SystemClock.elapsedRealtime() - started
                // Redirects and captive portal pages are not successful probes.
                if (code == 204) return true to ctx.getString(R.string.selftest_https_ok, ms)
                failures.add("HTTP $code")
            } catch (e: SocketTimeoutException) {
                failures.add(ctx.getString(R.string.selftest_timeout, timeoutMs / 1000))
            } catch (e: Exception) {
                failures.add(e.javaClass.simpleName)
            } finally {
                connection?.disconnect()
            }
        }
        return false to failures.joinToString("; ")
    }

    private fun reachServer(ctx: Context, profile: Profile?, timeoutMs: Int): Pair<Boolean, String>? {
        // Hysteria2 is UDP/QUIC: a closed TCP port says nothing about it.
        if (profile == null || profile.server.isEmpty() || profile.type == "hysteria2") return null
        val started = SystemClock.elapsedRealtime()
        return try {
            val addresses = InetAddress.getAllByName(profile.server)
            for ((index, address) in addresses.withIndex()) {
                val remaining = timeoutMs - (SystemClock.elapsedRealtime() - started).toInt()
                if (remaining <= 0) break
                val budget = (remaining / (addresses.size - index)).coerceAtLeast(1)
                try {
                    Socket().use { it.connect(InetSocketAddress(address, profile.port), budget) }
                    return true to ctx.getString(R.string.selftest_tcp_ok, SystemClock.elapsedRealtime() - started)
                } catch (_: Exception) { /* try the next address */ }
            }
            false to ctx.getString(R.string.selftest_tcp_fail, SystemClock.elapsedRealtime() - started)
        } catch (e: Exception) {
            false to e.javaClass.simpleName
        }
    }

    fun run(
        context: Context,
        profile: Profile? = null,
        timeoutSeconds: Int = 30,
        directAllowed: Boolean = true,
        onDone: (Result) -> Unit,
        post: (Runnable) -> Unit
    ) {
        val ctx = context.applicationContext
        pool.execute {
            val timeout = timeoutSeconds.coerceIn(5, 120) * 1000
            val proxy = Proxy(Proxy.Type.HTTP, InetSocketAddress("127.0.0.1", ConfigBuilder.PROBE_PORT))
            val tunnel = measure(ctx, proxy, timeout)
            // In include-only mode the app is inside the VPN: a direct result
            // would be misleading. A successful tunnel needs no direct probe.
            val direct = if (!tunnel.first && directAllowed) measure(ctx, Proxy.NO_PROXY, timeout) else null
            val server = if (!tunnel.first && directAllowed) reachServer(ctx, profile, timeout) else null
            val result = Result(
                direct?.first,
                direct?.second ?: ctx.getString(R.string.selftest_direct_skipped),
                tunnel.first, tunnel.second, server?.first, server?.second.orEmpty()
            )
            post(Runnable { onDone(result) })
        }
    }
}
