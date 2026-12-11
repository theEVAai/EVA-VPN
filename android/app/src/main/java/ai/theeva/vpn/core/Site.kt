package ai.theeva.vpn.core

import org.json.JSONObject
import java.io.BufferedReader
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Личный кабинет сайта внутри приложения.
 *
 * Сайт выдаёт обычную сессионную куку — ту же, что браузеру. Поэтому
 * отдельного API для приложения не нужно: логинимся на /api/auth/login,
 * сохраняем куку и ходим с ней туда же, куда ходит кабинет в браузере.
 *
 * Важная часть — какой именно ключ забирать. Сайт отдаёт три адреса:
 * connectionUrl (сам ключ), subscriptionUrl (подписка на текущей машине) и
 * stableUrl — постоянный адрес аккаунта, который переживает и перевыпуск
 * ключа, и переезд на другой сервер. Берём stableUrl: именно на этом
 * спотыкался настольный клиент, когда при смене ключа старый уже удалён,
 * а новый ещё не подгружен. Постоянный адрес такой дыры не имеет.
 *
 * Сессия читается и продлевается через Store прямо здесь: сайт присылает
 * новую куку в ответе /api/me, и если её не подхватить, через месяц
 * приложение молча теряет аккаунт у человека, который открывает его каждый день.
 */
object Site {

    /**
     * Новый адрес сервиса (решение 05.12). Старый vpn.theeva.ai остаётся
     * жить ради уже выданных подписок, но вход и кабинет — здесь.
     */
    const val HOST = "panda.theeva.ai"
    const val BASE = "https://$HOST"

    private val pool = Executors.newSingleThreadExecutor()

    /** Коды сайта, у которых есть своя фраза; остальные показываются как есть. */
    private val KNOWN = setOf(
        Reason.TOTP_REQUIRED, Reason.TOTP_BAD_CODE, Reason.UNAUTHORIZED,
        Reason.NO_PLAN, Reason.EMAIL_NOT_VERIFIED, Reason.NO_BALANCE,
        Reason.NO_SERVERS, Reason.PANEL_UNAVAILABLE, Reason.RATE_LIMITED
    ).associateBy { it.name }

    /** Что показывать в кабинете. */
    data class Account(
        val name: String,
        val email: String?,
        val planName: String?,
        val balanceRub: Double,
        val daysLeft: Int,
        val daysUnlimited: Boolean,
        val expiresAt: String?,
        val isLoyal: Boolean,
        /** Скидка действует: статус есть и тариф PRO */
        val loyaltyDiscount: Boolean,
        /** Право на все страны (лояльность, Cosmos): от него зависит состав подписки */
        val allExits: Boolean = false
    )

    /** Счётчик лояльности: сколько человек пришло после тебя и сколько нужно. */
    data class Loyalty(val signups: Int, val required: Int)

    data class News(val title: String, val body: String)

    data class Message(val mine: Boolean, val body: String, val hasImage: Boolean, val createdAt: String)

    /** Выданный сайтом доступ. */
    data class Issued(
        val subscriptionUrl: String,
        val connectionUrl: String,
        val city: String,
        val flag: String
    )

    /* ------------------------------------------------------------------ */
    /* Сеть                                                                */
    /* ------------------------------------------------------------------ */

    private class Reply(val status: Int, val json: JSONObject, val session: String?) {
        val ok: Boolean get() = status in 200..299
    }

    /**
     * Один запрос к сайту. Сетевой сбой превращается в Failure(NETWORK):
     * текст IOException вида «failed to connect to /1.2.3.4» человеку
     * ничего не говорит, а «сайт недоступен» — говорит.
     */
    private fun call(
        path: String,
        store: Store?,
        method: String = "GET",
        payload: JSONObject? = null,
        readTimeout: Int = 20000
    ): Reply {
        val c = URL(BASE + path).openConnection() as HttpURLConnection
        c.connectTimeout = 15000
        c.readTimeout = readTimeout
        c.instanceFollowRedirects = true
        c.requestMethod = method
        c.setRequestProperty("Accept", "application/json")
        c.setRequestProperty("User-Agent", "EVA VPN Android")
        val session = store?.session()
        if (!session.isNullOrEmpty()) c.setRequestProperty("Cookie", "session=$session")
        try {
            if (payload != null) {
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            }
            val status = c.responseCode
            val stream = if (status in 200..299) c.inputStream else c.errorStream
            val text = stream?.bufferedReader()?.use(BufferedReader::readText).orEmpty()
            val renewed = findSession(c)
            if (store != null && renewed != null && renewed != session) store.setSession(renewed)
            return Reply(status, json(text), renewed)
        } catch (e: IOException) {
            throw Failure(Reason.NETWORK, e.javaClass.simpleName)
        } finally {
            c.disconnect()
        }
    }

