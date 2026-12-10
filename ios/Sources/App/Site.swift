import Foundation
import Security

/// Личный кабинет внутри приложения: вход, баланс, ключи, поддержка.
///
/// Сайт выдаёт обычную сессионную куку `session` — ту же, что браузеру,
/// поэтому отдельного API для приложения нет: те же ручки, что у кабинета,
/// и та же схема, что у клиентов для Android (core/Site.kt) и компьютера
/// (src/main/site.js). Куку храним сами, а не в HTTPCookieStorage: она
/// фактически пароль от кабинета, и место ей в связке ключей, а не в
/// общем хранилище кук, которое переживает удаление аккаунта из приложения.
@MainActor
final class Site {

    static let shared = Site()

    private let session: URLSession
    private(set) var cookie: String?

    var authorized: Bool { cookie != nil }

    private init() {
        let configuration = URLSessionConfiguration.ephemeral
        // Куку ставим и забираем руками: системное хранилище отправило бы её
        // и туда, куда мы не просили, и запомнило бы мимо связки ключей.
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 120
        session = URLSession(configuration: configuration, delegate: SameHostRedirects(), delegateQueue: nil)
        cookie = SessionKeychain.read()
    }

    /* ------------------------------------------------------------------ */
    /* Ответы сайта                                                        */
    /* ------------------------------------------------------------------ */

    /// Все поля необязательные: сайт меняется чаще приложения, и новое или
    /// пропавшее поле не должно превращать весь кабинет в ошибку.
    struct Me: Decodable {
        let displayName: String?
        let balanceRub: Double?
        let daysLeft: Double?
        let daysUnlimited: Bool?
        let expiresAt: String?
        let hasActivePlan: Bool?
        let isLoyal: Bool?
        let plan: Plan?
        let authMethods: [AuthMethod]?

        struct Plan: Decodable {
            let code: String?
            let nameRu: String?
            let priceRub: Double?
        }

        struct AuthMethod: Decodable {
            let provider: String?
            let uid: String?
        }

        var email: String? {
            authMethods?.first { $0.provider == "EMAIL" }?.uid
        }
    }

    struct Issued: Decodable {
        let stableUrl: String?
        let subscriptionUrl: String?
        let connectionUrl: String?
        let server: Server?

        struct Server: Decodable {
            let cityName: String?
            let flagEmoji: String?
        }
    }

    struct Announcement: Decodable, Identifiable {
        let id: String
        let title: String
        let body: String
    }

    private struct AnnouncementBox: Decodable {
        let announcement: Announcement?
    }

    struct Loyalty: Decodable {
        let signupsAfterMe: Int?
        let required: Int?
        let discountActive: Bool?
        let eligible: Bool?
    }

    struct SupportMessage: Decodable, Identifiable {
        let id: String
        let sender: String
        let body: String
        let hasImage: Bool?
        let createdAt: String?

        var fromUser: Bool { sender == "USER" }
    }

    private struct SupportThread: Decodable {
        let messages: [SupportMessage]
    }

    private struct SupportSent: Decodable {
        let message: SupportMessage
    }

    struct LinkStart: Decodable {
        let code: String
        let pollToken: String
        let url: String?
        let expiresInSec: Int?
    }

    private struct LinkPoll: Decodable {
        let status: String?
    }

    enum PollStatus {
        case pending, approved, rejected, expired
    }

    private struct ErrorBody: Decodable {
        let error: String?
    }

    /* ------------------------------------------------------------------ */
    /* Вход                                                                */
    /* ------------------------------------------------------------------ */

    /// Код второго фактора передаётся только теми, у кого он включён: сайт
    /// сам ответит TOTP_REQUIRED, и форма покажет поле для кода.
    func login(email: String, password: String, code: String?) async throws {
        var body = ["email": email.trimmingCharacters(in: .whitespacesAndNewlines), "password": password]
        if let code, !code.isEmpty { body["code"] = code.trimmingCharacters(in: .whitespaces) }
        _ = try await request("/api/auth/login", method: "POST", body: body)
        guard authorized else { throw SiteError(code: "NO_SESSION") }
    }

    /// Вход «через сайт» — для тех, у кого нет пароля (Telegram, Google).
    /// Платформа MOBILE: на странице подтверждения человек видит, что
    /// просится телефон, а не компьютер.
    func linkStart(device: String) async throws -> LinkStart {
        let data = try await request("/api/app/link", method: "POST",
                                     body: ["device": device, "platform": "MOBILE"])
        return try decode(LinkStart.self, data)
    }

