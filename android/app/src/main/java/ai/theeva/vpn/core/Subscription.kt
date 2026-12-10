package ai.theeva.vpn.core

import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Подписка: ссылка, по которой лежит список ключей.
 *
 * Это то, на чём спотыкалась первая сборка. Человек вставляет
 * https://... — а разбор ключей такую строку не понимает и честно
 * отвечает «не похоже на ключ». Разница в том, что ссылку на подписку
 * нужно СКАЧАТЬ, а потом уже разбирать содержимое: там либо список
 * ссылок построчно, либо тот же список, завёрнутый в base64.
 */
object Subscription {

    private val pool = Executors.newSingleThreadExecutor()

    /** Похоже ли на ссылку подписки, а не на ключ. */
    fun looksLikeSubscription(text: String): Boolean {
        val s = text.trim()
        if (s.contains('\n')) return false
        if (!s.startsWith("http://") && !s.startsWith("https://")) return false
        // ключи тоже бывают со схемой, но не с http
        return true
    }

    /**
     * Скачивает подписку и разбирает её.
     * Вызывать только вне главного потока: сеть на нём запрещена.
     */
    @Throws(Exception::class)
    fun fetch(url: String): List<Profile> {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000
            readTimeout = 20000
            instanceFollowRedirects = true
            // некоторые панели отдают ключи только «известным» клиентам
            setRequestProperty("User-Agent", "EVA VPN")
            setRequestProperty("Accept", "*/*")
        }

        try {
            val code = connection.responseCode
            if (code !in 200..299) throw Failure(Reason.SUB_HTTP, code.toString())
            val body = connection.inputStream.bufferedReader().use { it.readText() }
            val profiles = Keys.parseMany(body)
            if (profiles.isEmpty()) throw Failure(Reason.SUB_EMPTY)
            return profiles
        } finally {
            connection.disconnect()
        }
    }

    /**
     * Разбирает вставленный текст: ссылка на подписку скачивается,
     * всё остальное разбирается на месте. Ответ приходит в главный поток.
     */
    fun resolve(
        text: String,
        onDone: (result: List<Profile>, source: String) -> Unit,
        onError: (Exception) -> Unit,
        post: (Runnable) -> Unit
    ) {
        val input = text.trim()

        if (!looksLikeSubscription(input)) {
            try {
                val parsed = Keys.parseMany(input)
                if (parsed.isEmpty()) onError(Failure(Reason.KEY_UNRECOGNIZED))
                else onDone(parsed, "manual")
            } catch (e: Exception) {
                // чужое исключение разбора — тоже «не ключ»: его текст
                // человеку ничего не скажет
                onError(e as? Failure ?: Failure(Reason.KEY_UNRECOGNIZED))
            }
            return
        }

        pool.execute {
            try {
                val profiles = fetch(input)
                // источником держим саму ссылку, а не её номер: только так
                // подписку можно потом перечитать, не спрашивая адрес снова
                post(Runnable { onDone(profiles, "sub:" + input) })
            } catch (e: Exception) {
                post(Runnable { onError(e) })
            }
        }
    }
}
