import SwiftUI

/// Настройки: то немногое, что имеет смысл трогать на телефоне.
struct SettingsView: View {

    private let store = Store.shared
    @StateObject private var tunnel = TunnelManager.shared

    @State private var mtu: String = ""
    @State private var connectTimeout = 30
    @State private var feedback: String?
    @State private var ipv6: Bool = false
    @State private var autoConnect: Bool = true
    @State private var killSwitch: Bool = false
    @State private var dnsRemote: String = ""
    @State private var dnsDirect: String = ""

    var body: some View {
        ZStack {
            Eva.black.ignoresSafeArea()

            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    EvaTitle(L10n.t("НАСТРОЙКИ", "SETTINGS"))

                    // группы — из-за предела в десять элементов на блок
                    // у ViewBuilder в SDK для iOS 16
                    Group {
                        toggle(L10n.t("Держать VPN включённым", "Keep VPN on"), $autoConnect)
                        hint(L10n.t(
                            "После подключения iOS сама поднимает туннель при смене сети и после перезагрузки, пока вы не нажмёте «отключить».",
                            "Once connected, iOS brings the tunnel back after network changes and restarts until you tap disconnect."
                        ))

                        toggle(L10n.t("Строгий режим", "Strict mode"), $killSwitch)
                        hint(L10n.t(
                            "Ни один пакет не уйдёт мимо туннеля, но пока VPN не подключён, телефон остаётся без сети, а AirDrop, CarPlay и часть системных функций могут не работать. Включайте, только если это важнее удобства.",
                            "No packet leaves outside the tunnel, but while the VPN is not connected the phone has no network at all, and AirDrop, CarPlay and some system features may stop working. Turn on only if that matters more than convenience."
                        ))

                        toggle(L10n.t("Разрешить IPv6", "Allow IPv6"), $ipv6)
                        hint(L10n.t(
                            "IPv6 для трафика внутри VPN, по умолчанию выключен. Включайте, только если сервер точно умеет выход в IPv6: иначе сайты по IPv6 будут грузиться бесконечно.",
                            "IPv6 for traffic inside the VPN, off by default. Turn on only if the server surely has an IPv6 exit: otherwise sites over IPv6 load forever."
                        ))
                    }

                    Group {
                        field(L10n.t("DNS через VPN", "DNS via VPN"), text: $dnsRemote, keyboard: .URL)
                        field(L10n.t("Локальный DNS", "Local DNS"), text: $dnsDirect, keyboard: .URL)

                        field(L10n.t("Размер пакета (MTU)", "Packet size (MTU)"), text: $mtu, keyboard: .numberPad)
                        hint(L10n.t(
                            "По умолчанию 1400. Меняйте только при необходимости: MTU туннеля отличается от MTU внешнего соединения.",
                            "Default 1400. Change only if needed: the tunnel MTU differs from the outer connection MTU."
                        ))

                        Picker(L10n.t("Ожидание подключения", "Connection timeout"), selection: $connectTimeout) {
                            ForEach([15, 30, 60, 120], id: \.self) { seconds in
                                Text(L10n.t("\(seconds) с", "\(seconds) s")).tag(seconds)
                            }
                        }
                        .tint(Eva.blue2)
                        hint(L10n.t(
                            "Увеличьте время, если соединение обрывается по таймауту.",
                            "Increase it if connections drop on timeout."
                        ))
                    }

                    Button(L10n.t("СОХРАНИТЬ", "SAVE")) { Task { await save() } }
                        .buttonStyle(PrimaryButton())
                        .padding(.top, 6)
                    if let feedback {
                        Text(feedback).font(.system(size: 14)).foregroundColor(Eva.cream)
                    }
                }
                .padding(20)
            }
        }
        .onAppear(perform: reload)
    }

    private func toggle(_ title: String, _ value: Binding<Bool>) -> some View {
        Toggle(isOn: value) {
            Text(title)
                .font(.system(size: 14))
                .foregroundColor(Eva.cream)
        }
        .tint(Eva.blue2)
    }

    private func hint(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 11))
            .foregroundColor(Eva.creamDim)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func field(_ title: String, text: Binding<String>, keyboard: UIKeyboardType) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.system(size: 11, design: .monospaced))
                .foregroundColor(Eva.creamDim)
            TextField("", text: text)
                .keyboardType(keyboard)
                .evaInput()
        }
    }

    private func reload() {
        mtu = String(store.mtu)
        connectTimeout = store.connectTimeout
        ipv6 = store.ipv6
        autoConnect = store.autoConnect
        killSwitch = store.killSwitch
        dnsRemote = store.dnsRemote
        dnsDirect = store.dnsDirect
    }

    @MainActor
    private func save() async {
        guard let value = Int(mtu), (1280...9000).contains(value) else {
            feedback = L10n.t("Укажите MTU от 1280 до 9000.", "Enter an MTU from 1280 to 9000.")
            return
        }
        store.mtu = value
        store.connectTimeout = connectTimeout
        store.ipv6 = ipv6
        store.autoConnect = autoConnect
        store.killSwitch = killSwitch
        if !dnsRemote.isEmpty { store.dnsRemote = dnsRemote }
        if !dnsDirect.isEmpty { store.dnsDirect = dnsDirect }
        reload()
        await tunnel.applyAutoConnect()
        feedback = tunnel.isConnected
            ? L10n.t("Сохранено. Переподключите VPN, чтобы применить настройки.",
                     "Saved. Reconnect the VPN to apply the settings.")
            : L10n.t("Сохранено.", "Saved.")
    }
}
