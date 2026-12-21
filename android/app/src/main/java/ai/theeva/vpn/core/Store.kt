package ai.theeva.vpn.core

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/**
 * Настройки и ключи.
 *
 * Хранится всё в обычных SharedPreferences: объём крошечный, а лишняя
 * база данных — лишняя причина для отказа при обновлении приложения.
 * Ключи доступа лежат здесь же; на Android песочница приложения уже
 * закрыта от других программ.
 */
class Store(context: Context) {

    companion object {
        private const val FILE = "eva"

        private const val KEY_PROFILES = "profiles"
        private const val KEY_ACTIVE = "active"
        private const val KEY_MODULES = "modules"
        private const val KEY_USER_RULES = "userRules"
        private const val KEY_SPLIT_MODE = "splitMode"
        private const val KEY_SPLIT_APPS = "splitApps"
        private const val KEY_MTU = "mtu"
        private const val KEY_CONNECT_TIMEOUT = "connectTimeout"
        private const val KEY_IPV6 = "ipv6"
        private const val KEY_DNS_REMOTE = "dnsRemote"
        private const val KEY_DNS_DIRECT = "dnsDirect"
        private const val KEY_SESSION = "session"
        private const val KEY_EMAIL = "email"
        private const val KEY_ACCOUNT_SUB = "accountSub"
        private const val KEY_ACCOUNT_ALL_EXITS = "accountAllExits"
        private const val KEY_AUTO_UPDATE = "autoUpdate"
        private const val KEY_AUTO_CONNECT = "autoConnect"
        private const val KEY_ROBLOX_GUARD = "robloxGuard"
        private const val KEY_TUNNEL_WANTED = "tunnelWanted"
        private const val KEY_ALWAYS_ON_OFFERED = "alwaysOnOffered"
        private const val KEY_KEY_ID_HIDDEN = "keyIdHidden"

        /** DNS через туннель по умолчанию: поверх HTTPS, то есть по TCP. */
        const val DNS_REMOTE_DEFAULT = "https://1.1.1.1/dns-query"

        /** Источник ключа, выданного личным кабинетом. */
        const val SOURCE_ACCOUNT = "account"

        const val SPLIT_OFF = "off"
        const val SPLIT_INCLUDE = "include"
        const val SPLIT_EXCLUDE = "exclude"
    }

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    /* ------------------------------------------------------------------ */
    /* Ключи                                                               */
    /* ------------------------------------------------------------------ */

    fun profiles(): List<Profile> {
        val raw = prefs.getString(KEY_PROFILES, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { fromJson(arr.getJSONObject(it)) }
        } catch (e: Exception) {
            emptyList()
        }
    }

    fun saveProfiles(list: List<Profile>) {
        val arr = JSONArray()
        list.forEach { arr.put(toJson(it)) }
        prefs.edit().putString(KEY_PROFILES, arr.toString()).apply()
        // активный ключ мог исчезнуть вместе с подпиской
        if (list.none { it.id == activeId() }) {
            setActiveId(list.firstOrNull()?.id ?: "")
        }
    }

    /** Добавляет ключи, пропуская те, что уже есть. Возвращает число новых. */
    fun addProfiles(incoming: List<Profile>, source: String = "manual"): Int {
        val current = profiles().toMutableList()
        var added = 0
        for (p in incoming) {
            if (current.any { it.link == p.link }) continue
            current.add(p.copy(source = source))
            added++
        }
        if (added > 0) {
            saveProfiles(current)
            if (activeId().isEmpty()) setActiveId(current.first().id)
        }
        return added
    }

