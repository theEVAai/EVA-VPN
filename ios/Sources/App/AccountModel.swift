import Foundation
import UIKit

/// Состояние кабинета на весь процесс приложения.
///
/// Один объект, а не состояние экрана: вход через сайт продолжается, пока
/// человек в Safari, а главный экран должен узнать о новых ключах сразу,
/// без открытия кабинета.
@MainActor
final class AccountModel: ObservableObject {

    static let shared = AccountModel()

    @Published private(set) var loggedIn: Bool
    @Published private(set) var me: Site.Me?
    @Published private(set) var loyalty: Site.Loyalty?
    @Published private(set) var news: Site.Announcement?
    @Published private(set) var busy = false
    @Published var error: String?
    @Published var info: String?
    /// Нужен второй фактор: сайт ответил TOTP_REQUIRED на пароль.
    @Published private(set) var needsCode = false

    /// Код входа через сайт, пока ждём подтверждения; nil — не ждём.
    @Published private(set) var linkCode: String?
    @Published private(set) var linkURL: URL?

    /// Растёт после каждого изменения списка ключей отсюда: главный экран
    /// по нему перечитывает Store, который сам ни о чём не сообщает.
    @Published private(set) var keysRevision = 0

    private let site = Site.shared
    private let store = Store.shared
    private var linkTask: Task<Void, Never>?
    private var linkJob = UUID()
    private var lastSync: Date?

    private init() {
        loggedIn = Site.shared.authorized
    }

    /* ------------------------------------------------------------------ */
    /* Вход через сайт                                                     */
    /* ------------------------------------------------------------------ */

    /// Имя устройства на странице подтверждения. Настоящее имя телефона
    /// iOS 16 обычному приложению не отдаёт, поэтому модель.
    private var deviceName: String {
        "EVA VPN · " + UIDevice.current.model
    }

    func startLink() {
        cancelLink()
        error = nil
        info = nil
        let job = UUID()
        linkJob = job
        linkTask = Task { await runLink(job) }
    }

    func cancelLink() {
        linkTask?.cancel()
        linkTask = nil
        linkJob = UUID()
        linkCode = nil
        linkURL = nil
    }

    private func runLink(_ job: UUID) async {
        defer {
            // отменённый опрос просыпается позже нового — чужое не трогаем
            if linkJob == job {
                linkCode = nil
                linkURL = nil
                linkTask = nil
            }
        }
        let started: Site.LinkStart
        do {
            started = try await site.linkStart(device: deviceName)
        } catch {
            if linkJob == job { self.error = error.localizedDescription }
            return
        }
        guard linkJob == job else { return }

        let url = confirmURL(started)
        linkCode = started.code
        linkURL = url
        UIApplication.shared.open(url, options: [:], completionHandler: nil)

        let deadline = Date().addingTimeInterval(TimeInterval(started.expiresInSec ?? 600))
        while linkJob == job {
            do {
                try await Task.sleep(nanoseconds: 2_500_000_000)
            } catch {
                return
            }
            guard linkJob == job else { return }
            if Date() > deadline {
                self.error = L10n.t("Код устарел — начните вход заново", "The code expired — start again")
                return
            }
            let status: Site.PollStatus
            do {
                status = try await site.linkPoll(started.pollToken)
            } catch let failure as SiteError where failure.code == "NO_SESSION" {
                self.error = failure.localizedDescription
                return
            } catch {
                // сеть могла моргнуть, пока человек в Safari: код ещё жив,
                // опрашиваем дальше до его срока
                continue
            }
            guard linkJob == job else { return }
            switch status {
            case .pending:
                continue
            case .approved:
                await signedIn()
                return
            case .rejected:
                self.error = L10n.t("Вход отклонён на сайте", "Sign-in was rejected on the site")
                return
            case .expired:
                self.error = L10n.t("Код устарел — начните вход заново", "The code expired — start again")
                return
            }
        }
    }

    /// Страница подтверждения. Адрес из ответа сайта предпочтительнее: сайт
    /// знает, на каком домене у него работает вход через Telegram. Но только
    /// свой HTTPS-адрес — открывать в браузере что попало нельзя.
    private func confirmURL(_ started: Site.LinkStart) -> URL {
        if let raw = started.url, let url = URL(string: raw),
           url.scheme?.lowercased() == "https",
           let host = url.host?.lowercased(),
           host == "theeva.ai" || host.hasSuffix(".theeva.ai") {
            return url
        }
        var components = URLComponents(url: SiteAddress.base, resolvingAgainstBaseURL: false)!
        components.path = "/link"
        components.queryItems = [URLQueryItem(name: "code", value: started.code)]
        return components.url ?? SiteAddress.base
    }

    /* ------------------------------------------------------------------ */
    /* Вход по паролю и выход                                              */
    /* ------------------------------------------------------------------ */

