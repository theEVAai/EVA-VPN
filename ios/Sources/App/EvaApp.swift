import SwiftUI

@main
struct EvaApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
        }
    }
}

/// Главный экран: сердце-переключатель, сервер и кабинет.
///
/// Здесь только то, что нужно каждый день. Ключи вручную, правила и
/// настройки соединения ушли в «Дополнительно»: человеку с ключами из
/// кабинета они не нужны, а на первом экране только путали бы.
struct ContentView: View {

    @StateObject private var tunnel = TunnelManager.shared
    @StateObject private var account = AccountModel.shared
    @Environment(\.scenePhase) private var scenePhase

    private let store = Store.shared
    @State private var profiles: [Profile] = []
    @State private var active: Profile?
    @State private var keyColor: Color = Eva.blue2
    @State private var showNoKey = false
    @State private var showPicker = false

    var body: some View {
        NavigationStack {
            ZStack {
                Eva.black.ignoresSafeArea()

                VStack(spacing: 0) {
                    Text("EVA VPN")
                        .font(.system(size: 15, weight: .bold, design: .monospaced))
                        .foregroundColor(Eva.cream)
                        .padding(.top, 10)

                    NavigationLink { AccountView() } label: { accountLine }
                        .padding(.top, 6)

                    Spacer()

                    Button {
                        Task { await toggle() }
                    } label: {
                        HeartView(connected: tunnel.isConnected, keyColor: keyColor)
                    }
                    .buttonStyle(.plain)
                    .disabled(tunnel.preparing)
                    .accessibilityLabel(tunnel.isConnected
                                        ? L10n.t("Отключить VPN", "Disconnect VPN")
                                        : L10n.t("Подключить VPN", "Connect VPN"))

                    Text(tunnel.status.title)
                        .font(.system(size: 19, weight: .bold, design: .monospaced))
                        .foregroundColor(tunnel.isConnected ? Eva.blue2 : Eva.creamDim)
                        .padding(.top, 22)

                    if let error = tunnel.lastError {
                        Text(error)
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundColor(Eva.danger)
                            .multilineTextAlignment(.center)
                            .padding(.top, 8)
                            .padding(.horizontal, 20)
                    }

                    Spacer()

                    serverButton
                        .padding(.bottom, 14)

                    HStack(spacing: 0) {
                        NavigationLink { AccountView() } label: { tab(L10n.t("Аккаунт", "Account")) }
                        NavigationLink { SupportView() } label: { tab(L10n.t("Поддержка", "Support")) }
                        NavigationLink { MoreView() } label: { tab(L10n.t("Дополнительно", "More")) }
                    }
                    .padding(.bottom, 8)
                }
                .padding(.horizontal, 20)
            }
            .toolbar(.hidden, for: .navigationBar)
            // на корневом экране, а не на NavigationStack: так список ключей
            // перечитывается и при возврате с экрана «Ключи»
            .onAppear(perform: refresh)
            .sheet(isPresented: $showPicker) {
                ServerPicker(profiles: profiles, activeId: active?.id ?? "") { pick($0) }
            }
        }
        .task {
            await tunnel.load()
            refresh()
            await account.foregroundSync(force: true)
        }
        .onChange(of: scenePhase) { phase in
            guard phase == .active else { return }
            refresh()
            Task { await account.foregroundSync() }
        }
        .onChange(of: account.keysRevision) { _ in refresh() }
        .alert(noKeyTitle, isPresented: $showNoKey) {
            Button(L10n.t("Понятно", "OK"), role: .cancel) {}
        }
    }

    /* ------------------------------------------------------------------ */
    /* Части экрана                                                        */
    /* ------------------------------------------------------------------ */

    private var accountLine: some View {
        let text: String
        if account.loggedIn, let me = account.me {
            text = AccountView.days(me) + " · " + AccountView.rubles(me.balanceRub ?? 0)
        } else if account.loggedIn {
            text = L10n.t("аккаунт", "account")
        } else {
            text = L10n.t("войти в аккаунт ›", "sign in ›")
        }
        return Text(text)
            .font(.system(size: 12, design: .monospaced))
            .foregroundColor(Eva.creamDim)
            .frame(minHeight: 32)
    }

    private var serverButton: some View {
        Button {
            if profiles.isEmpty {
                showNoKey = true
            } else {
                showPicker = true
            }
        } label: {
            HStack(spacing: 10) {
                Circle()
                    .fill(keyColor)
                    .frame(width: 8, height: 8)
                VStack(alignment: .leading, spacing: 2) {
                    Text(L10n.t("СЕРВЕР", "SERVER"))
                        .font(.system(size: 10, design: .monospaced))
                        .foregroundColor(Eva.creamDim)
                    Text(active?.name ?? L10n.t("ключа пока нет", "no key yet"))
                        .font(.system(size: 14))
                        .foregroundColor(Eva.cream)
                        .lineLimit(1)
                }
                Spacer()
                Text("›")
                    .font(.system(size: 18, design: .monospaced))
                    .foregroundColor(Eva.creamDim)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .evaPanel()
        }
        .buttonStyle(.plain)
        .disabled(tunnel.preparing)
    }

    private func tab(_ title: String) -> some View {
        Text(title)
            .font(.system(size: 12, design: .monospaced))
            .foregroundColor(Eva.cream)
            .frame(maxWidth: .infinity, minHeight: 44)
    }

    private var noKeyTitle: String {
        account.loggedIn
            ? L10n.t("Ключей с сайта пока нет. Откройте «Аккаунт» и обновите ключи.",
                     "No keys from the site yet. Open Account and reload the keys.")
            : L10n.t("Войдите в аккаунт или добавьте ключ в «Дополнительно → Ключи».",
                     "Sign in or add a key in More → Keys.")
    }

    /* ------------------------------------------------------------------ */
    /* Действия                                                            */
    /* ------------------------------------------------------------------ */

    private func refresh() {
        profiles = store.profiles
        active = store.activeProfile
        if let hex = active?.color, let parsed = Color(hex: hex) {
            keyColor = parsed
        } else {
            keyColor = Eva.blue2
        }
    }

    @MainActor
    private func toggle() async {
        refresh()
        // отключать можно и без ключа: он мог пропасть из подписки, а
        // туннель с ним всё ещё поднят
        if active == nil && !(tunnel.isConnected || tunnel.isBusy) {
            showNoKey = true
            return
        }
        await tunnel.toggle()
    }

    /// Выбор сервера. Если VPN включён — переподключаемся сразу: человек
    /// выбрал другую страну и ждёт её, а не «переподключите вручную».
    private func pick(_ profile: Profile) {
        guard profile.id != active?.id else { return }
        store.activeId = profile.id
        refresh()
        if tunnel.isConnected || tunnel.isBusy {
            Task { await tunnel.reconnect() }
        }
    }
}

/// Список серверов из подписки и ручных ключей — в их порядке: сайт кладёт
/// рабочие ключи сверху, резервы внизу.
struct ServerPicker: View {
    let profiles: [Profile]
    let activeId: String
    let onPick: (Profile) -> Void