    /**
     * Отказ сайта — в Failure. Для запросов с сессией 401 значит «сессия
     * кончилась»: забываем её сразу, как настольный клиент, чтобы кабинет
     * показал вход, а не одну и ту же ошибку на каждом открытии.
     */
    private fun fail(r: Reply, store: Store?): Nothing {
        val code = r.json.optString("error")
        if (store != null && (r.status == 401 || code == "UNAUTHORIZED")) {
            store.setSession(null)
            throw Failure(Reason.UNAUTHORIZED)
        }
        KNOWN[code]?.let { throw Failure(it) }
        if (r.status == 429) throw Failure(Reason.RATE_LIMITED)
        if (code.isEmpty()) throw Failure(Reason.SITE_HTTP, r.status.toString())
        throw Failure(Reason.SITE_CODE, code)
    }

    private fun json(text: String): JSONObject = try {
        JSONObject(text)
    } catch (e: Exception) {
        JSONObject()
    }

    private fun findSession(c: HttpURLConnection): String? {
        for ((key, values) in c.headerFields) {
            if (key == null || !key.equals("Set-Cookie", ignoreCase = true)) continue
            for (v in values) {
                val part = v.split(';').firstOrNull()?.trim() ?: continue
                if (part.startsWith("session=")) {
                    val value = part.removePrefix("session=")
                    if (value.isNotEmpty()) return value
                }
            }
        }
        return null
    }

    private fun JSONObject.text(name: String): String? =
        optString(name).takeIf { it.isNotEmpty() && it != "null" }

    /* ------------------------------------------------------------------ */
    /* Вход                                                                */
    /* ------------------------------------------------------------------ */

    /**
     * Вход по почте и паролю; сессия сохраняется в store. Код второго
     * фактора передаётся только теми, у кого он включён; сайт сам скажет,
     * что он нужен.
     */
    @Throws(Failure::class)
    fun login(store: Store, email: String, password: String, code: String?) {
        val payload = JSONObject().put("email", email).put("password", password)
        if (!code.isNullOrBlank()) payload.put("code", code.trim())
        // store не передаём в call: 401 здесь — «пароль не тот», а не
        // «сессия кончилась», и стирать нечего
        val r = call("/api/auth/login", null, "POST", payload)
        if (!r.ok) fail(r, null)
        // Кука приходит обычным заголовком; приложение хранит её само,
        // потому что менеджера кук у нас нет и заводить его незачем
        store.setSession(r.session ?: throw Failure(Reason.SITE_NO_SESSION))
        store.setAccountEmail(email)
    }

    /** Выход на сайте. Сессия могла уже истечь — тогда просто забываем её. */
    fun logout(store: Store) {
        try {
            call("/api/auth/logout", store, "POST")
        } catch (e: Failure) {
            // сайт недоступен — выйти из приложения это не мешает
        }
        store.signOut()
    }

    /** Начатый вход через сайт: код для человека и адрес страницы подтверждения. */
    data class LinkStart(val code: String, val pollToken: String, val url: String)

    /**
     * Вход «через сайт» — для тех, у кого нет пароля (Telegram, Google).
     * Сайт выдаёт код, приложение открывает страницу подтверждения в браузере
     * и опрашивает [linkPoll], пока человек не подтвердит вход там.
     */
    @Throws(Failure::class)
    fun linkStart(device: String): LinkStart {
        val r = call("/api/app/link", null, "POST", JSONObject().put("device", device).put("platform", "MOBILE"))
        if (!r.ok) fail(r, null)
        val o = r.json
        return LinkStart(o.getString("code"), o.getString("pollToken"), o.getString("url"))
    }

    /**
     * Статус входа через сайт: false — человек ещё не подтвердил; true —
     * подтвердил, сессия уже в store; Failure LINK_REJECTED/LINK_EXPIRED —
     * начинать заново.
     */
    @Throws(Failure::class)
    fun linkPoll(store: Store, pollToken: String): Boolean {
        val r = call("/api/app/link/poll", null, "POST", JSONObject().put("pollToken", pollToken))
        return when (r.json.optString("status")) {
            "PENDING" -> false
            "APPROVED" -> {
                store.setSession(r.session ?: throw Failure(Reason.SITE_NO_SESSION))
                true
            }
            "REJECTED" -> throw Failure(Reason.LINK_REJECTED)
            else -> throw Failure(Reason.LINK_EXPIRED)
        }
    }

    /* ------------------------------------------------------------------ */
    /* Данные аккаунта                                                     */
    /* ------------------------------------------------------------------ */

