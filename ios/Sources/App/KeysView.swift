import SwiftUI

/// Ключи доступа: добавить, выбрать, удалить.
///
/// Принимается и одна ссылка, и много строк, и содержимое подписки —
/// разбором занимается общий с другими платформами код (Core/Profile.swift).
struct KeysView: View {

    private let store = Store.shared

    @State private var text: String = ""
    @State private var profiles: [Profile] = []
    @State private var activeId: String = ""
    @State private var message: String?
    @State private var loading = false
    @StateObject private var tunnel = TunnelManager.shared

    var body: some View {
        ZStack {
            Eva.black.ignoresSafeArea()

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    EvaTitle(L10n.t("КЛЮЧИ ДОСТУПА", "ACCESS KEYS"))

                    TextEditor(text: $text)
                        .font(.system(size: 13, design: .monospaced))
                        .foregroundColor(Eva.cream)
                        .scrollContentBackground(.hidden)
                        .background(Eva.panel)
                        .frame(height: 84)
                        .overlay(Rectangle().stroke(Eva.line, lineWidth: 1))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityLabel(L10n.t("Ключ или HTTPS-ссылка на подписку", "Key or HTTPS subscription link"))

                    Text(L10n.t("Вставьте vless:// или ссылку на подписку", "Paste vless:// or a subscription link"))
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundColor(Eva.creamDim)

                    HStack(spacing: 8) {
                        Button(L10n.t("ИЗ БУФЕРА", "PASTE")) {
                            #if canImport(UIKit)
                            text = UIPasteboard.general.string ?? ""
                            #endif
                        }
                        .buttonStyle(GhostButton())

                        Button(loading ? L10n.t("ЗАГРУЗКА…", "LOADING…") : L10n.t("ДОБАВИТЬ", "ADD")) { Task { await add() } }
                            .buttonStyle(PrimaryButton())
                    }
                    .disabled(loading)

                    if profiles.contains(where: { $0.source.hasPrefix("sub:https://") }) {
                        Button(L10n.t("ОБНОВИТЬ ПОДПИСКИ", "REFRESH SUBSCRIPTIONS")) { Task { await refreshSubscriptions() } }
                            .buttonStyle(GhostButton())
                            .disabled(loading)
                    }

                    if let message {
                        Text(message)
                            .font(.system(size: 12, design: .monospaced))
                            .foregroundColor(Eva.creamDim)
                    }

                    EvaSection(L10n.t("добавленные", "added"))

                    VStack(spacing: 0) {
                        if profiles.isEmpty {
                            row(title: L10n.t("Пока нет ни одного ключа", "No keys yet"), hint: nil, trailing: nil)
                        } else {
                            ForEach(Array(profiles.enumerated()), id: \.element.id) { index, profile in
                                if index > 0 { Divider().background(Eva.line) }
                                keyRow(profile)
                            }
                        }
                    }
                    .background(Eva.panel)
                    .overlay(Rectangle().stroke(Eva.line, lineWidth: 1))
                }
                .padding(20)
            }
        }
        .onAppear(perform: reload)
    }

    private func keyRow(_ profile: Profile) -> some View {
        let isActive = profile.id == activeId
        return row(
            title: (isActive ? "● " : "○ ") + profile.name,
            hint: "\(profile.type) · \(profile.server):\(profile.port) · " +
                  (profile.source == "manual" ? L10n.t("вручную", "manual") : L10n.t("подписка", "subscription")),
            trailing: AnyView(
                Button("×") {
                    guard !loading else { return }
                    if isActive && (tunnel.isConnected || tunnel.isBusy) {
                        message = L10n.t("Отключите VPN перед удалением активного ключа.", "Disconnect the VPN before deleting the active key.")
                        return
                    }
                    store.removeProfile(id: profile.id)
                    reload()
                }
                .buttonStyle(GhostButton())
                .accessibilityLabel(L10n.t("Удалить ключ \(profile.name)", "Delete key \(profile.name)"))
            )
        )
        .contentShape(Rectangle())
        .onTapGesture {
            guard !loading, profile.id != activeId else { return }
            store.activeId = profile.id
            reload()
            // как на главном экране: включённый VPN сразу уходит на новый ключ
            if tunnel.isConnected || tunnel.isBusy {
                Task { await tunnel.reconnect() }
            }
        }
    }

    private func row(title: String, hint: String?, trailing: AnyView?) -> some View {
        HStack(alignment: .center, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title)
                    .font(.system(size: 14))
                    .foregroundColor(Eva.cream)
                if let hint {
                    Text(hint)
                        .font(.system(size: 11))
                        .foregroundColor(Eva.creamDim)
                }
            }
            Spacer()
            trailing
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 11)
    }

    @MainActor
    private func add() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        let input = text.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let count: Int
            if input.hasPrefix("https://") || input.hasPrefix("http://") {
                let parsed = try await Subscription.fetch(input)
                count = store.replaceSubscription("sub:" + input, incoming: parsed)
            } else {
                let parsed = try Keys.parseMany(input)
                guard !parsed.isEmpty else { throw ParseError(message: L10n.t("Не похоже на ключ или ссылку подписки.", "This does not look like a key or a subscription link.")) }
                count = store.addProfiles(parsed)
            }
            text = ""
            message = L10n.t("Ключей добавлено или обновлено: \(count)", "Keys added or updated: \(count)")
            if tunnel.isConnected { message! += L10n.t(". Для применения переподключите VPN.", ". Reconnect the VPN to apply.") }
            reload()
        } catch {
            message = error is ParseError
                ? error.localizedDescription
                : L10n.t("Подписка не загрузилась. Проверьте ссылку и соединение.", "The subscription did not load. Check the link and the connection.")
        }
    }

    @MainActor
    private func refreshSubscriptions() async {
        guard !loading else { return }
        loading = true
        defer { loading = false }
        let (updated, failed) = await Subscription.refreshAll(store)
        message = L10n.t("Подписок обновлено: \(updated). Ошибок: \(failed). При ошибке прежние ключи сохранены.",
                         "Subscriptions updated: \(updated). Errors: \(failed). On error the previous keys are kept.")
        if tunnel.isConnected { message! += L10n.t(" Переподключите VPN для применения.", " Reconnect the VPN to apply.") }
        reload()
    }

    private func reload() {
        profiles = store.profiles
        activeId = store.activeProfile?.id ?? ""
    }
}

struct PrimaryButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12, design: .monospaced))
            .foregroundColor(.white)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity)
            .background(configuration.isPressed ? Eva.blue2 : Eva.blue)
    }
}

struct GhostButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12, design: .monospaced))
            .foregroundColor(Eva.cream)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .overlay(Rectangle().stroke(Eva.line, lineWidth: 1))
            .background(configuration.isPressed ? Eva.blue.opacity(0.2) : Color.clear)
    }
}
