import Foundation

enum Subscription {
    private static let maximumBytes = 2 * 1024 * 1024

    static func fetch(_ input: String) async throws -> [Profile] {
        guard let url = URL(string: input), url.scheme?.lowercased() == "https",
              url.host != nil, url.user == nil, url.password == nil else {
            throw ParseError(message: L10n.t("Для подписки нужен HTTPS-адрес без логина и пароля в адресе.", "A subscription needs an HTTPS address without a login or password in it."))
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 30
        configuration.timeoutIntervalForResource = 120
        configuration.httpShouldSetCookies = false
        let session = URLSession(configuration: configuration, delegate: SecureRedirects(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: url)
        request.setValue("EVA VPN", forHTTPHeaderField: "User-Agent")
        request.setValue("text/plain, */*", forHTTPHeaderField: "Accept")
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw ParseError(message: L10n.t("Сервер не отдал подписку. Проверьте срок действия ссылки.", "The server did not return the subscription. Check that the link is still valid."))
        }
        if response.expectedContentLength > Int64(maximumBytes) {
            throw ParseError(message: L10n.t("Подписка превышает 2 МБ.", "The subscription is larger than 2 MB."))
        }
        var data = Data()
        for try await byte in bytes {
            if data.count >= maximumBytes { throw ParseError(message: L10n.t("Подписка превышает 2 МБ.", "The subscription is larger than 2 MB.")) }
            data.append(byte)
        }
        guard let body = String(data: data, encoding: .utf8) else {
            throw ParseError(message: L10n.t("Подписка должна содержать текст UTF-8.", "The subscription must be UTF-8 text."))
        }
        let profiles = try Keys.parseMany(body)
        if profiles.isEmpty { throw ParseError(message: L10n.t("В подписке нет совместимых ключей.", "The subscription has no compatible keys.")) }
        return profiles
    }

    /// Перечитывает все HTTPS-подписки. Упавшая подписка оставляет прежние
    /// ключи: сервер подписок мог моргнуть, и терять из-за этого рабочие
    /// ключи хуже, чем день посидеть на старых.
    @discardableResult
    static func refreshAll(_ store: Store) async -> (updated: Int, failed: Int) {
        let sources = Set(store.profiles.map(\.source).filter { $0.hasPrefix("sub:https://") })
        var updated = 0
        var failed = 0
        for source in sources {
            do {
                let incoming = try await fetch(String(source.dropFirst(4)))
                store.replaceSubscription(source, incoming: incoming)
                updated += 1
            } catch {
                failed += 1
            }
        }
        return (updated, failed)
    }
}

private final class SecureRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        let url = request.url
        completionHandler(url?.scheme?.lowercased() == "https" && url?.user == nil && url?.password == nil ? request : nil)
    }
}
