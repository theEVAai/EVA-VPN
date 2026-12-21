package ai.theeva.vpn.core

import org.json.JSONArray
import org.json.JSONObject

/**
 * Сборка конфигурации sing-box для телефона.
 *
 * Значения здесь сверены с рабочим приложением на том же ядре (libbox),
 * а не выбраны по рассуждению. Предыдущий набор был выбран именно по
 * рассуждению — и туннель поднимался, но трафик не шёл.
 *
 * 1. Только IPv4. У туннеля нет ни адреса IPv6, ни маршрута ::/0, а DNS
 *    отвечает стратегией ipv4_only. Довод «у операторов сеть бывает только
 *    на IPv6» верен сам по себе, но здесь он не работает: если у сервера по
 *    ключу нет выхода в IPv6, каждое такое соединение просто виснет до
 *    истечения времени — а страница к тому моменту уже «грузится вечно».
 *
 * 2. Стек mixed, а не gvisor: системный для TCP, gvisor для UDP.
 *
 * 3. MTU 9000. Размер пакета внутри туннеля не уходит в сеть как есть:
 *    стек завершает соединение у себя и открывает наружу новое, с обычным
 *    для канала размером. Поэтому крупный MTU уменьшает накладные расходы
 *    и ничего не режет — 1400 был перестраховкой ни от чего.
 *
 * 4. packet_encoding = xudp. Я его сначала убрал, сверяясь с чужим
 *    приложением, — и UDP через туннель перестал ходить совсем: запрос
 *    уходил в прокси и не возвращался («context deadline exceeded»).
 *    Наши серверы на 3x-ui, то есть на Xray, а он переносит UDP именно
 *    через xudp. В рабочей настольной конфигурации он тоже стоит.
 *
 * 5. Нет правил по имени программы. На Android процессов с путями к .exe
 *    нет; раздельное туннелирование делается списком пакетов, и он
 *    передаётся отдельно, при запуске службы (OverrideOptions).
 *
 * 6. strict_route выключен: маршрутами на Android распоряжается система
 *    через VpnService, а не ядро.
 */
object ConfigBuilder {

    /**
     * Порт локального входа для самопроверки.
     *
     * Намеренно редкий. Первый вариант был 2080 — а это порт из шаблона
     * avoVPN и половины клиентов на этом ядре. Если такой клиент стоит на
     * том же телефоне, порт занят: наш вход не поднимается, ядро не
     * стартует целиком, а проверка соединения при этом стучится к чужому
     * прокси и получает ответ от него. Два отказа сразу, и оба выглядят
     * как «наше приложение не работает».
     */
    const val PROBE_PORT = 39280

    /**
     * Отдельный выход для Roblox. Начинает закрытым (ROBLOX_HOLD ведёт в никуда)
     * и открывается службой, когда известно, что адрес сервера не российский.
     */
    const val ROBLOX_OUTBOUND = "roblox"
    const val ROBLOX_HOLD = "roblox-hold"

    const val TUN_IPV4 = "172.19.0.1/30"
    const val TUN_IPV6 = "fdfe:dcba:9876::1/126"

    /** Настройки, влияющие на конфигурацию. */
    data class Options(
        val mtu: Int = 9000,
        val connectTimeout: Int = 30,
        /** Пускать ли IPv6 в туннель. По умолчанию нет — см. пункт 1 выше. */
        val ipv6: Boolean = false,
        val dnsRemote: String = "https://1.1.1.1/dns-query",
        val dnsDirect: String = "77.88.8.8",
        val logLevel: String = "info",
        /**
         * Куда ядро пишет журнал. Пустая строка — никуда.
         *
         * Обязательно задавать явно: Libbox.redirectStderr ловит только
         * аварийный дамп (debug.SetCrashOutput), а обычный журнал в него не
         * попадает. Без output журнал подключения остаётся пустым — и
         * разбираться приходится вслепую.
         */
        val logPath: String = "",
        /** Ключи включённых модулей (см. RuleModules). */
        val enabledModules: Set<String> = RuleModules.ALL.filter { it.defaultOn }.map { it.key }.toSet(),
        /** Правила, заведённые человеком. */
        val userRules: List<UserRule> = emptyList(),
        /** Обходить частные адреса локальной сети. */
        val bypassPrivate: Boolean = true,
        /** Roblox только через сервер и только после проверки его страны (Roblox.kt). */
        val robloxGuard: Boolean = false
    )

    /* ------------------------------------------------------------------ */
    /* Выход (сервер)                                                      */
    /* ------------------------------------------------------------------ */

