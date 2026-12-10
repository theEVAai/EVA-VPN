package ai.theeva.vpn.core

/**
 * Ключи аккаунта: постоянная подписка телефона с сайта.
 *
 * Раньше ключ приезжал только по кнопке в кабинете, и человек, который
 * вошёл и вернулся на главный экран, видел «ключ не добавлен». Теперь
 * подписка забирается сама — сразу после входа и при каждом запуске
 * приложения, как на компьютере. В подписке все ключи телефона: каскады
 * по странам сверху и резервы на других машинах внизу (порядок задаёт сайт).
 */
object AccountSync {

    /** Сколько ключей пришло и где основной сервер — для подсказки человеку. */
    data class Result(val count: Int, val place: String)

    /** Есть ли что обновлять: адрес подписки или хотя бы сессия, чтобы его спросить. */
    fun possible(store: Store): Boolean = store.accountSubUrl() != null || store.session() != null

    /**
     * Забирает подписку и заменяет ею ключи аккаунта.
     *
     * askSite — спросить адрес у сайта заново: после входа и по кнопке
     * «обновить». При запуске хватает сохранённого адреса — он постоянный,
     * и лишний поход в /api/keys (а это выдача ключа в панели) не нужен.
     * Вызывать вне главного потока.
     */
    @Throws(Exception::class)
    fun pull(store: Store, askSite: Boolean): Result {
        val saved = store.accountSubUrl()
        if (!askSite && saved != null) {
            try {
                return save(store, Subscription.fetch(saved), "")
            } catch (e: Failure) {
                // 404 — адрес отозван (например, сменился аккаунт). Если есть
                // сессия, спрашиваем у сайта новый; иначе честно отказываем.
                if (e.reason != Reason.SUB_HTTP || e.detail != "404" || store.session() == null) throw e
            }
        }
        if (store.session() == null) throw Failure(Reason.UNAUTHORIZED)

        val issued = Site.mobileKey(store)
        val place = listOf(issued.flag, issued.city).filter { it.isNotEmpty() }.joinToString(" ")
        if (issued.subscriptionUrl.isEmpty()) {
            return save(store, Keys.parseMany(issued.connectionUrl), place)
        }
        store.setAccountSubUrl(issued.subscriptionUrl)
        val profiles = try {
            Subscription.fetch(issued.subscriptionUrl)
        } catch (e: Exception) {
            // Подписка не загрузилась — берём одиночный ключ, если сайт его
            // дал: связь сейчас важнее полного списка, список подтянется при
            // следующем запуске
            if (issued.connectionUrl.isEmpty()) throw e
            Keys.parseMany(issued.connectionUrl)
        }
        return save(store, profiles, place)
    }

    /**
     * Право на все страны сменилось — перечитать подписку сейчас, а не при
     * следующем запуске. С ним в подписке строка на каждую страну, без него —
     * одна «VPN»; ключи сайт выдаёт и убирает сам. Вызывать вне главного потока.
     */
    fun followExits(store: Store, allExits: Boolean) {
        if (store.accountAllExits() == allExits || store.accountSubUrl() == null) return
        runCatching { pull(store, askSite = false) }.onSuccess { store.setAccountAllExits(allExits) }
    }

    private fun save(store: Store, profiles: List<Profile>, place: String): Result {
        if (profiles.isEmpty()) throw Failure(Reason.SUB_EMPTY)
        return Result(store.replaceFromSource(Store.SOURCE_ACCOUNT, profiles), place)
    }
}
