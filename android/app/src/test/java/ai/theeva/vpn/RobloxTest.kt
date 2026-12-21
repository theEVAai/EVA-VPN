package ai.theeva.vpn

import ai.theeva.vpn.core.ConfigBuilder
import ai.theeva.vpn.core.Profile
import ai.theeva.vpn.core.Roblox
import ai.theeva.vpn.core.RuleAction
import ai.theeva.vpn.core.UserRule
import ai.theeva.vpn.core.Watch
import org.json.JSONObject
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Roblox не должен выйти в сеть мимо сервера — что бы ни стояло в настройках. */
class RobloxTest {

    private val link = "vless://00000000-0000-0000-0000-000000000000@1.2.3.4:443?security=tls&sni=example.com&type=tcp#Test"
    private val key = Profile(id = "a", type = "vless", name = "A", server = "1.2.3.4", port = 443, link = link)

    private fun rules(o: ConfigBuilder.Options): List<JSONObject> {
        val r = JSONObject(ConfigBuilder.buildJson(key, o)).getJSONObject("route").getJSONArray("rules")
        return (0 until r.length()).map { r.getJSONObject(it) }
    }

    @Test
    fun `правила Roblox стоят раньше любого «напрямую»`() {
        val o = ConfigBuilder.Options(
            robloxGuard = true,
            userRules = listOf(UserRule("roblox.com", RuleAction.DIRECT), UserRule("128.116.0.0/17", RuleAction.DIRECT))
        )
        val json = ConfigBuilder.buildJson(key, o)
        File("build/configs").mkdirs()
        File("build/configs/roblox.json").writeText(json)

        val all = rules(o)
        val last = all.indexOfLast { it.optString("outbound") == ConfigBuilder.ROBLOX_OUTBOUND }
        val direct = all.indexOfFirst { it.optString("outbound") == "direct" }
        assertEquals(3, all.count { it.optString("outbound") == ConfigBuilder.ROBLOX_OUTBOUND })
        assertTrue(last < direct, "Roblox на $last, «напрямую» на $direct")

        val dns = JSONObject(json).getJSONObject("dns").getJSONArray("rules").getJSONObject(0)
        assertEquals("dns-remote", dns.getString("server"))
        assertTrue(dns.getJSONArray("domain_suffix").toString().contains("roblox.com"))
    }

    @Test
    fun `выход Roblox начинает закрытым и рвёт соединения при закрытии`() {
        val out = JSONObject(ConfigBuilder.buildJson(key, ConfigBuilder.Options(robloxGuard = true))).getJSONArray("outbounds")
        val selector = (0 until out.length()).map { out.getJSONObject(it) }
            .single { it.getString("tag") == ConfigBuilder.ROBLOX_OUTBOUND }
        assertEquals(ConfigBuilder.ROBLOX_HOLD, selector.getString("default"))
        assertEquals("[\"${ConfigBuilder.ROBLOX_HOLD}\",\"proxy\"]", selector.getJSONArray("outbounds").toString())
        assertTrue(selector.getBoolean("interrupt_exist_connections"))
    }

    @Test
    fun `запрет Roblox от человека главнее`() {
        val all = rules(ConfigBuilder.Options(robloxGuard = true, userRules = listOf(UserRule("roblox.com", RuleAction.REJECT))))
        val reject = all.indexOfFirst { it.optString("action") == "reject" }
        assertTrue(reject in 0 until all.indexOfFirst { it.optString("outbound") == ConfigBuilder.ROBLOX_OUTBOUND })
    }

    @Test
    fun `без защиты следов Roblox в конфигурации нет`() {
        assertTrue(!ConfigBuilder.buildJson(key).contains("roblox"))
    }

    @Test
    fun `исключить Roblox из VPN списком приложений нельзя`() {
        assertEquals(listOf("ru.bank"), Roblox.splitExclude(listOf("ru.bank", "com.roblox.client")))
        assertEquals(
            listOf("org.browser", "com.roblox.client"),
            Roblox.splitInclude(listOf("org.browser"), listOf("com.roblox.client"))
        )
    }

    @Test
    fun `страна читается из ответа, а чужая страница страной не считается`() {
        assertEquals("DE", Roblox.countryOf("fl=1\nip=1.2.3.4\nloc=DE\ntls=TLSv1.3\n"))
        assertEquals(null, Roblox.countryOf("<html>loc=RU</html>"))
    }

    @Test
    fun `уходим на следующий живой, недавно умерших не пробуем`() {
        fun p(id: String, type: String = "vless") = key.copy(id = id, type = type)
        val all = listOf(p("a"), p("h", "hysteria2"), p("b"), p("c"))
        assertEquals(listOf("c", "a", "h"), Watch.candidates(all, "b", emptyMap(), 0).map { it.id })
        assertEquals(listOf("a", "h"), Watch.candidates(all, "b", mapOf("c" to 100L), 50).map { it.id })
        assertEquals(listOf("c", "a", "h"), Watch.candidates(all, "b", mapOf("c" to 100L), 100).map { it.id })
    }
}