    fun buildOutbound(profile: Profile, tag: String, connectTimeout: Int = 30): JSONObject {
        // Reparse stored links so old imports cannot silently become plain TCP.
        val p = if (profile.link.isNotBlank()) Keys.parseLink(profile.link) ?: profile else profile
        val out = JSONObject()
        out.put("type", p.type)
        out.put("tag", tag)
        out.put("server", p.server)
        out.put("server_port", p.port)
        out.put("connect_timeout", "${connectTimeout.coerceIn(5, 120)}s")

        when (p.type) {
            "vless" -> {
                out.put("uuid", p.uuid)
                if (p.flow.isNotEmpty()) out.put("flow", p.flow)
                out.put("packet_encoding", "xudp")
            }
            "vmess" -> {
                out.put("uuid", p.uuid)
                out.put("security", p.security.ifEmpty { "auto" })
                out.put("alter_id", p.alterId)
                out.put("packet_encoding", "xudp")
            }
            "trojan" -> out.put("password", p.password)
            "shadowsocks" -> {
                out.put("method", p.method)
                out.put("password", p.password)
            }
            "hysteria2" -> {
                out.put("password", p.password)
                if (p.obfsType.isNotEmpty()) {
                    out.put(
                        "obfs",
                        JSONObject().put("type", p.obfsType).put("password", p.obfsPassword)
                    )
                }
            }
            else -> throw Failure(Reason.KEY_TYPE, p.type)
        }

        // hysteria2 без TLS не бывает: ядро отказывается запускаться с
        // «TLS required». Если ключ пришёл без него — подставляем разумное,
        // иначе человек увидит не подсказку, а молчащий туннель.
        val tls = p.tls ?: if (p.type == "hysteria2") {
            Tls(
                JSONObject()
                    .put("enabled", true)
                    .put("server_name", p.server)
                    .put("insecure", false)
                    .put("alpn", JSONArray().put("h3"))
            )
        } else null

        tls?.let { out.put("tls", it.json) }
        p.transport?.let { out.put("transport", it.json) }
        return out
    }

    /* ------------------------------------------------------------------ */
    /* Правила                                                             */
    /* ------------------------------------------------------------------ */

    private fun arr(items: List<String>): JSONArray {
        val a = JSONArray()
        items.forEach { a.put(it) }
        return a
    }

    /** Одно правило маршрутизации из набора адресов. */
    private fun routeRule(
        action: RuleAction,
        suffixes: List<String> = emptyList(),
        keywords: List<String> = emptyList(),
        cidrs: List<String> = emptyList(),
        ports: List<Int> = emptyList(),
        protocols: List<String> = emptyList()
    ): JSONObject? {
        if (suffixes.isEmpty() && keywords.isEmpty() && cidrs.isEmpty() &&
            ports.isEmpty() && protocols.isEmpty()
        ) return null

        val r = JSONObject()
        if (suffixes.isNotEmpty()) r.put("domain_suffix", arr(suffixes))
        if (keywords.isNotEmpty()) r.put("domain_keyword", arr(keywords))
        if (cidrs.isNotEmpty()) r.put("ip_cidr", arr(cidrs))
        if (ports.isNotEmpty()) {
            val a = JSONArray()
            ports.forEach { a.put(it) }
            r.put("port", a)
        }
        if (protocols.isNotEmpty()) r.put("protocol", arr(protocols))

        when (action) {
            RuleAction.REJECT -> r.put("action", "reject")
            RuleAction.DIRECT -> r.put("action", "route").put("outbound", "direct")
            RuleAction.PROXY -> r.put("action", "route").put("outbound", "proxy")
        }
        return r
    }

    /** Правило для DNS: у адреса, идущего мимо туннеля, и имя должно решаться мимо. */
    private fun dnsRule(
        action: RuleAction,
        suffixes: List<String> = emptyList(),
        keywords: List<String> = emptyList()
    ): JSONObject? {
        if (suffixes.isEmpty() && keywords.isEmpty()) return null
        val r = JSONObject()
        if (suffixes.isNotEmpty()) r.put("domain_suffix", arr(suffixes))
        if (keywords.isNotEmpty()) r.put("domain_keyword", arr(keywords))
        when (action) {
            RuleAction.REJECT -> r.put("action", "predefined").put("rcode", "NXDOMAIN")
            RuleAction.DIRECT -> r.put("action", "route").put("server", "dns-direct")
            RuleAction.PROXY -> r.put("action", "route").put("server", "dns-remote")
        }
        return r
    }

    /* ------------------------------------------------------------------ */
    /* Конфигурация целиком                                                */
    /* ------------------------------------------------------------------ */

