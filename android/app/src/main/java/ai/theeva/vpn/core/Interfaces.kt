package ai.theeva.vpn.core

/**
 * Приведение сетевых данных телефона к виду, который понимает ядро.
 *
 * Вынесено из службы отдельно и нарочно без единого обращения к Android:
 * здесь была ошибка, стоившая нескольких дней, и ловиться она обязана на
 * обычных проверках, а не на чужом телефоне.
 *
 * Суть ошибки: ядро разбирает адрес интерфейса как netip.MustParsePrefix
 * (experimental/libbox/service.go). Этот разбор ПАДАЕТ на всём, что не
 * является чистым «адрес/длина», и зону вида %wlan0 он не принимает. А у
 * любого телефона есть адрес IPv6 канального уровня ровно с такой зоной.
 * Из-за одного такого адреса весь список интерфейсов до ядра не доходил,
 * и дальше рушилось всё: selectInterfaces не находил ни одного интерфейса,
 * каждый UDP-запрос отвечал «no available network interface», DNS не решал
 * ни одного имени — а человек видел вечно грузящуюся страницу.
 */
object Interfaces {

    /* Биты IFF_* из заголовков Linux: ядро ждёт именно их. */
    const val IFF_UP = 0x1
    const val IFF_BROADCAST = 0x2
    const val IFF_LOOPBACK = 0x8
    const val IFF_POINTOPOINT = 0x10
    const val IFF_RUNNING = 0x40
    const val IFF_MULTICAST = 0x1000

    /**
     * Строка «адрес/длина» в том виде, в каком её принимает ядро,
     * или null, если адреса нет.
     */
    fun prefix(hostAddress: String?, prefixLength: Int): String? {
        if (hostAddress.isNullOrEmpty()) return null
        // отбрасываем зону: fe80::1%wlan0 -> fe80::1
        val clean = hostAddress.substringBefore('%').trim()
        if (clean.isEmpty()) return null
        if (prefixLength < 0) return null
        return "$clean/$prefixLength"
    }

    /** Адрес сервера имён без зоны. */
    fun dnsServer(hostAddress: String?): String? {
        if (hostAddress.isNullOrEmpty()) return null
        val clean = hostAddress.substringBefore('%').trim()
        return clean.ifEmpty { null }
    }

    /**
     * Флаги интерфейса. Минимум — «поднят и работает»: без этого ядро
     * считает интерфейс непригодным и не выбирает его.
     */
    fun flags(loopback: Boolean, pointToPoint: Boolean, multicast: Boolean): Int {
        var value = IFF_UP or IFF_RUNNING
        if (loopback) value = value or IFF_LOOPBACK
        if (pointToPoint) value = value or IFF_POINTOPOINT
        if (multicast) value = value or IFF_MULTICAST
        return value
    }
}