    @Environment(\.dismiss) private var dismiss

    // Явный init: с приватным свойством окружения синтезированный
    // поэлементный инициализатор мог бы оказаться недоступен снаружи.
    init(profiles: [Profile], activeId: String, onPick: @escaping (Profile) -> Void) {
        self.profiles = profiles
        self.activeId = activeId
        self.onPick = onPick
    }

    var body: some View {
        ZStack {
            Eva.black.ignoresSafeArea()

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack {
                        EvaTitle(L10n.t("СЕРВЕР", "SERVER"))
                        Spacer()
                        Button(L10n.t("ЗАКРЫТЬ", "CLOSE")) { dismiss() }
                            .buttonStyle(GhostButton())
                    }

                    VStack(spacing: 0) {
                        ForEach(Array(profiles.enumerated()), id: \.element.id) { index, profile in
                            if index > 0 { Divider().background(Eva.line) }
                            row(profile)
                        }
                    }
                    .evaPanel()

                    EvaHint(L10n.t(
                        "Если VPN включён, он переподключится к выбранному серверу сам.",
                        "If the VPN is on, it reconnects to the chosen server by itself."
                    ))
                }
                .padding(20)
            }
        }
        .preferredColorScheme(.dark)
    }

    private func row(_ profile: Profile) -> some View {
        let isActive = profile.id == activeId
        return Button {
            onPick(profile)
            dismiss()
        } label: {
            HStack(spacing: 10) {
                Text(isActive ? "●" : "○")
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundColor(isActive ? Eva.blue2 : Eva.creamDim)
                VStack(alignment: .leading, spacing: 3) {
                    Text(profile.name)
                        .font(.system(size: 14))
                        .foregroundColor(Eva.cream)
                    Text(profile.type + (profile.source == "manual" ? L10n.t(" · вручную", " · manual") : ""))
                        .font(.system(size: 11))
                        .foregroundColor(Eva.creamDim)
                }
                Spacer()
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// «Дополнительно»: всё, что не нужно каждый день.
struct MoreView: View {

    @Environment(\.openURL) private var openURL

    private var version: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
    }

    var body: some View {
        ZStack {
            Eva.black.ignoresSafeArea()

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    EvaTitle(L10n.t("ДОПОЛНИТЕЛЬНО", "MORE"))

                    VStack(spacing: 0) {
                        link(L10n.t("Ключи", "Keys"),
                             L10n.t("Свой ключ или подписка по ссылке", "Your own key or a subscription link")) { KeysView() }
                        Divider().background(Eva.line)
                        link(L10n.t("Правила", "Rules"),
                             L10n.t("Что идёт через VPN, что мимо, что блокируется", "What goes via VPN, what bypasses it, what is blocked")) { RulesView() }
                        Divider().background(Eva.line)
                        link(L10n.t("Настройки", "Settings"),
                             L10n.t("Автоподключение, строгий режим, DNS, MTU", "Auto-connect, strict mode, DNS, MTU")) { SettingsView() }
                    }
                    .evaPanel()

                    Button(L10n.t("ОТКРЫТЬ САЙТ", "OPEN THE SITE")) { openURL(SiteAddress.base) }
                        .buttonStyle(GhostButton())

                    EvaHint("EVA VPN " + version)
                }
                .padding(20)
            }
        }
    }

    private func link<Destination: View>(_ title: String, _ hint: String,
                                         @ViewBuilder destination: @escaping () -> Destination) -> some View {
        NavigationLink {
            destination()
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 3) {
                    Text(title)
                        .font(.system(size: 14))
                        .foregroundColor(Eva.cream)
                    Text(hint)
                        .font(.system(size: 11))
                        .foregroundColor(Eva.creamDim)
                }
                Spacer()
                Text("›")
                    .font(.system(size: 18, design: .monospaced))
                    .foregroundColor(Eva.creamDim)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 11)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

extension Color {
    /// Цвет из строки вида #rrggbb — так метки ключей хранятся в настройках.
    init?(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let value = UInt32(s, radix: 16) else { return nil }
        self.init(
            red: Double((value >> 16) & 0xFF) / 255,
            green: Double((value >> 8) & 0xFF) / 255,
            blue: Double(value & 0xFF) / 255
        )
    }
}