    fun build(profile: Profile, o: Options = Options()): JSONObject {
        val routeRules = JSONArray()
        val dnsRules = JSONArray()

        // Проверка идёт на сервер, что бы ни стояло в правилах ниже: иначе
        // она ответила бы не про туннель
        routeRules.put(
            JSONObject().put("inbound", arr(listOf("probe-in"))).put("action", "route").put("outbound", "proxy")
        )

        /* --- разбор и перехват DNS --- */
        // Разбор нужен целиком, включая UDP: без него правило protocol=dns
        // не срабатывает, имена перестают решаться и не открывается ничего.
        // Проверено на настольной версии — там это стоило дня разбирательств.
        routeRules.put(JSONObject().put("action", "sniff"))
        routeRules.put(JSONObject().put("port", JSONArray().put(53)).put("action", "hijack-dns"))
        routeRules.put(JSONObject().put("protocol", "dns").put("action", "hijack-dns"))

        /* --- Roblox: раньше любых «напрямую» --- */
        if (o.robloxGuard) {
            // Запрет, который человек поставил на сам Roblox, остаётся главнее
            for (rule in o.userRules.filter { it.enabled && it.action == RuleAction.REJECT }) {
                val u = Patterns.understand(rule.pattern)
                if (u.kind != PatternKind.DOMAIN_SUFFIX) continue
                if (Roblox.DOMAINS.none { u.value == it || u.value.endsWith(".$it") }) continue
                routeRule(rule.action, suffixes = listOf(u.value))?.let { routeRules.put(it) }
                dnsRule(rule.action, suffixes = listOf(u.value))?.let { dnsRules.put(it) }
            }
            val match = listOf(
                JSONObject().put("package_name", arr(Roblox.PACKAGES)),
                JSONObject().put("domain_suffix", arr(Roblox.DOMAINS)),
                JSONObject().put("ip_cidr", arr(Roblox.CIDRS))
            )
            for (m in match) routeRules.put(m.put("action", "route").put("outbound", ROBLOX_OUTBOUND))
            // Имена Roblox спрашиваем только через сервер
            dnsRule(RuleAction.PROXY, suffixes = Roblox.DOMAINS)?.let { dnsRules.put(it) }
        }

        /* --- локальная сеть мимо туннеля --- */
        if (o.bypassPrivate) {
            routeRules.put(
                JSONObject().put("ip_is_private", true).put("action", "route").put("outbound", "direct")
            )
        }

        /* --- свои правила человека: они важнее готовых наборов --- */
        for (rule in o.userRules) {
            if (!rule.enabled) continue
            val u = Patterns.understand(rule.pattern)
            if (u.value.isEmpty()) continue
            val r = when (u.kind) {
                PatternKind.DOMAIN_SUFFIX -> routeRule(rule.action, suffixes = listOf(u.value))
                PatternKind.DOMAIN_KEYWORD -> routeRule(rule.action, keywords = listOf(u.value))
                PatternKind.IP_CIDR -> routeRule(rule.action, cidrs = listOf(u.value))
                PatternKind.PORT -> routeRule(rule.action, ports = listOfNotNull(u.value.toIntOrNull()))
            }
            r?.let { routeRules.put(it) }

            val d = when (u.kind) {
                PatternKind.DOMAIN_SUFFIX -> dnsRule(rule.action, suffixes = listOf(u.value))
                PatternKind.DOMAIN_KEYWORD -> dnsRule(rule.action, keywords = listOf(u.value))
                else -> null
            }
            d?.let { dnsRules.put(it) }
        }

        /* --- готовые наборы: сперва обходы, потом блокировки --- */
        val enabled = RuleModules.ALL.filter { o.enabledModules.contains(it.key) }

        for (m in enabled.filter { it.action == RuleAction.DIRECT }) {
            routeRule(
                m.action,
                suffixes = m.suffixes + m.domains,
                protocols = m.protocols
            )?.let { routeRules.put(it) }
            dnsRule(m.action, suffixes = m.suffixes + m.domains)?.let { dnsRules.put(it) }
        }

        for (m in enabled.filter { it.action == RuleAction.REJECT }) {
            routeRule(m.action, suffixes = m.suffixes + m.domains)?.let { routeRules.put(it) }
            dnsRule(m.action, suffixes = m.suffixes + m.domains)?.let { dnsRules.put(it) }
        }

        /* --- DNS --- */
        val dnsServers = JSONArray()
        val remote = o.dnsRemote.trim()
        if (remote.startsWith("https://")) {
            val url = java.net.URI(remote)
            if (url.host.isNullOrEmpty() || url.userInfo != null || url.fragment != null) {
                throw Failure(Reason.DNS_BAD_URL)
            }
            val s = JSONObject()
                .put("type", "https")
                .put("tag", "dns-remote")
                .put("server", url.host.removePrefix("[").removeSuffix("]"))
                .put("detour", "proxy")
                .put("domain_resolver", "dns-direct")
            if (url.port > 0) s.put("server_port", url.port)
            val path = url.rawPath.orEmpty().ifEmpty { "/dns-query" }
            s.put("path", path + (url.rawQuery?.let { "?$it" } ?: ""))
            dnsServers.put(s)
        } else {
            dnsServers.put(
                JSONObject().put("type", "udp").put("tag", "dns-remote")
                    .put("server", remote.ifEmpty { "1.1.1.1" }).put("detour", "proxy")
            )
        }
        // Без detour — и это правильно, а не упущение. DNS-серверы не
        // проходят через правила маршрутизации: при пустом detour ядро даёт
        // им обычный системный набиратель (common/dialer/dialer.go), а на
        // Android его сокет защищён через protect(). То есть «локальный» DNS
        // и так идёт мимо туннеля. Написать здесь detour: "direct" нельзя —
        // ядро отвечает «detour to an empty direct outbound makes no sense»
        // и не запускается вовсе.
        dnsServers.put(
            JSONObject().put("type", "udp").put("tag", "dns-direct").put("server", o.dnsDirect)
        )
        dnsServers.put(JSONObject().put("type", "hosts").put("tag", "dns-hosts"))

        val dns = JSONObject()
            .put("servers", dnsServers)
            .put("rules", dnsRules)
            .put("final", "dns-remote")
            // Пока IPv6 не разрешён явно — не спрашиваем адреса, которых
            // всё равно некуда отправить
            .put("strategy", if (o.ipv6) "prefer_ipv4" else "ipv4_only")
            .put("independent_cache", true)

        /* --- вход: туннель --- */
        val tunAddress = JSONArray().put(TUN_IPV4)
        if (o.ipv6) tunAddress.put(TUN_IPV6)

        val tun = JSONObject()
            .put("type", "tun")
            .put("tag", "tun-in")
            .put("address", tunAddress)
            .put("mtu", o.mtu)
            .put("auto_route", true)
            // Маршрутами на Android распоряжается система через VpnService
            .put("strict_route", false)
            // mixed: системный стек для TCP, gvisor для UDP
            .put("stack", "mixed")
            // без этого UDP-сессии рвутся при смене адреса собеседника,
            // а на этом держатся и игры, и QUIC
            .put("endpoint_independent_nat", true)

        // Локальный вход рядом с туннелем — так же, как в рабочих сборках
        // на этом ядре. Нужен не для трафика, а для проверки: приложение
        // выведено из туннеля и иначе не может спросить у собственного ядра,
        // проходит ли через него хоть один запрос. Слушает только 127.0.0.1,
        // наружу не виден.
        val probe = JSONObject()
            .put("type", "mixed")
            .put("tag", "probe-in")
            .put("listen", "127.0.0.1")
            .put("listen_port", PROBE_PORT)

        val inbounds = JSONArray().put(tun).put(probe)

        val outbounds = JSONArray()
            .put(buildOutbound(profile, "proxy", o.connectTimeout))
            .put(JSONObject().put("type", "direct").put("tag", "direct"))
        if (o.robloxGuard) {
            outbounds.put(
                JSONObject().put("type", "socks").put("tag", ROBLOX_HOLD)
                    .put("server", "127.0.0.1").put("server_port", 9)
            )
            outbounds.put(
                JSONObject().put("type", "selector").put("tag", ROBLOX_OUTBOUND)
                    .put("outbounds", arr(listOf(ROBLOX_HOLD, "proxy")))
                    .put("default", ROBLOX_HOLD)
                    // закрыли выход — живые соединения игры рвутся сразу
                    .put("interrupt_exist_connections", true)
            )
        }

        val route = JSONObject()
            .put("rules", routeRules)
            .put("final", "proxy")
            .put("auto_detect_interface", true)
            .put("default_domain_resolver", JSONObject().put("server", "dns-direct"))

        return JSONObject()
            .put(
                "log",
                JSONObject()
                    .put("level", o.logLevel)
                    .put("timestamp", true)
                    .apply { if (o.logPath.isNotEmpty()) put("output", o.logPath) }
            )
            .put("dns", dns)
            .put("inbounds", inbounds)
            .put("outbounds", outbounds)
            .put("route", route)
    }

    /** Готовая строка конфигурации для передачи в ядро. */
    fun buildJson(profile: Profile, o: Options = Options()): String =
        build(profile, o).toString(2)
}
