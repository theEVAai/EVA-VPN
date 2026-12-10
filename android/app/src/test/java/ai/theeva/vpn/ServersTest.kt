package ai.theeva.vpn

import ai.theeva.vpn.core.Profile
import ai.theeva.vpn.core.Servers
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Выбор сервера на главном экране: подписи и место резервов.
 *
 * Имена берутся ровно в том виде, в каком их пишет сайт в подписке
 * (app/sub/[subId]/route.ts: keyName и «Резерв N»).
 */
class ServersTest {

    private fun key(name: String) = Profile(id = name, type = "vless", name = name, server = "a.com", port = 443)

    @Test
    fun `страна и назначение разделяются`() {
        assertEquals(Servers.Label("🇳🇱 Амстердам", "Работа"), Servers.label("🇳🇱 Амстердам · Работа"))
        // на телефоне сайт пишет только страну
        assertEquals(Servers.Label("🇩🇪 Франкфурт", ""), Servers.label("🇩🇪 Франкфурт"))
        // ключ, добавленный руками, может называться как угодно
        assertEquals(Servers.Label("my server", ""), Servers.label("my server"))
    }

    @Test
    fun `резервы уходят вниз, порядок подписки сохраняется`() {
        val list = listOf(
            key("🇳🇱 Амстердам"),
            key("Резерв 1"),
            key("🇫🇮 Хельсинки"),
            key("Reserve Poland"),
            key("🇩🇪 Франкфурт")
        )
        val (main, reserve) = Servers.split(list)
        assertEquals(listOf("🇳🇱 Амстердам", "🇫🇮 Хельсинки", "🇩🇪 Франкфурт"), main.map { it.name })
        assertEquals(listOf("Резерв 1", "Reserve Poland"), reserve.map { it.name })
    }
}