    /// Подтверждённая заявка отдаётся сайтом один раз, вместе с кукой —
    /// её ловит request(). APPROVED без куки значит, что вход потерян.
    func linkPoll(_ pollToken: String) async throws -> PollStatus {
        let data = try await request("/api/app/link/poll", method: "POST", body: ["pollToken": pollToken])
        let status = (try? JSONDecoder().decode(LinkPoll.self, from: data))?.status ?? ""
        switch status {
        case "PENDING": return .pending
        case "APPROVED":
            guard authorized else { throw SiteError(code: "NO_SESSION") }
            return .approved
        case "REJECTED": return .rejected
        default: return .expired
        }
    }

    /// Выход забывает куку в любом случае: сессия могла уже протухнуть,
    /// и ошибка сайта не повод держать человека в аккаунте.
    func logout() async {
        _ = try? await request("/api/auth/logout", method: "POST", body: [:])
        setCookie(nil)
    }

    /* ------------------------------------------------------------------ */
    /* Кабинет                                                             */
    /* ------------------------------------------------------------------ */

    /// Заодно продлевает сессию: сайт обновляет куку на /api/me, если ей
    /// больше недели, иначе через 30 дней приложение молча выходило бы.
    func me() async throws -> Me {
        let data = try await request("/api/me")
        return try decode(Me.self, data)
    }

    /// Ключи телефона. Платформа именно MOBILE: телефону сайт отдаёт каскад,
    /// который переживает ограничения сети лучше прямого выхода.
    ///
    /// Первая выдача создаёт клиента в панели и перезапускает ядро сервера —
    /// прокси перед сайтом успевает ответить 502 раньше сайта, хотя работа
    /// доходит до конца. Поэтому один повтор через несколько секунд, как на
    /// компьютере.
    func keys() async throws -> Issued {
        let path = "/api/keys?platform=MOBILE"
        let data: Data
        do {
            data = try await request(path, timeout: 90)
        } catch let error as SiteError where ["502", "504", "NETWORK"].contains(error.code) {
            try await Task.sleep(nanoseconds: 4_000_000_000)
            data = try await request(path, timeout: 90)
        }
        return try decode(Issued.self, data)
    }

    /// Новость — украшение кабинета: её сбой не повод показывать ошибку.
    func announcement() async -> Announcement? {
        guard let data = try? await request("/api/announcements") else { return nil }
        return (try? JSONDecoder().decode(AnnouncementBox.self, from: data))?.announcement
    }

    func markAnnouncementRead() async {
        _ = try? await request("/api/announcements", method: "POST", body: [:])
    }

    func loyalty() async -> Loyalty? {
        guard let data = try? await request("/api/loyalty/progress") else { return nil }
        return try? JSONDecoder().decode(Loyalty.self, from: data)
    }

    /// Переписка с поддержкой — та же лента, что в кабинете на сайте.
    func support() async throws -> [SupportMessage] {
        let data = try await request("/api/support")
        return try decode(SupportThread.self, data).messages
    }

    func supportSend(_ text: String) async throws -> SupportMessage {
        let body = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(2000))
        let data = try await request("/api/support", method: "POST", body: ["body": body])
        return try decode(SupportSent.self, data).message
    }

    /* ------------------------------------------------------------------ */
    /* Сеть                                                                */
    /* ------------------------------------------------------------------ */

    private func request(_ path: String, method: String = "GET",
                         body: [String: String]? = nil, timeout: TimeInterval = 20) async throws -> Data {
        guard let url = URL(string: SiteAddress.baseString + path) else { throw SiteError(code: "BAD_REQUEST") }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = timeout
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        req.setValue("EVA VPN iOS", forHTTPHeaderField: "User-Agent")
        if let cookie { req.setValue("session=" + cookie, forHTTPHeaderField: "Cookie") }
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONEncoder().encode(body)
        }

        let result: (Data, URLResponse)
        do {
            result = try await session.data(for: req)
        } catch {
            if (error as? URLError)?.code == .cancelled || error is CancellationError { throw error }
            throw SiteError(code: "NETWORK")
        }
        let (data, response) = result
        guard let http = response as? HTTPURLResponse else { throw SiteError(code: "NETWORK") }
        captureCookie(http)

        guard (200...299).contains(http.statusCode) else {
            var code = (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error ?? ""
            if code.isEmpty { code = http.statusCode == 429 ? "RATE_LIMITED" : String(http.statusCode) }
            if code == "UNAUTHORIZED" { setCookie(nil) }
            throw SiteError(code: code)
        }
        return data
    }

    /// Кука приходит обычным заголовком Set-Cookie. Пустое значение — это
    /// выход (сайт гасит куку maxAge=0), его тоже применяем.
    private func captureCookie(_ http: HTTPURLResponse) {
        var fields: [String: String] = [:]
        for (key, value) in http.allHeaderFields {
            if let key = key as? String, let value = value as? String { fields[key] = value }
        }
        let url = http.url ?? SiteAddress.base
        guard let found = HTTPCookie.cookies(withResponseHeaderFields: fields, for: url)
            .first(where: { $0.name == "session" }) else { return }
        setCookie(found.value.isEmpty ? nil : found.value)
    }

    private func setCookie(_ value: String?) {
        cookie = value
        SessionKeychain.write(value)
    }

    private func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
        do {
            return try JSONDecoder().decode(type, from: data)
        } catch {
            throw SiteError(code: "BAD_RESPONSE")
        }
    }
}

