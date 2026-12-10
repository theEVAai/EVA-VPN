package ai.theeva.vpn

import ai.theeva.vpn.core.Subscription
import ai.theeva.vpn.core.Updater
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Проверки двух мест, где ошибка не видна глазами.
 *
 * Разбор подписки: именно на нём споткнулась первая сборка — приложение
 * честно отвечало «не похоже на ключ» на нормальную ссылку.
 *
 * Сравнение версий: здесь ошибка выглядит ещё хуже — приложение молча
 * предложит поставить версию старее текущей, и человек согласится.
 */
class UpdateTest {

    /* ---------------- подписка ---------------- */

    @Test
    fun `ссылка на подписку опознаётся`() {
        assertTrue(Subscription.looksLikeSubscription("https://vpn.theeva.ai/sub/abc"))
        assertTrue(Subscription.looksLikeSubscription("  http://example.com/s  "))
    }

    @Test
    fun `ключ подпиской не считается`() {
        assertFalse(Subscription.looksLikeSubscription("vless://uuid@1.2.3.4:443?type=tcp"))
        assertFalse(Subscription.looksLikeSubscription("ss://YWVzOjEyMw@1.2.3.4:8388"))
        // несколько строк — это уже список ключей, а не адрес
        assertFalse(Subscription.looksLikeSubscription("https://a/b\nhttps://c/d"))
        assertFalse(Subscription.looksLikeSubscription(""))
    }

    /* ---------------- версии ---------------- */

    @Test
    fun `номер версии вынимается из тега`() {
        assertEquals(listOf(0, 4, 0), Updater.parseVersion("v0.4.0"))
        assertEquals(listOf(1, 12, 3), Updater.parseVersion("1.12.3"))
        assertEquals(listOf(0, 4, 0), Updater.parseVersion("EVA VPN 0.4.0 (android)"))
        assertNull(Updater.parseVersion("latest"))
        assertNull(Updater.parseVersion(null))
    }

    @Test
    fun `версии сравниваются числами, а не строками`() {
        // строковое сравнение считает, что "0.10.0" меньше "0.9.0",
        // и увело бы всех обратно на старую сборку
        val ten = Updater.parseVersion("0.10.0")!!
        val nine = Updater.parseVersion("0.9.0")!!
        assertTrue(bigger(ten, nine))
        assertFalse(bigger(nine, ten))

        val same = Updater.parseVersion("0.4.0")!!
        assertFalse(bigger(same, Updater.parseVersion("0.4.0")!!))
        assertTrue(bigger(Updater.parseVersion("0.4.1")!!, same))
    }

    /** Повторяет сравнение из Updater: сам метод закрытый. */
    private fun bigger(a: List<Int>, b: List<Int>): Boolean {
        for (i in 0 until maxOf(a.size, b.size)) {
            val x = a.getOrElse(i) { 0 }
            val y = b.getOrElse(i) { 0 }
            if (x != y) return x > y
        }
        return false
    }
}