    /**
     * Заменяет все ключи одного источника на пришедшие.
     *
     * Так обновляется подписка и ключ из кабинета: сервер мог переехать,
     * и старая запись после этого ведёт в никуда. Накапливать их нельзя —
     * список за месяц превратится в свалку из мёртвых адресов.
     */
    fun replaceFromSource(source: String, incoming: List<Profile>): Int {
        val active = activeProfile()
        val previous = profiles()
        val others = previous.filter { it.source != source }
        val remaining = previous.filter { it.source == source }.toMutableList()
        val fresh = incoming.map { p ->
            val old = remaining.firstOrNull { it.link == p.link }
                ?: remaining.firstOrNull { it.type == p.type && it.name == p.name && it.server == p.server && it.port == p.port }
            if (old != null) remaining.remove(old)
            p.copy(source = source, id = old?.id ?: p.id, color = old?.color ?: p.color)
        }
        val merged = others + fresh
        saveProfiles(merged)

        // если активным был ключ из этого источника — активным становится
        // его замена, а не случайный сосед по списку
        val keepActive = when {
            active == null -> fresh.firstOrNull()?.id
            active.source == source -> fresh.firstOrNull { it.id == active.id }?.id ?: fresh.firstOrNull()?.id
            else -> active.id
        }
        keepActive?.let { setActiveId(it) }
        return fresh.size
    }

    fun removeProfile(id: String) {
        saveProfiles(profiles().filterNot { it.id == id })
    }

    fun activeId(): String = prefs.getString(KEY_ACTIVE, "") ?: ""

    fun setActiveId(id: String) {
        prefs.edit().putString(KEY_ACTIVE, id).apply()
    }

    fun activeProfile(): Profile? {
        val list = profiles()
        return list.firstOrNull { it.id == activeId() } ?: list.firstOrNull()
    }

    fun setProfileColor(id: String, color: String) {
        saveProfiles(profiles().map { if (it.id == id) it.copy(color = color) else it })
    }

    /* ------------------------------------------------------------------ */
    /* Правила                                                             */
    /* ------------------------------------------------------------------ */

    fun enabledModules(): Set<String> {
        val raw = prefs.getString(KEY_MODULES, null)
            ?: return RuleModules.ALL.filter { it.defaultOn }.map { it.key }.toSet()
        return raw.split(',').filter { it.isNotEmpty() }.toSet()
    }

    fun setModuleEnabled(key: String, on: Boolean) {
        val set = enabledModules().toMutableSet()
        if (on) set.add(key) else set.remove(key)
        prefs.edit().putString(KEY_MODULES, set.joinToString(",")).apply()
    }

    fun userRules(): List<UserRule> {
        val raw = prefs.getString(KEY_USER_RULES, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map {
                val o = arr.getJSONObject(it)
                UserRule(
                    pattern = o.optString("pattern"),
                    action = RuleAction.from(o.optString("action")),
                    enabled = o.optBoolean("enabled", true)
                )
            }
        } catch (e: Exception) {
            emptyList()
        }
    }

    fun saveUserRules(list: List<UserRule>) {
        val arr = JSONArray()
        list.forEach {
            arr.put(
                JSONObject()
                    .put("pattern", it.pattern)
                    .put("action", it.action.code)
                    .put("enabled", it.enabled)
            )
        }
        prefs.edit().putString(KEY_USER_RULES, arr.toString()).apply()
    }

    /* ------------------------------------------------------------------ */
    /* Раздельное туннелирование                                           */
    /* ------------------------------------------------------------------ */

    fun splitMode(): String = prefs.getString(KEY_SPLIT_MODE, SPLIT_OFF) ?: SPLIT_OFF

    fun setSplitMode(mode: String) {
        prefs.edit().putString(KEY_SPLIT_MODE, mode).apply()
    }

    fun splitApps(): List<String> =
        prefs.getStringSet(KEY_SPLIT_APPS, emptySet())?.toList() ?: emptyList()

    fun setSplitApps(packages: Collection<String>) {
        prefs.edit().putStringSet(KEY_SPLIT_APPS, packages.toSet()).apply()
    }

    /* ------------------------------------------------------------------ */
    /* Прочие настройки                                                    */
    /* ------------------------------------------------------------------ */

    fun mtu(): Int = prefs.getInt(KEY_MTU, 9000)
    fun connectTimeout(): Int = prefs.getInt(KEY_CONNECT_TIMEOUT, 30).coerceIn(5, 120)
    fun setConnectTimeout(value: Int) =
        prefs.edit().putInt(KEY_CONNECT_TIMEOUT, value.coerceIn(5, 120)).apply()
    fun setMtu(value: Int) = prefs.edit().putInt(KEY_MTU, value).apply()