/// Адрес сайта. Вынесен из Site, потому что нужен и вне главного потока —
/// делегату переадресаций URLSession.
///
/// Новый адрес: старый vpn.theeva.ai по API продолжает отвечать, но страницы
/// с него уезжают сюда, а вход через Telegram работает только на одном
/// домене — поэтому и ручки, и страница подтверждения здесь.
enum SiteAddress {
    static let baseString = "https://panda.theeva.ai"
    static let base = URL(string: baseString)!
}

/// Ошибка сайта: код бэкенда и текст для человека.
struct SiteError: LocalizedError {
    let code: String

    var errorDescription: String? { Self.explain(code) }

    /// Коды бэкенда — человеческим языком. Незнакомый код показывается как
    /// есть: сайт иногда сам присылает готовый текст вида «рус / eng».
    static func explain(_ code: String) -> String {
        switch code {
        case "UNAUTHORIZED": return L10n.t("Сессия истекла — войдите заново", "Session expired — sign in again")
        case "NO_SESSION": return L10n.t("Сайт не выдал сессию — попробуйте ещё раз", "The site did not issue a session — try again")
        case "TOTP_REQUIRED": return L10n.t("Введите код из приложения-аутентификатора", "Enter the code from your authenticator app")
        case "TOTP_BAD_CODE": return L10n.t("Код не подошёл — попробуйте следующий", "The code did not match — try the next one")
        case "NO_PLAN": return L10n.t("На аккаунте нет активного тарифа", "There is no active plan on the account")
        case "EMAIL_NOT_VERIFIED": return L10n.t("Подтвердите почту на сайте", "Confirm your email on the site")
        case "NO_BALANCE": return L10n.t("Баланс закончился — пополните на сайте", "Balance is empty — top up on the site")
        case "NO_SERVERS": return L10n.t("Свободных серверов сейчас нет", "No free servers right now")
        case "PANEL_UNAVAILABLE": return L10n.t("Сервер выдачи ключей не отвечает", "The key server is not responding")
        case "RATE_LIMITED": return L10n.t("Слишком часто — подождите минуту", "Too many requests — wait a minute")
        case "BUSY": return L10n.t("Сайт занят — попробуйте через минуту", "The site is busy — try again in a minute")
        case "BAD_REQUEST": return L10n.t("Сайт не принял запрос", "The site rejected the request")
        case "BAD_RESPONSE": return L10n.t("Сайт ответил непонятно — обновите приложение", "Unexpected answer from the site — update the app")
        case "NETWORK": return L10n.t("Сайт недоступен — проверьте соединение", "The site is unreachable — check your connection")
        case "502", "504": return L10n.t("Сайт не ответил вовремя (\(code))", "The site did not answer in time (\(code))")
        default:
            let parts = code.components(separatedBy: " / ")
            if parts.count == 2 { return L10n.isRussian ? parts[0] : parts[1] }
            return Int(code) != nil ? L10n.t("Сайт ответил \(code)", "The site answered \(code)") : code
        }
    }
}

/// Кука сессии в связке ключей. Только приложению: расширению туннеля
/// кабинет не нужен, поэтому общая группа связки здесь не используется.
enum SessionKeychain {
    private static let service = "ai.theeva.vpn.site"
    private static let account = "session"

    private static var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    static func read() -> String? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
              let data = item as? Data,
              let value = String(data: data, encoding: .utf8),
              !value.isEmpty else { return nil }
        return value
    }

    /// AfterFirstUnlock: обновление подписки может прийти, пока экран
    /// заблокирован, а ThisDeviceOnly не даёт сессии уехать в резервную
    /// копию на другой телефон.
    static func write(_ value: String?) {
        SecItemDelete(baseQuery as CFDictionary)
        guard let value, !value.isEmpty else { return }
        var add = baseQuery
        add[kSecValueData as String] = Data(value.utf8)
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(add as CFDictionary, nil)
    }
}

/// Переадресация только в пределах адреса сайта: кука идёт в заголовке,
/// который URLSession переносит в новый запрос, и чужой хост её не получит.
private final class SameHostRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        let url = request.url
        let same = url?.scheme?.lowercased() == "https"
            && url?.host?.lowercased() == SiteAddress.base.host?.lowercased()
        completionHandler(same ? request : nil)
    }
}