    func login(email: String, password: String, code: String) async {
        guard !busy else { return }
        busy = true
        error = nil
        info = nil
        do {
            try await site.login(email: email, password: password, code: needsCode ? code : nil)
            busy = false
            needsCode = false
            await signedIn()
        } catch let failure as SiteError where failure.code == "TOTP_REQUIRED" {
            busy = false
            needsCode = true
            error = failure.localizedDescription
        } catch {
            busy = false
            self.error = error.localizedDescription
        }
    }

    /// Ключи при выходе остаются: подписка устройства работает и без
    /// кабинета, а внезапно пропавший VPN после «выйти» человек не ждёт.
    /// Вход в другой аккаунт заменит её (importDeviceKeys).
    func logout() async {
        cancelLink()
        await site.logout()
        loggedIn = false
        me = nil
        loyalty = nil
        news = nil
        needsCode = false
        info = nil
        error = nil
    }

    private func signedIn() async {
        loggedIn = site.authorized
        guard loggedIn else { return }
        await refresh()
        await importDeviceKeys(selectFirst: true)
        lastSync = Date()
    }

    /* ------------------------------------------------------------------ */
    /* Данные кабинета                                                     */
    /* ------------------------------------------------------------------ */

    func refresh() async {
        guard site.authorized else {
            loggedIn = false
            return
        }
        do {
            me = try await site.me()
            loggedIn = true
        } catch let failure as SiteError where failure.code == "UNAUTHORIZED" {
            loggedIn = false
            me = nil
            error = failure.localizedDescription
            return
        } catch {
            self.error = error.localizedDescription
        }
        news = await site.announcement()
        loyalty = await site.loyalty()
    }

    func hideNews() async {
        news = nil
        await site.markAnnouncementRead()
    }

    /// Ключи устройства из кабинета.
    ///
    /// Сайт отдаёт постоянную подписку устройства (stableUrl): в ней все
    /// ключи человека — рабочие сверху, резервы внизу. Берём её, а не одну
    /// ссылку: при переезде сервера подписка остаётся той же, а одиночный
    /// ключ умирает вместе с машиной. Одиночная ссылка (connectionUrl) —
    /// запасной путь, если подписки у сайта не нашлось.
    func importDeviceKeys(selectFirst: Bool) async {
        guard site.authorized, !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let issued = try await site.keys()
            let address = [issued.stableUrl, issued.subscriptionUrl]
                .compactMap { $0 }
                .first { $0.lowercased().hasPrefix("https://") }
            if let address {
                let incoming = try await Subscription.fetch(address)
                let source = "sub:" + address
                let previous = store.siteSubscription
                if !previous.isEmpty, previous != address { store.removeSource("sub:" + previous) }
                store.siteSubscription = address
                store.replaceSubscription(source, incoming: incoming)
                store.removeSource("site")
                if selectFirst, let first = store.profiles.first(where: { $0.source == source }) {
                    store.activeId = first.id
                }
                info = L10n.t("Ключей с сайта: \(incoming.count)", "Keys from the site: \(incoming.count)")
            } else if let link = issued.connectionUrl, var profile = try Keys.parseLink(link) {
                let label = [issued.server?.flagEmoji, issued.server?.cityName]
                    .compactMap { $0 }
                    .joined(separator: " ")
                    .trimmingCharacters(in: .whitespaces)
                if !label.isEmpty { profile.name = label }
                store.replaceSubscription("site", incoming: [profile])
                if selectFirst, let first = store.profiles.first(where: { $0.source == "site" }) {
                    store.activeId = first.id
                }
                info = L10n.t("Ключ с сайта: \(profile.name)", "Key from the site: \(profile.name)")
            } else {
                throw SiteError(code: L10n.t("Сайт не отдал ключ", "The site returned no key"))
            }
            keysRevision += 1
        } catch let failure as SiteError where failure.code == "UNAUTHORIZED" {
            loggedIn = false
            error = failure.localizedDescription
        } catch {
            self.error = error.localizedDescription
        }
    }

    /* ------------------------------------------------------------------ */
    /* Обновление при открытии приложения                                  */
    /* ------------------------------------------------------------------ */

    /// При запуске и возвращении в приложение: подписки и кабинет.
    /// Не чаще раза в пять минут — человек переключается между приложениями
    /// постоянно, и дёргать сайт на каждое возвращение незачем.
    func foregroundSync(force: Bool = false) async {
        if !force, let lastSync, Date().timeIntervalSince(lastSync) < 300 { return }
        lastSync = Date()

        // Подписки обновляются и без входа: адрес подписки сам себе пропуск.
        let result = await Subscription.refreshAll(store)
        if result.updated > 0 { keysRevision += 1 }

        guard site.authorized else { return }
        await refresh()
        // Вход был, а ключей с сайта ещё нет (например, баланс пополнили
        // после входа) — пробуем забрать их снова.
        if loggedIn, store.siteSubscription.isEmpty,
           !store.profiles.contains(where: { $0.source == "site" }) {
            await importDeviceKeys(selectFirst: store.profiles.isEmpty)
        }
    }
}
