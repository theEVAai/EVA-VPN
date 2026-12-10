package ai.theeva.vpn.core

/**
 * Выбор сервера на главном экране.
 *
 * Сайт называет ключи подписки «🇳🇱 Амстердам» или «🇳🇱 Амстердам · Работа»
 * (назначение пишется, когда в подписке есть разные маршруты), а резервы
 * на других машинах кладёт в конец и подписывает «Резерв N» либо меткой,
 * которую задал владелец. На телефоне сайт отдаёт только каскад, так что
 * разбирать назначение здесь нужно лишь для подписи, а не для фильтра.
 */
object Servers {

    /** Подпись ключа: страна крупно, назначение мелко. */
    data class Label(val place: String, val purpose: String)

    /**
     * Резерв узнаём по слову в имени. Отдельного признака в ссылке нет —
     * подписка общая с Incy и Happ, а им чужие поля в ключе не нужны.
     */
    private val RESERVE = Regex("резерв|reserve|backup", RegexOption.IGNORE_CASE)

    fun isReserve(p: Profile): Boolean = RESERVE.containsMatchIn(p.name)

    fun label(name: String): Label {
        val parts = name.split('·', limit = 2)
        val place = parts[0].trim().ifEmpty { name.trim() }
        return Label(place, parts.getOrNull(1)?.trim().orEmpty())
    }

    /**
     * Основные ключи и резервы отдельно, каждый список — в порядке подписки.
     * Порядок не пересортировываем: первым сайт ставит ключ, на котором
     * человек сидит, а дальше — в порядке, заданном владельцем.
     */
    fun split(profiles: List<Profile>): Pair<List<Profile>, List<Profile>> =
        profiles.partition { !isReserve(it) }
}
