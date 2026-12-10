package ai.theeva.vpn.core

/**
 * Ошибка, которую увидит человек.
 *
 * Логика в core/ не знает языка экрана: фразы живут в строковых ресурсах,
 * а сюда кладётся только причина и, если нужно, одна подробность (код
 * ответа, тип ключа). Раньше здесь были готовые русские фразы — и на
 * телефоне с английским языком ошибки входа и разбора ключа оставались
 * русскими посреди английского экрана. Текст собирает ui/Messages.kt.
 */
class Failure(val reason: Reason, val detail: String = "") :
    Exception(if (detail.isEmpty()) reason.name else "${reason.name}: $detail")

enum class Reason {
    /* разбор ключа */
    KEY_UNRECOGNIZED,
    KEY_TCP_HEADER,
    KEY_TRANSPORT,
    KEY_SECURITY,
    KEY_VLESS_ENCRYPTION,
    /** detail — протокол: vless, vmess, ss */
    KEY_BROKEN,
    /** detail — тип ключа */
    KEY_TYPE,
    DNS_BAD_URL,

    /* подписка */
    /** detail — код ответа */
    SUB_HTTP,
    SUB_EMPTY,

    /* сайт */
    NETWORK,
    /** detail — код ответа */
    SITE_HTTP,
    /** detail — код ошибки сайта, которого приложение не знает */
    SITE_CODE,
    SITE_NO_SESSION,
    SITE_NO_SUBSCRIPTION,
    TOTP_REQUIRED,
    TOTP_BAD_CODE,
    LINK_REJECTED,
    LINK_EXPIRED,
    UNAUTHORIZED,
    NO_PLAN,
    EMAIL_NOT_VERIFIED,
    NO_BALANCE,
    NO_SERVERS,
    PANEL_UNAVAILABLE,
    RATE_LIMITED,

    /* обновление */
    /** detail — код ответа */
    UPDATE_HTTP,
    /** detail — код ответа */
    DOWNLOAD_HTTP,
    DOWNLOAD_CORRUPT
}
