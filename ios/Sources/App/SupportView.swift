import SwiftUI

/// Поддержка: та же переписка, что в кабинете на сайте — один тикет на
/// человека, одна лента. Картинки только показываются отметкой: отправка
/// файлов с телефона — отдельная задача, текстом поддержка уже доступна.
struct SupportView: View {

    @StateObject private var account = AccountModel.shared

    @State private var messages: [Site.SupportMessage] = []
    @State private var text = ""
    @State private var loading = false
    @State private var sending = false
    @State private var error: String?

    var body: some View {
        ZStack {
            Eva.black.ignoresSafeArea()

            VStack(alignment: .leading, spacing: 12) {
                EvaTitle(L10n.t("ПОДДЕРЖКА", "SUPPORT"))

                if account.loggedIn {
                    thread
                    composer
                } else {
                    EvaHint(L10n.t(
                        "Поддержка отвечает в переписке кабинета. Войдите, чтобы написать.",
                        "Support replies in the account chat. Sign in to write."
                    ))
                    NavigationLink { AccountView() } label: {
                        Text(L10n.t("ВОЙТИ", "SIGN IN"))
                    }
                    .buttonStyle(PrimaryButton())
                    Spacer()
                }

                if let error {
                    EvaHint(error, color: Eva.danger)
                }
            }
            .padding(20)
        }
        .task { await load() }
    }

    private var thread: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 8) {
                    if messages.isEmpty {
                        EvaHint(loading
                                ? L10n.t("Загружаем переписку…", "Loading the chat…")
                                : L10n.t("Сообщений пока нет. Опишите, что случилось, — ответ придёт сюда же.",
                                         "No messages yet. Describe what happened — the reply comes here."))
                    }
                    ForEach(messages) { message in
                        bubble(message).id(message.id)
                    }
                }
            }
            .onChange(of: messages.count) { _ in
                if let last = messages.last {
                    withAnimation { proxy.scrollTo(last.id, anchor: .bottom) }
                }
            }
        }
        .frame(maxHeight: .infinity)
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField("", text: $text,
                      prompt: Text(L10n.t("Сообщение", "Message")).foregroundColor(Eva.creamDim),
                      axis: .vertical)
                .lineLimit(1...5)
                .evaInput()
            HStack(spacing: 8) {
                Button(L10n.t("ОБНОВИТЬ", "REFRESH")) { Task { await load() } }
                    .buttonStyle(GhostButton())
                    .disabled(loading)
                Button(sending ? L10n.t("ОТПРАВКА…", "SENDING…") : L10n.t("ОТПРАВИТЬ", "SEND")) {
                    Task { await send() }
                }
                .buttonStyle(PrimaryButton())
                .disabled(sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
    }

    private func bubble(_ message: Site.SupportMessage) -> some View {
        let mine = message.fromUser
        var shown = message.body
        if message.hasImage == true {
            let mark = L10n.t("[изображение — откройте на сайте]", "[image — open it on the site]")
            shown = shown.isEmpty ? mark : shown + "\n" + mark
        }
        return HStack {
            if mine { Spacer(minLength: 40) }
            VStack(alignment: .leading, spacing: 3) {
                Text(mine ? L10n.t("Вы", "You") : L10n.t("Поддержка", "Support"))
                    .font(.system(size: 10, design: .monospaced))
                    .foregroundColor(Eva.creamDim)
                Text(shown)
                    .font(.system(size: 14))
                    .foregroundColor(Eva.cream)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(10)
            .background(mine ? Eva.blue.opacity(0.35) : Eva.panel)
            .overlay(Rectangle().stroke(Eva.line, lineWidth: 1))
            if !mine { Spacer(minLength: 40) }
        }
    }

    @MainActor
    private func load() async {
        guard account.loggedIn, !loading else { return }
        loading = true
        defer { loading = false }
        do {
            messages = try await Site.shared.support()
            error = nil
        } catch {
            self.error = error.localizedDescription
            if (error as? SiteError)?.code == "UNAUTHORIZED" { await account.refresh() }
        }
    }

    @MainActor
    private func send() async {
        let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !message.isEmpty, !sending else { return }
        sending = true
        defer { sending = false }
        do {
            let sent = try await Site.shared.supportSend(message)
            messages.append(sent)
            text = ""
            error = nil
        } catch {
            // текст не стираем: человек не должен набирать его заново
            self.error = error.localizedDescription
            if (error as? SiteError)?.code == "UNAUTHORIZED" { await account.refresh() }
        }
    }
}
