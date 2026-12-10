package ai.theeva.vpn.core

/**
 * Правила маршрутизации: что идёт через туннель, что мимо, что режется.
 *
 * На компьютере человек выносит из туннеля программы по имени .exe.
 * На телефоне такого нет — приложения не файлы, а пакеты, и до половины
 * трафика идёт из системных служб. Поэтому здесь два уровня:
 *
 *   1. Готовые наборы (модули) — включаются тумблером, как на компьютере.
 *   2. Свои правила — человек вписывает адрес и выбирает, что с ним делать.
 *
 * Второе и заменяет список .exe. Чтобы это не превратилось в вид правил
 * из Clash, где надо знать разницу между DOMAIN-SUFFIX и DOMAIN-KEYWORD,
 * приложение само распознаёт, что именно введено, и объясняет это словами.
 */

/** Что делать с трафиком. Три действия — больше человеку не нужно. */
enum class RuleAction(val code: String) {
    /** Через VPN. Это поведение по умолчанию для всего остального. */
    PROXY("proxy"),

    /** Мимо VPN, напрямую через оператора. */
    DIRECT("direct"),

    /** Не пускать никуда. */
    REJECT("reject");

    companion object {
        fun from(code: String?): RuleAction =
            entries.firstOrNull { it.code == code } ?: PROXY
    }
}

/** Как понят введённый адрес. */
enum class PatternKind {
    DOMAIN_SUFFIX,
    DOMAIN_KEYWORD,
    IP_CIDR,
    PORT
}

/**
 * Как понят ввод — для объяснения человеку. Отдельно от PatternKind:
 * одно и то же правило ip_cidr объясняется по-разному для одного адреса
 * и для диапазона. Слова подставляет экран, из строковых ресурсов.
 */
enum class Meaning { EMPTY, DOMAIN, PORT, IPV4_ONE, IPV4_RANGE, IPV6, KEYWORD }

/** Разобранный ввод: вид правила и что показать человеку под полем ввода. */
data class Understood(
    val kind: PatternKind,
    /** Значение, очищенное от лишнего: схемы, пути, звёздочки. */
    val value: String,
    val meaning: Meaning,
    /** То, что человек ввёл, в очищенном виде — подставляется в объяснение. */
    val shown: String
)

/** Правило, заведённое человеком. */
data class UserRule(
    val pattern: String,
    val action: RuleAction,
    val enabled: Boolean = true
)

object Patterns {

    private val IPV4_CIDR = Regex("""^\d{1,3}(\.\d{1,3}){3}(/\d{1,2})?$""")
    private val IPV6_CIDR = Regex("""^[0-9a-fA-F:]+(/\d{1,3})?$""")
    private val PORT_ONLY = Regex("""^\d{1,5}$""")

    /** Похоже на диапазон адресов: тогда «/24» — это маска, а не путь. */
    private fun looksLikeCidr(s: String): Boolean =
        IPV4_CIDR.matches(s) || (s.contains(':') && IPV6_CIDR.matches(s))

    /**
     * Понимает, что человек ввёл.
     *
     * Принимает и полную ссылку, и домен, и адрес, и порт — из ссылки
     * берётся только имя узла: человек копирует из адресной строки браузера
     * вместе с https:// и хвостом, и это нормально.
     */
    fun understand(raw: String): Understood {
        var s = raw.trim().lowercase()

        // Звёздочку и точку в начале запоминаем: «*.local» — это домен
        // с поддоменами, даже если после очистки точки внутри не осталось.
        val explicitDomain = s.startsWith("*.") || s.startsWith(".")

        if (s.contains("://")) {
            // из ссылки оставляем только узел
            s = s.substringAfter("://").substringBefore('/').substringBefore('?').substringBefore('#')
        } else if (!looksLikeCidr(s)) {
            // у обычного ввода отрезаем путь; у диапазона адресов — нельзя,
            // иначе 10.8.0.0/24 молча превратится в один адрес 10.8.0.0/32
            s = s.substringBefore('/').substringBefore('?').substringBefore('#')
        }

        // хвост вида :443 у домена отрезаем, но только если это не голый порт
        if (s.count { it == ':' } == 1 && !s.startsWith("[")) {
            val maybePort = s.substringAfterLast(':')
            if (PORT_ONLY.matches(maybePort) && s.substringBeforeLast(':').isNotEmpty()) {
                s = s.substringBeforeLast(':')
            }
        }
        s = s.removePrefix("*.").removePrefix(".").trim()

        if (explicitDomain && s.isNotEmpty() && !looksLikeCidr(s)) {
            return Understood(PatternKind.DOMAIN_SUFFIX, s, Meaning.DOMAIN, s)
        }

        return when {
            s.isEmpty() ->
                Understood(PatternKind.DOMAIN_SUFFIX, "", Meaning.EMPTY, "")

            PORT_ONLY.matches(s) && s.toIntOrNull()?.let { it in 1..65535 } == true ->
                Understood(PatternKind.PORT, s, Meaning.PORT, s)

            IPV4_CIDR.matches(s) ->
                if (s.contains('/')) Understood(PatternKind.IP_CIDR, s, Meaning.IPV4_RANGE, s)
                else Understood(PatternKind.IP_CIDR, "$s/32", Meaning.IPV4_ONE, s)

            s.contains(':') && IPV6_CIDR.matches(s) -> {
                val withMask = if (s.contains('/')) s else "$s/128"
                Understood(PatternKind.IP_CIDR, withMask, Meaning.IPV6, s)
            }

            s.contains('.') ->
                Understood(PatternKind.DOMAIN_SUFFIX, s, Meaning.DOMAIN, s)

            else ->
                Understood(PatternKind.DOMAIN_KEYWORD, s, Meaning.KEYWORD, s)
        }
    }
}

/**
 * Готовый набор правил, включаемый тумблером. Название и пояснение
 * берутся из строковых ресурсов по ключу (RulesActivity): здесь только то,
 * что попадает в конфигурацию.
 */
data class RuleModule(
    val key: String,
    val action: RuleAction,
    val suffixes: List<String> = emptyList(),
    val domains: List<String> = emptyList(),
    /** Распознавание по содержимому пакетов: сейчас только bittorrent. */
    val protocols: List<String> = emptyList(),
    val defaultOn: Boolean,
    /** Без него ломается что-то важное — в списке помечается «обязательно включить». */
    val required: Boolean = false
)

object RuleModules {

    val ALL: List<RuleModule> = listOf(
        RuleModule(
            key = "blockTrackers",
            action = RuleAction.REJECT,
            domains = RuleLists.TRACKERS,
            defaultOn = true
        ),
        RuleModule(
            key = "ruDirect",
            action = RuleAction.DIRECT,
            suffixes = RuleLists.RU_SUFFIX,
            domains = RuleLists.RU_DIRECT,
            defaultOn = true
        ),
        RuleModule(
            key = "kodikDirect",
            action = RuleAction.DIRECT,
            domains = RuleLists.KODIK,
            defaultOn = true
        ),
        RuleModule(
            key = "torrentDirect",
            action = RuleAction.DIRECT,
            protocols = listOf("bittorrent"),
            defaultOn = false
        ),
        RuleModule(
            key = "appleDirect",
            action = RuleAction.DIRECT,
            domains = RuleLists.APPLE,
            defaultOn = true,
            required = true
        )
    )
}
