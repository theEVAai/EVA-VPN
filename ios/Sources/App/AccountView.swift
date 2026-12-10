import SwiftUI

/// Кабинет: вход, баланс, дни, лояльность, новость, выход.
///
/// Главный способ входа — «через сайт»: пароль есть не у всех (Telegram,
/// Google), а сайт умеет все свои способы входа. Пароль оставлен для тех,
/// у кого он есть и кому неудобно переключаться в Safari.
struct AccountView: View {

    @StateObject private var account = AccountModel.shared
    @Environment(\.openURL) private var openURL

    @State private var email = ""
    @State private var password = ""
    @State private var code = ""

    var body: some View {
        ZStack {
            Eva.black.ignoresSafeArea()

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    EvaTitle(L10n.t("АККАУНТ", "ACCOUNT"))

                    if account.loggedIn {
                        signedIn
                    } else {
                        signIn
                    }

                    if let error = account.error {
                        EvaHint(error, color: Eva.danger)
                    }
                    if let info = account.info {
                        EvaHint(info, color: Eva.cream)
                    }
                }
                .padding(20)
            }
        }
        .task { await account.refresh() }
    }

    /* ------------------------------------------------------------------ */
    /* Вход                                                                */
    /* ------------------------------------------------------------------ */

    @ViewBuilder
    private var signIn: some View {
        EvaHint(L10n.t(
            "Войдите, чтобы приложение само забрало ключи этого телефона и показывало баланс.",
            "Sign in so the app fetches this phone's keys by itself and shows your balance."
        ))

        if let code = account.linkCode {
            VStack(alignment: .leading, spacing: 10) {
                Text(code)
                    .font(.system(size: 28, weight: .bold, design: .monospaced))
                    .foregroundColor(Eva.cream)
                    .textSelection(.enabled)
                EvaHint(L10n.t(
                    "Подтвердите вход на странице сайта, открытой в Safari. Код там должен совпадать с этим. Приложение ждёт подтверждения само.",
                    "Confirm the sign-in on the site page opened in Safari. The code there must match this one. The app waits for the confirmation by itself."
                ))
                HStack(spacing: 8) {
                    if let url = account.linkURL {
                        Button(L10n.t("ОТКРЫТЬ СНОВА", "OPEN AGAIN")) { openURL(url) }
                            .buttonStyle(GhostButton())
                    }
                    Button(L10n.t("ОТМЕНА", "CANCEL")) { account.cancelLink() }
                        .buttonStyle(GhostButton())
                }
            }
            .padding(12)
            .evaPanel()
        } else {
            Button(L10n.t("ВОЙТИ ЧЕРЕЗ САЙТ", "SIGN IN VIA THE SITE")) { account.startLink() }
                .buttonStyle(PrimaryButton())
            EvaHint(L10n.t(
                "Откроется сайт — войдите там как обычно (почта, Telegram, Google) и подтвердите это устройство.",
                "The site opens — sign in there as usual (email, Telegram, Google) and confirm this device."
            ))
        }

        EvaSection(L10n.t("или по паролю", "or with a password"))

        TextField("", text: $email,
                  prompt: Text(L10n.t("Почта", "Email")).foregroundColor(Eva.creamDim))
            .keyboardType(.emailAddress)
            .textContentType(.username)
            .evaInput()
        SecureField("", text: $password,
                    prompt: Text(L10n.t("Пароль", "Password")).foregroundColor(Eva.creamDim))
            .textContentType(.password)
            .evaInput()
        if account.needsCode {
            TextField("", text: $code,
                      prompt: Text(L10n.t("Код из приложения", "Authenticator code")).foregroundColor(Eva.creamDim))
                .keyboardType(.numberPad)
                .textContentType(.oneTimeCode)
                .evaInput()
        }
        Button(account.busy ? L10n.t("ВХОД…", "SIGNING IN…") : L10n.t("ВОЙТИ", "SIGN IN")) {
            Task { await account.login(email: email, password: password, code: code) }
        }
        .buttonStyle(GhostButton())
        .disabled(account.busy || email.isEmpty || password.isEmpty)
    }

    /* ------------------------------------------------------------------ */
    /* Кабинет                                                             */
    /* ------------------------------------------------------------------ */

    @ViewBuilder
    private var signedIn: some View {
        if let me = account.me {
            VStack(alignment: .leading, spacing: 4) {
                Text(me.displayName ?? "—")
                    .font(.system(size: 15, weight: .bold))
                    .foregroundColor(Eva.cream)
                if let email = me.email {
                    EvaHint(email)
                }
            }

            VStack(spacing: 0) {
                row(L10n.t("Баланс", "Balance"), Self.rubles(me.balanceRub ?? 0))
                Divider().background(Eva.line)
                row(L10n.t("Осталось", "Days left"), Self.days(me))
                if let plan = me.plan?.nameRu {
                    Divider().background(Eva.line)
                    row(L10n.t("Тариф", "Plan"), plan)
                }
                if let until = Self.date(me.expiresAt), me.daysUnlimited != true {
                    Divider().background(Eva.line)
                    row(L10n.t("Хватит до", "Paid until"), until)
                }
                if let loyalty = loyaltyText {
                    Divider().background(Eva.line)
                    row(L10n.t("Лояльность", "Loyalty"), loyalty)
                }
            }
            .evaPanel()
        } else {
            EvaHint(L10n.t("Загружаем кабинет…", "Loading the account…"))
        }

        if let news = account.news {
            VStack(alignment: .leading, spacing: 6) {
                Text(news.title)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundColor(Eva.cream)
                EvaHint(news.body, color: Eva.cream)
                Button(L10n.t("ПРОЧИТАНО", "GOT IT")) { Task { await account.hideNews() } }
                    .buttonStyle(GhostButton())
            }
            .padding(12)
            .evaPanel()
        }

        Button(account.busy ? L10n.t("ЗАГРУЗКА…", "LOADING…") : L10n.t("ОБНОВИТЬ КЛЮЧИ С САЙТА", "RELOAD KEYS FROM THE SITE")) {
            Task { await account.importDeviceKeys(selectFirst: false) }
        }
        .buttonStyle(PrimaryButton())
        .disabled(account.busy)

        HStack(spacing: 8) {
            Button(L10n.t("ПОПОЛНИТЬ", "TOP UP")) {
                openURL(SiteAddress.base.appendingPathComponent("dashboard"))
            }
            .buttonStyle(GhostButton())
            Button(L10n.t("ВЫЙТИ", "SIGN OUT")) { Task { await account.logout() } }
                .buttonStyle(GhostButton())
        }
        EvaHint(L10n.t(
            "После выхода ключи остаются в приложении и продолжают работать.",
            "After signing out the keys stay in the app and keep working."
        ))
    }

    private var loyaltyText: String? {
        guard let loyalty = account.loyalty else { return nil }
        if loyalty.discountActive == true {
            return L10n.t("дни ×2 действуют", "days ×2 active")
        }
        guard let required = loyalty.required, required > 0 else { return nil }
        return "\(min(loyalty.signupsAfterMe ?? 0, required)) / \(required)"
    }

    private func row(_ title: String, _ value: String) -> some View {
        HStack {
            Text(title)
                .font(.system(size: 13))
                .foregroundColor(Eva.creamDim)
            Spacer()
            Text(value)
                .font(.system(size: 13, design: .monospaced))
                .foregroundColor(Eva.cream)
                .multilineTextAlignment(.trailing)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
    }

    static func rubles(_ value: Double) -> String {
        let whole = value.rounded() == value
        return String(format: whole ? "%.0f ₽" : "%.2f ₽", value)
    }

    static func days(_ me: Site.Me) -> String {
        if me.daysUnlimited == true { return "∞" }
        let count = Int(me.daysLeft ?? 0)
        return L10n.t("\(count) дн.", "\(count) d")
    }

    /// Дата из JSON сайта (ISO 8601, у JavaScript — с миллисекундами).
    private static func date(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var parsed = iso.date(from: raw)
        if parsed == nil {
            iso.formatOptions = [.withInternetDateTime]
            parsed = iso.date(from: raw)
        }
        guard let parsed else { return nil }
        let out = DateFormatter()
        out.dateStyle = .medium
        out.timeStyle = .none
        out.locale = Locale(identifier: L10n.isRussian ? "ru_RU" : "en_US")
        return out.string(from: parsed)
    }
}