    fun ipv6(): Boolean = prefs.getBoolean(KEY_IPV6, false)
    fun setIpv6(value: Boolean) = prefs.edit().putBoolean(KEY_IPV6, value).apply()

    /**
     * Имена решаем по HTTPS, а не по UDP.
     *
     * Обычный UDP-запрос уходит в прокси и зависит от того, переносит ли
     * сервер UDP вообще. Если нет — не решается ни одно имя и всё «грузится
     * вечно», хотя туннель поднят. DNS поверх HTTPS идёт по TCP и такой
     * зависимости не имеет; на компьютере он работает давно.
     */
    fun dnsRemote(): String {
        val stored = prefs.getString(KEY_DNS_REMOTE, null)
        // Сборки 0.4.3–0.5.0 записывали сюда 8.8.8.8 при первом открытии
        // настроек. Это значение и ломало имена — стираем его.
        if (stored == null || stored == "8.8.8.8") return DNS_REMOTE_DEFAULT
        return stored
    }
    fun setDnsRemote(value: String) = prefs.edit().putString(KEY_DNS_REMOTE, value).apply()

    /** Российский резолвер: им решаются имена, уходящие мимо туннеля. */
    fun dnsDirect(): String = prefs.getString(KEY_DNS_DIRECT, "77.88.8.8")!!
    fun setDnsDirect(value: String) = prefs.edit().putString(KEY_DNS_DIRECT, value).apply()

    /** Проверять ли новые сборки при запуске. */
    fun autoUpdate(): Boolean = prefs.getBoolean(KEY_AUTO_UPDATE, true)
    fun setAutoUpdate(value: Boolean) = prefs.edit().putBoolean(KEY_AUTO_UPDATE, value).apply()

    /**
     * Подключаться при запуске приложения. Включено, как на компьютере
     * (этап 4 «Панды»): человек открывает приложение, чтобы оказаться в
     * туннеле, а не чтобы потом ещё и нажать на сердце.
     */
    fun autoConnect(): Boolean = prefs.getBoolean(KEY_AUTO_CONNECT, true)
    fun setAutoConnect(value: Boolean) = prefs.edit().putBoolean(KEY_AUTO_CONNECT, value).apply()

    /** Roblox только через VPN. Включено сразу: потерянный чат в аккаунте не вернуть. */
    fun robloxGuard(): Boolean = prefs.getBoolean(KEY_ROBLOX_GUARD, true)
    fun setRobloxGuard(value: Boolean) = prefs.edit().putBoolean(KEY_ROBLOX_GUARD, value).apply()

    /**
     * Был ли VPN включён. Систему, поднявшую службу после своей остановки,
     * иначе не спросить: включать туннель или только держать Roblox закрытым.
     */
    fun tunnelWanted(): Boolean = prefs.getBoolean(KEY_TUNNEL_WANTED, true)
    fun setTunnelWanted(value: Boolean) = prefs.edit().putBoolean(KEY_TUNNEL_WANTED, value).apply()

    /** Предложение включить «Постоянный VPN» показываем один раз, а не на каждом подключении. */
    fun alwaysOnOffered(): Boolean = prefs.getBoolean(KEY_ALWAYS_ON_OFFERED, false)
    fun setAlwaysOnOffered() = prefs.edit().putBoolean(KEY_ALWAYS_ON_OFFERED, true).apply()

    /** ID ключа на главном спрятан глазиком (как пароль) — помним между запусками */
    fun keyIdHidden(): Boolean = prefs.getBoolean(KEY_KEY_ID_HIDDEN, false)
    fun setKeyIdHidden(value: Boolean) = prefs.edit().putBoolean(KEY_KEY_ID_HIDDEN, value).apply()

    /* ------------------------------------------------------------------ */
    /* Личный кабинет                                                      */
    /* ------------------------------------------------------------------ */