    @Throws(Failure::class)
    fun me(store: Store): Account {
        val r = call("/api/me", store)
        if (!r.ok) fail(r, store)
        val o = r.json
        val email = o.optJSONArray("authMethods")?.let { arr ->
            (0 until arr.length())
                .map { arr.getJSONObject(it) }
                .firstOrNull { it.optString("provider") == "EMAIL" }
                ?.text("uid")
        }
        return Account(
            name = o.text("displayName") ?: "—",
            email = email,
            planName = o.optJSONObject("plan")?.text("nameRu"),
            balanceRub = o.optDouble("balanceRub", 0.0),
            daysLeft = o.optInt("daysLeft", 0),
            daysUnlimited = o.optBoolean("daysUnlimited", false),
            expiresAt = o.text("expiresAt"),
            isLoyal = o.optBoolean("isLoyal", false),
            loyaltyDiscount = o.optBoolean("loyaltyDiscount", false),
            allExits = o.optJSONObject("plan")?.optBoolean("manualServerAllowed", false) ?: false
        )
    }

    /**
     * Свежая непрочитанная новость или null. Новость и лояльность —
     * украшение кабинета: их сбой не повод показывать ошибку вместо баланса,
     * поэтому здесь и в [loyalty] отказ сайта — просто null.
     */
    fun news(store: Store): News? = try {
        val r = call("/api/announcements", store)
        r.json.optJSONObject("announcement")?.takeIf { r.ok }?.let {
            News(it.text("title").orEmpty(), it.text("body").orEmpty())
        }
    } catch (e: Failure) {
        null
    }

    /** Отметить новость прочитанной — та же ручка, что у крестика на сайте. */
    @Throws(Failure::class)
    fun dismissNews(store: Store) {
        val r = call("/api/announcements", store, "POST")
        if (!r.ok) fail(r, store)
    }

    fun loyalty(store: Store): Loyalty? = try {
        val r = call("/api/loyalty/progress", store)
        if (!r.ok) null
        else Loyalty(
            signups = r.json.optInt("signupsAfterMe", 0),
            required = r.json.optInt("required", 0)
        )
    } catch (e: Failure) {
        null
    }

    /* ------------------------------------------------------------------ */
    /* Поддержка                                                           */
    /* ------------------------------------------------------------------ */

    /** Переписка с поддержкой — тот же тикет, что в кабинете на сайте. */
    @Throws(Failure::class)
    fun support(store: Store): List<Message> {
        val r = call("/api/support", store)
        if (!r.ok) fail(r, store)
        val arr = r.json.optJSONArray("messages") ?: return emptyList()
        return (0 until arr.length()).map { arr.getJSONObject(it) }.map {
            Message(
                mine = it.optString("sender") == "USER",
                body = it.text("body").orEmpty(),
                hasImage = it.optBoolean("hasImage", false),
                createdAt = it.text("createdAt").orEmpty()
            )
        }
    }

    /** Сайт режет сообщение длиннее 2000 знаков отказом — режем сами. */
    @Throws(Failure::class)
    fun supportSend(store: Store, text: String) {
        val r = call("/api/support", store, "POST", JSONObject().put("body", text.trim().take(2000)))
        if (!r.ok) fail(r, store)
    }

    /* ------------------------------------------------------------------ */
    /* Ключ                                                                */
    /* ------------------------------------------------------------------ */

    /**
     * Забирает доступ для телефона.
     *
     * Платформа именно MOBILE: сайт разводит телефон и компьютер на разные
     * маршруты — телефону достаётся каскад, который переживает блокировки.
     *
     * Первая выдача создаёт клиента в панели и перезапускает Xray, и прокси
     * перед сайтом успевает ответить 502 раньше сайта. Работа при этом
     * доходит до конца, поэтому один повтор почти всегда приносит готовый
     * ключ — так же сделано в настольном клиенте.
     */
    @Throws(Failure::class)
    fun mobileKey(store: Store): Issued {
        var r = try {
            call("/api/keys?platform=MOBILE", store, readTimeout = 90000)
        } catch (e: Failure) {
            null
        }
        if (r == null || r.status == 502 || r.status == 504) {
            Thread.sleep(4000)
            r = call("/api/keys?platform=MOBILE", store, readTimeout = 90000)
        }
        if (!r.ok) fail(r, store)

        val o = r.json
        val server = o.optJSONObject("server")
        val address = o.text("stableUrl") ?: o.text("subscriptionUrl")
        val connection = o.text("connectionUrl").orEmpty()
        if (address == null && connection.isEmpty()) throw Failure(Reason.SITE_NO_SUBSCRIPTION)

        return Issued(
            subscriptionUrl = address.orEmpty(),
            connectionUrl = connection,
            city = server?.text("cityName").orEmpty(),
            flag = server?.text("flagEmoji").orEmpty()
        )
    }

    /* ------------------------------------------------------------------ */
    /* Запуск в фоне                                                       */
    /* ------------------------------------------------------------------ */

    /** Любая из операций выше — в фоне, ответ возвращается в главный поток. */
    fun <T> run(
        work: () -> T,
        onDone: (T) -> Unit,
        onError: (Exception) -> Unit,
        post: (Runnable) -> Unit
    ) {
        pool.execute {
            try {
                val result = work()
                post(Runnable { onDone(result) })
            } catch (e: Exception) {
                post(Runnable { onError(e) })
            }
        }
    }
}
