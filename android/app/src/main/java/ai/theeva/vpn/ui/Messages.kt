package ai.theeva.vpn.ui

import ai.theeva.vpn.R
import ai.theeva.vpn.core.Failure
import ai.theeva.vpn.core.Meaning
import ai.theeva.vpn.core.Reason
import ai.theeva.vpn.core.RuleAction
import ai.theeva.vpn.core.Understood
import android.content.Context
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Слова для того, что core/ сообщает причинами и числами.
 *
 * Единственное место, где причина ошибки становится фразой на языке
 * телефона. Логика в core/ языка не знает и знать не должна: её проверки
 * идут на JVM без Android, где строковых ресурсов нет.
 */
object Messages {

    /** Текст ошибки для человека. Чужие исключения — их собственным текстом. */
    fun of(ctx: Context, e: Throwable): String {
        if (e !is Failure) return e.message ?: ctx.getString(R.string.error_unknown)
        val d = e.detail
        return when (e.reason) {
            Reason.KEY_UNRECOGNIZED -> ctx.getString(R.string.keys_bad)
            Reason.KEY_TCP_HEADER -> ctx.getString(R.string.error_key_tcp_header)
            Reason.KEY_TRANSPORT -> ctx.getString(R.string.error_key_transport)
            Reason.KEY_SECURITY -> ctx.getString(R.string.error_key_security)
            Reason.KEY_VLESS_ENCRYPTION -> ctx.getString(R.string.error_key_vless_encryption)
            Reason.KEY_BROKEN -> ctx.getString(R.string.error_key_broken, d)
            Reason.KEY_TYPE -> ctx.getString(R.string.error_key_type, d)
            Reason.DNS_BAD_URL -> ctx.getString(R.string.error_dns_bad_url)
            Reason.SUB_HTTP -> ctx.getString(R.string.error_sub_http, d)
            Reason.SUB_EMPTY -> ctx.getString(R.string.error_sub_empty)
            Reason.NETWORK -> ctx.getString(R.string.error_network)
            Reason.SITE_HTTP -> ctx.getString(R.string.error_site_http, d)
            Reason.SITE_CODE -> siteText(ctx, d)
            Reason.SITE_NO_SESSION -> ctx.getString(R.string.error_site_no_session)
            Reason.SITE_NO_SUBSCRIPTION -> ctx.getString(R.string.error_site_no_subscription)
            Reason.TOTP_REQUIRED -> ctx.getString(R.string.error_totp_required)
            Reason.TOTP_BAD_CODE -> ctx.getString(R.string.error_totp_bad_code)
            Reason.LINK_REJECTED -> ctx.getString(R.string.error_link_rejected)
            Reason.LINK_EXPIRED -> ctx.getString(R.string.error_link_expired)
            Reason.UNAUTHORIZED -> ctx.getString(R.string.error_unauthorized)
            Reason.NO_PLAN -> ctx.getString(R.string.error_no_plan)
            Reason.EMAIL_NOT_VERIFIED -> ctx.getString(R.string.error_email_not_verified)
            Reason.NO_BALANCE -> ctx.getString(R.string.error_no_balance)
            Reason.NO_SERVERS -> ctx.getString(R.string.error_no_servers)
            Reason.PANEL_UNAVAILABLE -> ctx.getString(R.string.error_panel_unavailable)
            Reason.RATE_LIMITED -> ctx.getString(R.string.error_rate_limited)
            Reason.UPDATE_HTTP -> ctx.getString(R.string.error_update_http, d)
            Reason.DOWNLOAD_HTTP -> ctx.getString(R.string.error_download_http, d)
            Reason.DOWNLOAD_CORRUPT -> ctx.getString(R.string.error_download_corrupt)
        }
    }

    /**
     * Ответ сайта, у которого нет кода. Вход по паролю отвечает фразой сразу
     * на двух языках через « / » — берём половину по языку экрана (по
     * ресурсам, а не по локали: на немецком телефоне экран русский, значит
     * и фраза должна быть русской). Голый
     * код вида BUSY показываем как есть: так его хотя бы можно назвать
     * поддержке.
     */
    private fun siteText(ctx: Context, text: String): String {
        val halves = text.split(" / ", limit = 2)
        if (halves.size == 2) {
            return if (ctx.getString(R.string.ui_language) == "ru") halves[0] else halves[1]
        }
        return ctx.getString(R.string.error_site_code, text)
    }

    /* ------------------------------------------------------------------ */
    /* Даты сайта                                                          */
    /* ------------------------------------------------------------------ */

    /**
     * Сайт отдаёт даты в ISO-8601 по UTC. java.time появился только в
     * Android 8, а приложение ставится с шестого — поэтому разбор старым
     * SimpleDateFormat по первым 19 знакам (без долей секунды и «Z»).
     */
    private fun parse(iso: String): Date? = try {
        SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }.parse(iso.take(19))
    } catch (e: Exception) {
        null
    }

    fun date(iso: String): String =
        parse(iso)?.let { DateFormat.getDateInstance(DateFormat.MEDIUM).format(it) } ?: iso.take(10)

    fun dateTime(iso: String): String =
        parse(iso)?.let { DateFormat.getDateTimeInstance(DateFormat.SHORT, DateFormat.SHORT).format(it) }
            ?: iso.take(16).replace('T', ' ')

    /* ------------------------------------------------------------------ */
    /* Правила                                                             */
    /* ------------------------------------------------------------------ */

    fun action(ctx: Context, action: RuleAction): String = ctx.getString(
        when (action) {
            RuleAction.PROXY -> R.string.rule_action_proxy
            RuleAction.DIRECT -> R.string.rule_action_direct
            RuleAction.REJECT -> R.string.rule_action_reject
        }
    )

    /** Что приложение поняло из ввода — показывается под полем. */
    fun meaning(ctx: Context, u: Understood): String = when (u.meaning) {
        Meaning.EMPTY -> ctx.getString(R.string.rule_meaning_empty)
        Meaning.DOMAIN -> ctx.getString(R.string.rule_meaning_domain, u.shown)
        Meaning.PORT -> ctx.getString(R.string.rule_meaning_port, u.shown)
        Meaning.IPV4_ONE -> ctx.getString(R.string.rule_meaning_ipv4_one, u.shown)
        Meaning.IPV4_RANGE -> ctx.getString(R.string.rule_meaning_ipv4_range, u.shown)
        Meaning.IPV6 -> ctx.getString(R.string.rule_meaning_ipv6, u.shown)
        Meaning.KEYWORD -> ctx.getString(R.string.rule_meaning_keyword, u.shown)
    }

    /**
     * Название и пояснение готового набора. Ключ, которого здесь нет,
     * показывается как есть: новый набор, добавленный в Rules.kt без
     * строк, будет заметен сразу, а не пустой строкой.
     */
    fun module(ctx: Context, key: String): Pair<String, String> = when (key) {
        "blockTrackers" -> R.string.module_trackers_title to R.string.module_trackers_hint
        "ruDirect" -> R.string.module_ru_title to R.string.module_ru_hint
        "kodikDirect" -> R.string.module_kodik_title to R.string.module_kodik_hint
        "torrentDirect" -> R.string.module_torrent_title to R.string.module_torrent_hint
        "appleDirect" -> R.string.module_apple_title to R.string.module_apple_hint
        else -> null
    }?.let { (title, hint) -> ctx.getString(title) to ctx.getString(hint) } ?: (key to "")
}