    /**
     * Сессионная кука сайта. Лежит рядом с ключами: песочница приложения
     * закрыта от других программ, а отдельное шифрованное хранилище здесь
     * защитило бы ровно от того же, от чего уже защищает система.
     */
    fun session(): String? = prefs.getString(KEY_SESSION, null)?.takeIf { it.isNotEmpty() }

    fun setSession(value: String?) {
        prefs.edit().putString(KEY_SESSION, value.orEmpty()).apply()
    }

    fun accountEmail(): String? = prefs.getString(KEY_EMAIL, null)?.takeIf { it.isNotEmpty() }

    fun setAccountEmail(value: String?) {
        prefs.edit().putString(KEY_EMAIL, value.orEmpty()).apply()
    }

    /**
     * Постоянный адрес подписки аккаунта (stableUrl). Он не требует сессии:
     * по нему ключи обновляются и после выхода из кабинета, и когда сессия
     * истекла, — оплаченный доступ не должен зависеть от того, помнит ли
     * человек пароль.
     */
    fun accountSubUrl(): String? = prefs.getString(KEY_ACCOUNT_SUB, null)?.takeIf { it.isNotEmpty() }

    fun setAccountSubUrl(value: String?) {
        prefs.edit().putString(KEY_ACCOUNT_SUB, value.orEmpty()).apply()
    }

    /** Было ли у аккаунта право на все страны при последнем чтении подписки; null — ещё не сверяли. */
    fun accountAllExits(): Boolean? =
        if (prefs.contains(KEY_ACCOUNT_ALL_EXITS)) prefs.getBoolean(KEY_ACCOUNT_ALL_EXITS, false) else null

    fun setAccountAllExits(value: Boolean) {
        prefs.edit().putBoolean(KEY_ACCOUNT_ALL_EXITS, value).apply()
    }

    fun signOut() {
        prefs.edit().remove(KEY_SESSION).remove(KEY_EMAIL).apply()
    }

    /** Всё, что влияет на конфигурацию ядра, одним объектом. */
    fun configOptions(logPath: String = ""): ConfigBuilder.Options = ConfigBuilder.Options(
        logPath = logPath,
        mtu = mtu(),
        connectTimeout = connectTimeout(),
        ipv6 = ipv6(),
        dnsRemote = dnsRemote(),
        dnsDirect = dnsDirect(),
        enabledModules = enabledModules(),
        userRules = userRules(),
        robloxGuard = robloxGuard()
    )

    /* ------------------------------------------------------------------ */
    /* Преобразование профиля                                              */
    /* ------------------------------------------------------------------ */

    private fun toJson(p: Profile): JSONObject {
        val o = JSONObject()
        o.put("id", p.id)
        o.put("type", p.type)
        o.put("name", p.name)
        o.put("server", p.server)
        o.put("port", p.port)
        o.put("uuid", p.uuid)
        o.put("password", p.password)
        o.put("method", p.method)
        o.put("flow", p.flow)
        o.put("alterId", p.alterId)
        o.put("security", p.security)
        o.put("obfsType", p.obfsType)
        o.put("obfsPassword", p.obfsPassword)
        o.put("link", p.link)
        o.put("color", p.color)
        o.put("source", p.source)
        p.tls?.let { o.put("tls", it.json) }
        p.transport?.let { o.put("transport", it.json) }
        return o
    }

    private fun fromJson(o: JSONObject): Profile? {
        val server = o.optString("server")
        if (server.isEmpty()) return null
        return Profile(
            id = o.optString("id"),
            type = o.optString("type"),
            name = o.optString("name"),
            server = server,
            port = o.optInt("port", 443),
            uuid = o.optString("uuid"),
            password = o.optString("password"),
            method = o.optString("method"),
            flow = o.optString("flow"),
            alterId = o.optInt("alterId", 0),
            security = o.optString("security"),
            tls = o.optJSONObject("tls")?.let { Tls(it) },
            transport = o.optJSONObject("transport")?.let { Transport(it) },
            obfsType = o.optString("obfsType"),
            obfsPassword = o.optString("obfsPassword"),
            link = o.optString("link"),
            color = o.optString("color"),
            source = o.optString("source", "manual")
        )
    }
}
