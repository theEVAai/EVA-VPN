package ai.theeva.vpn

import ai.theeva.vpn.core.Interfaces
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Проверки того, как мы описываем ядру сеть телефона.
 *
 * Этот файл появился после поломки, из-за которой не работало ничего:
 * адрес IPv6 канального уровня уходил в ядро вместе с зоной (fe80::1%wlan0),
 * а ядро разбирает адреса через netip.MustParsePrefix — тот падает на любой
 * строке, которую не понял. Список интерфейсов до ядра не доходил, и дальше
 * каждый UDP-запрос отвечал «no available network interface»: DNS не решал
 * ни одного имени, а страница грузилась вечно при поднятом туннеле.
 *
 * Формат строки проверяется здесь ровно по правилам netip.ParsePrefix.
 */
class InterfacesTest {

    @Test
    fun `зона у адреса IPv6 отбрасывается`() {
        // из-за этой строки всё и падало
        assertEquals("fe80::1/64", Interfaces.prefix("fe80::1%wlan0", 64))
        assertEquals("fe80::abcd:1234/64", Interfaces.prefix("fe80::abcd:1234%rmnet0", 64))
    }

    @Test
    fun `обычные адреса не портятся`() {
        assertEquals("192.168.1.5/24", Interfaces.prefix("192.168.1.5", 24))
        assertEquals("2a00:1450::1/128", Interfaces.prefix("2a00:1450::1", 128))
        assertEquals("10.0.0.1/8", Interfaces.prefix("10.0.0.1", 8))
    }

    @Test
    fun `мусор не отдаём`() {
        assertNull(Interfaces.prefix(null, 24))
        assertNull(Interfaces.prefix("", 24))
        assertNull(Interfaces.prefix("%wlan0", 64))
        assertNull(Interfaces.prefix("192.168.1.5", -1))
    }

    @Test
    fun `каждая строка разбирается как адрес с длиной`() {
        // Повторяем правило ядра: ровно одна косая черта, слева адрес без
        // зоны, справа число. Если это перестанет выполняться — ядро не
        // просто откажет, а уронит разбор всего списка.
        val samples = listOf(
            "fe80::1%wlan0" to 64,
            "192.168.0.100" to 24,
            "2a02:6b8::feed:0ff" to 128
        )
        for ((host, length) in samples) {
            val value = Interfaces.prefix(host, length)!!
            val parts = value.split("/")
            assertEquals(2, parts.size, "ожидалось «адрес/длина», получено $value")
            assertTrue(!parts[0].contains('%'), "зона осталась в $value")
            assertTrue(parts[0].isNotEmpty(), "пустой адрес в $value")
            assertEquals(length, parts[1].toInt())
        }
    }

    @Test
    fun `адрес сервера имён тоже без зоны`() {
        assertEquals("fe80::1", Interfaces.dnsServer("fe80::1%wlan0"))
        assertEquals("8.8.8.8", Interfaces.dnsServer("8.8.8.8"))
        assertNull(Interfaces.dnsServer(null))
    }

    @Test
    fun `интерфейс по умолчанию поднят и работает`() {
        // Без этих битов ядро считает интерфейс непригодным и не выбирает его
        val flags = Interfaces.flags(loopback = false, pointToPoint = false, multicast = true)
        assertTrue(flags and Interfaces.IFF_UP != 0, "не выставлен IFF_UP")
        assertTrue(flags and Interfaces.IFF_RUNNING != 0, "не выставлен IFF_RUNNING")
        assertTrue(flags and Interfaces.IFF_MULTICAST != 0)
        assertTrue(flags and Interfaces.IFF_LOOPBACK == 0)
    }
}
