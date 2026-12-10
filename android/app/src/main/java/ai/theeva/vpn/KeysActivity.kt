package ai.theeva.vpn

import ai.theeva.vpn.core.Profile
import ai.theeva.vpn.bg.EvaVpnService
import ai.theeva.vpn.core.Store
import ai.theeva.vpn.core.Subscription
import ai.theeva.vpn.ui.EvaScreenActivity
import ai.theeva.vpn.ui.Messages
import ai.theeva.vpn.ui.Tunnel
import ai.theeva.vpn.ui.Ui
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

/**
 * Ключи доступа: добавить, выбрать, передать, удалить.
 *
 * Принимается всё, что человек может держать в руках: сама ссылка, много
 * ссылок сразу, содержимое подписки и ссылка на подписку. Последнее —
 * то, на чём спотыкалась первая сборка: строку https://... разбор ключей
 * не понимает, потому что её сначала нужно скачать. Теперь этим занимается
 * core/Subscription.kt, а экран только показывает, что идёт загрузка.
 */
class KeysActivity : EvaScreenActivity() {

    override val screenTitle: String
        get() = getString(R.string.keys_title)

    private lateinit var store: Store
    private lateinit var listCard: LinearLayout
    private lateinit var input: EditText
    private lateinit var addButton: android.widget.Button

    /**
     * Сканер. Библиотека сама просит разрешение на камеру и сама рисует
     * видоискатель — своей реализации на CameraX здесь было бы втрое
     * больше кода ради того же результата.
     */
    private val scanner = registerForActivityResult(ScanContract()) { result ->
        val text = result.contents
        if (text.isNullOrBlank()) return@registerForActivityResult
        input.setText(text)
        submit(text)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)

        input = Ui.input(this, getString(R.string.keys_add_hint))
        input.minLines = 2
        content.addView(input)
        content.addView(Ui.spacer(this, 10))

        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val paste = Ui.ghost(this, getString(R.string.keys_paste))
        addButton = Ui.primary(this, getString(R.string.keys_add))
        row.addView(paste, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(gap())
        row.addView(addButton, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        content.addView(row)
        content.addView(Ui.spacer(this, 8))

        val scan = Ui.ghost(this, getString(R.string.keys_scan))
        scan.setOnClickListener { startScan() }
        content.addView(
            scan,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        )
        content.addView(Ui.hint(this, getString(R.string.keys_scan_hint)))

        paste.setOnClickListener {
            val clip = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
            val text = clip.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty()
            if (text.isBlank()) toast(getString(R.string.keys_bad)) else input.setText(text)
        }

        addButton.setOnClickListener { submit(input.text.toString()) }

        content.addView(Ui.label(this, getString(R.string.keys_added_label)))
        listCard = Ui.card(this)
        content.addView(listCard)
        renderList()
    }

    private fun gap(): View = Ui.spacer(this, 0).apply {
        layoutParams = LinearLayout.LayoutParams(Ui.dp(this@KeysActivity, 8), 1)
    }

    private fun startScan() {
        val options = ScanOptions().apply {
            setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            setPrompt(getString(R.string.keys_scan_prompt))
            setBeepEnabled(false)
            setOrientationLocked(false)
        }
        scanner.launch(options)
    }

    /* ------------------------------------------------------------------ */
    /* Добавление                                                          */
    /* ------------------------------------------------------------------ */

    private fun submit(text: String) {
        if (text.isBlank()) {
            toast(getString(R.string.keys_bad))
            return
        }

        // Загрузка подписки идёт по сети, и на плохом канале это секунды.
        // Без этой подписи экран выглядит зависшим, и человек жмёт ещё раз.
        val subscription = Subscription.looksLikeSubscription(text)
        if (subscription) {
            addButton.isEnabled = false
            addButton.text = getString(R.string.keys_loading)
        }

        Subscription.resolve(
            text = text,
            onDone = { profiles, source -> onResolved(profiles, source) },
            onError = { error ->
                restoreButton()
                toast(Messages.of(this, error))
            },
            post = { runOnUiThread(it) }
        )
    }

    private fun onResolved(profiles: List<Profile>, source: String) {
        restoreButton()

        val added = if (source.startsWith("sub:")) {
            // подписка целиком заменяет свой прошлый список: сервер мог
            // переехать, и старые адреса ведут в никуда
            store.replaceFromSource(source, profiles)
        } else {
            store.addProfiles(profiles)
        }

        input.setText("")
        toast(getString(R.string.keys_added, added))
        renderList()
    }

    private fun restoreButton() {
        addButton.isEnabled = true
        addButton.text = getString(R.string.keys_add)
    }

    /* ------------------------------------------------------------------ */
    /* Список                                                              */
    /* ------------------------------------------------------------------ */

    private fun renderList() {
        listCard.removeAllViews()
        val profiles = store.profiles()

        if (profiles.isEmpty()) {
            listCard.addView(Ui.row(this, getString(R.string.keys_empty), null, null))
            return
        }

        val activeId = store.activeProfile()?.id
        profiles.forEachIndexed { index, p ->
            if (index > 0) listCard.addView(Ui.divider(this))

            val buttons = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }

            val share = Ui.ghost(this, "↗")
            share.setOnClickListener {
                startActivity(
                    Intent(this, ShareActivity::class.java)
                        .putExtra(ShareActivity.EXTRA_PROFILE_ID, p.id)
                )
            }
            buttons.addView(share)

            val remove = Ui.ghost(this, "×")
            remove.setOnClickListener {
                if (p.id == EvaVpnService.runningProfile?.id && EvaVpnService.status != EvaVpnService.Status.Stopped) {
                    toast(getString(R.string.keys_disconnect_first))
                    return@setOnClickListener
                }
                store.removeProfile(p.id)
                toast(getString(R.string.keys_removed))
                renderList()
            }
            buttons.addView(remove)

            val marker = if (p.id == activeId) "● " else "○ "
            val row = Ui.row(this, marker + p.name, describe(p), buttons)
            row.setOnClickListener {
                // при поднятом туннеле — сразу переключаемся, как на главном экране
                if (Tunnel.select(this, store, p.id)) {
                    toast(getString(R.string.picker_switching, p.name))
                }
                renderList()
            }
            listCard.addView(row)
        }
    }

    /** Короткая строка о ключе: протокол, адрес и откуда он взялся. */
    private fun describe(p: Profile): String {
        val where = when {
            p.source == Store.SOURCE_ACCOUNT -> getString(R.string.keys_from_account)
            p.source.startsWith("sub:") -> getString(R.string.keys_from_subscription)
            else -> getString(R.string.keys_from_manual)
        }
        return "${p.type} · ${p.server}:${p.port} · $where"
    }
}
