import Combine
import Foundation
import NetworkExtension

/// Управление туннелем из приложения.
///
/// На iOS приложение не запускает туннель напрямую: оно заводит в системе
/// профиль VPN, а система поднимает расширение. Профиль появляется в
/// «Настройки → VPN», и человек один раз подтверждает его установку.
@MainActor
final class TunnelManager: ObservableObject {

    static let shared = TunnelManager()

    @Published private(set) var status: NEVPNStatus = .invalid
    @Published private(set) var lastError: String?
    @Published private(set) var preparing = false
    private static let providerID = "ai.theeva.vpn.tunnel"

    private let store = Store.shared
    private var manager: NETunnelProviderManager?
    private var observer: NSObjectProtocol?
    /// Отключение попросил человек — тогда причину обрыва не показываем:
    /// система вернула бы прошлую ошибку, к этому отключению не относящуюся.
    private var stopRequested = false

    private init() {
        observer = NotificationCenter.default.addObserver(
            forName: .NEVPNStatusDidChange,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            guard let connection = notification.object as? NEVPNConnection else { return }
            Task { @MainActor in
                guard let self, connection === self.manager?.connection else { return }
                self.statusChanged(connection)
            }
        }
    }

    var isConnected: Bool { status == .connected }
    var isBusy: Bool { preparing || status == .connecting || status == .disconnecting || status == .reasserting }

    /// Read existing state without asking for VPN permission on app launch.
    func load() async {
        do {
            let all = try await NETunnelProviderManager.loadAllFromPreferences()
            manager = all.first { Self.isOurs($0) }
            status = manager?.connection.status ?? .invalid
        } catch { lastError = error.localizedDescription }
    }

    private static func isOurs(_ manager: NETunnelProviderManager) -> Bool {
        (manager.protocolConfiguration as? NETunnelProviderProtocol)?.providerBundleIdentifier == providerID
    }

    /// Загружает профиль VPN или создаёт его при первом подключении.
    ///
    /// Строгий режим (includeAllNetworks) по умолчанию выключен. Он не даёт
    /// трафику уйти мимо туннеля, пока тот переподключается, но на iOS у него
    /// заметная цена: пока туннель не поднят, телефон остаётся без сети вовсе
    /// (включая App Store и обновление подписки), перестают работать AirDrop,
    /// CarPlay и часть системных служб, а на некоторых версиях iOS после
    /// отключения сеть возвращается только перезагрузкой. Для обычного
    /// человека «иногда без VPN пару секунд» лучше, чем «телефон без сети»,
    /// поэтому это тумблер в настройках, а не умолчание.
    ///
    /// Connect On Demand с одним правилом «подключаться в любой сети» — это
    /// iOS-версия автоподключения: система сама поднимает туннель при смене
    /// Wi-Fi на сотовую сеть и после перезагрузки.
    private func prepare(onDemand: Bool) async throws -> NETunnelProviderManager {
        let all = try await NETunnelProviderManager.loadAllFromPreferences()
        let existing = all.first { Self.isOurs($0) } ?? NETunnelProviderManager()

        let proto = (existing.protocolConfiguration as? NETunnelProviderProtocol)
            ?? NETunnelProviderProtocol()
        // адрес сервера система показывает в настройках; настоящий
        // адрес берётся из ключа, поэтому здесь просто имя сервиса
        proto.serverAddress = "EVA VPN"
        proto.providerBundleIdentifier = Self.providerID
        let strict = store.killSwitch
        proto.includeAllNetworks = strict
        // Принтер и AirPlay в домашней сети остаются доступны и в строгом
        // режиме; без строгого режима локальная сеть и так идёт мимо.
        proto.excludeLocalNetworks = strict

        existing.protocolConfiguration = proto
        existing.localizedDescription = "EVA VPN"
        existing.isEnabled = true

        let anyNetwork = NEOnDemandRuleConnect()
        anyNetwork.interfaceTypeMatch = .any
        existing.onDemandRules = [anyNetwork]
        existing.isOnDemandEnabled = onDemand

        try await existing.saveToPreferences()
        // перечитываем: система возвращает профиль с заполненными полями
        try await existing.loadFromPreferences()
        return existing
    }

    func start() async {
        guard !isBusy && !isConnected else { return }
        preparing = true
        defer { preparing = false }
        stopRequested = false
        lastError = nil
        do {
            let prepared = try await prepare(onDemand: store.autoConnect)
            manager = prepared
            status = prepared.connection.status
            try prepared.connection.startVPNTunnel()
        } catch {
            lastError = error.localizedDescription
        }
    }

    /// Отключение по просьбе человека. Сначала гасим Connect On Demand:
    /// иначе система тут же поднимет туннель обратно — правило «в любой
    /// сети» по-прежнему выполняется.
    func stop() async {
        guard let manager else { return }
        stopRequested = true
        if manager.isOnDemandEnabled {
            manager.isOnDemandEnabled = false
            do {
                try await manager.saveToPreferences()
            } catch {
                lastError = error.localizedDescription
            }
        }
        manager.connection.stopVPNTunnel()
    }

    func toggle() async {
        if isConnected || isBusy { await stop() } else { await start() }
    }

    /// Переподключение после смены сервера: расширение читает ключ только
    /// при старте, поэтому новый сервер вступает в силу через стоп-старт.
    func reconnect() async {
        guard let manager, isConnected || isBusy else { return }
        await stop()
        // ждём настоящего отключения, иначе start() увидит «занято» и выйдет
        for _ in 0..<50 {
            let current = manager.connection.status
            if current == .disconnected || current == .invalid { break }
            try? await Task.sleep(nanoseconds: 200_000_000)
        }
        status = manager.connection.status
        await start()
    }

    /// Тумблер «держать включённым» применяется сразу, если туннель поднят.
    /// Если нет — только сохраняется: включённый Connect On Demand поднял бы
    /// VPN прямо сейчас, а человек просил настройку, а не подключение.
    func applyAutoConnect() async {
        guard let manager, isConnected else { return }
        manager.isOnDemandEnabled = store.autoConnect
        do {
            try await manager.saveToPreferences()
        } catch {
            lastError = error.localizedDescription
        }
    }

    private func statusChanged(_ connection: NEVPNConnection) {
        status = connection.status
        guard connection.status == .disconnected, !stopRequested else { return }
        // Туннель упал сам: показываем причину, которую сохранила система
        // (например, ошибку расширения при разборе ключа).
        connection.fetchLastDisconnectError { [weak self] error in
            guard let error else { return }
            let text = error.localizedDescription
            Task { @MainActor in self?.lastError = text }
        }
    }
}

extension NEVPNStatus {
    /// Название состояния так, как его стоит показать человеку.
    var title: String {
        switch self {
        case .connected: return L10n.t("VPN ВКЛЮЧЁН", "VPN ON")
        case .connecting: return L10n.t("ПОДКЛЮЧЕНИЕ", "CONNECTING")
        case .disconnecting: return L10n.t("ОТКЛЮЧЕНИЕ", "DISCONNECTING")
        case .reasserting: return L10n.t("ПЕРЕПОДКЛЮЧЕНИЕ", "RECONNECTING")
        default: return L10n.t("НЕ ЗАЩИЩЕНО", "NOT PROTECTED")
        }
    }
}
