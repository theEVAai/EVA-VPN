package ai.theeva.vpn

import ai.theeva.vpn.bg.EvaVpnService
import ai.theeva.vpn.core.AccountSync
import ai.theeva.vpn.core.Profile
import ai.theeva.vpn.core.SelfTest
import ai.theeva.vpn.core.Servers
import ai.theeva.vpn.core.Site
import ai.theeva.vpn.core.Store
import ai.theeva.vpn.core.Updater
import ai.theeva.vpn.ui.DecoView
import ai.theeva.vpn.ui.HeartView
import ai.theeva.vpn.ui.Tunnel
import ai.theeva.vpn.ui.Ui
import ai.theeva.vpn.ui.UpdateFlow
import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/**
 * Главный экран.
 *
 * Всё лишнее убрано наверх: слева кнопка меню, справа — «поделиться».
 * Внизу ID активного ключа, как на компьютере. Разделы больше не висят
 * кнопками под сердцем: они открываются из меню, и главный экран остаётся
 * тем, чем должен быть, — одной большой кнопкой. Единственное, что здесь
 * есть кроме неё, — выбор сервера: строка под статусом открывает список
 * ключей подписки, резервы внизу.
 */
class MainActivity : AppCompatActivity() {

    companion object {
        /**
         * Автоподключение и обновление подписки — один раз на запуск
         * процесса, а не на каждое пересоздание экрана. Иначе человек
         * отключился, свернул приложение, вернулся — и его снова подключили.
         */
        private var startupDone = false
    }

    private lateinit var store: Store
    private lateinit var heart: HeartView
    private lateinit var statusText: TextView
    private lateinit var subtitle: TextView
    private lateinit var strip: TextView
    private lateinit var keyValue: TextView
    private lateinit var updateBar: TextView
    private lateinit var health: TextView
    private var updateChecked = false

    /** Проверяем связь один раз за поднятие туннеля, а не на каждый перерисовку. */
    private var healthChecked = false
    private var healthInFlight = false
    private var healthSession = -1L
    private val handler = android.os.Handler(android.os.Looper.getMainLooper())

    private val vpnPermission = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK) startTunnel()
        else toast(getString(R.string.error_no_permission))
    }

    private val notificationPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* отказ мешает только уведомлению, туннель работает */ }

    private val onStatus: (EvaVpnService.Status, String?) -> Unit = { s, error ->
        runOnUiThread { render(s, error) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        setContentView(buildRoot())

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this, Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        if (store.autoUpdate()) checkUpdate()

        if (!startupDone) {
            startupDone = true
            if (store.autoConnect()) autoConnect()
            syncAccount()
        }
    }

    /**
     * Подключение при запуске. Только если разрешение на VPN уже выдано:
     * выскочивший без спроса системный диалог при открытии приложения
     * выглядит как навязчивость, а первый раз человек всё равно жмёт сердце.
     */
    private fun autoConnect() {
        if (Tunnel.running() || store.activeProfile() == null) return
        if (VpnService.prepare(this) != null) return
        Tunnel.start(this)
    }

    /**
     * Подписка аккаунта обновляется при каждом запуске — как на компьютере.
     * Сервер мог переехать, а резервы — смениться; если у ключа, на котором
     * стоит туннель, сменился адрес, переподключаемся на новый сразу: старый
     * адрес после переезда ведёт в никуда.
     */
    private fun syncAccount() {
        if (!AccountSync.possible(store)) return
        val hadKey = store.activeProfile() != null
        Site.run(
            work = { AccountSync.pull(store, askSite = false) },
            onDone = {
                if (isDestroyed) return@run
                Tunnel.followActive(this, store)
                // ключ пришёл впервые (а подключаться при запуске разрешено) —
                // подключаемся, раз этого ждали при открытии
                if (!hadKey && store.autoConnect()) autoConnect()
                render(EvaVpnService.status, EvaVpnService.lastError)
            },
            // Молча: при запуске человек ждёт подключения, а не отчёта о том,
            // что сайт сейчас недоступен. Старые ключи остаются как были.
            onError = {},
            post = { runOnUiThread(it) }
        )
    }

    override fun onStart() {
        super.onStart()
        EvaVpnService.observe(onStatus)
        render(EvaVpnService.status, EvaVpnService.lastError)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun onStop() {
        EvaVpnService.unobserve(onStatus)
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        // ключ мог смениться в разделе «Ключи»
        render(EvaVpnService.status, EvaVpnService.lastError)
    }

    /* ------------------------------------------------------------------ */
    /* Разметка                                                            */
    /* ------------------------------------------------------------------ */

    private fun buildRoot(): View {
        val root = FrameLayout(this)
        root.setBackgroundColor(Ui.color(this, R.color.black))
        root.addView(DecoView(this), matchParent())

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(this@MainActivity, 18), 0, Ui.dp(this@MainActivity, 18), Ui.dp(this@MainActivity, 16))
        }

        column.addView(buildTopBar())
        column.addView(buildStrip())
        column.addView(Ui.spacer(this, 0).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        })

        heart = HeartView(this)
        val size = Ui.dp(this, 190)
        column.addView(
            heart,
            LinearLayout.LayoutParams(size, Ui.dp(this, 178)).apply {
                gravity = Gravity.CENTER_HORIZONTAL
            }
        )
        heart.setOnClickListener { toggle() }

        statusText = TextView(this).apply {
            gravity = Gravity.CENTER
            textSize = 20f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Ui.color(this@MainActivity, R.color.cream_dim))
            setPadding(0, Ui.dp(this@MainActivity, 22), 0, 0)
        }
        column.addView(statusText, matchWidth())

        subtitle = TextView(this).apply {
            gravity = Gravity.CENTER
            textSize = 12f
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@MainActivity, R.color.cream_dim))
            // отступы побольше: по строке попадают пальцем, чтобы сменить сервер
            setPadding(0, Ui.dp(this@MainActivity, 10), 0, Ui.dp(this@MainActivity, 6))
            setOnClickListener { pickServer() }
        }
        column.addView(subtitle, matchWidth())

        health = TextView(this).apply {
            gravity = Gravity.CENTER
            textSize = 11f
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@MainActivity, R.color.cream_dim))
            setPadding(Ui.dp(this@MainActivity, 8), Ui.dp(this@MainActivity, 10),
                       Ui.dp(this@MainActivity, 8), 0)
            text = ""
            setOnClickListener {
                if (healthInFlight) return@setOnClickListener
                healthChecked = false
                checkHealth()
            }
        }
        column.addView(health, matchWidth())

        column.addView(Ui.spacer(this, 0).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        })

        column.addView(buildKeyBox())
        column.addView(buildUpdateBar())

        root.addView(column, matchParent())
        return root
    }

    private fun buildTopBar(): View {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, Ui.dp(this@MainActivity, 14), 0, Ui.dp(this@MainActivity, 4))
        }

        bar.addView(iconButton("☰") {
            startActivity(Intent(this, MenuActivity::class.java))
        })

        bar.addView(
            TextView(this).apply {
                text = getString(R.string.brand)
                gravity = Gravity.CENTER
                textSize = 15f
                typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                setTextColor(Ui.color(this@MainActivity, R.color.cream))
            },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )

        bar.addView(iconButton("↗") {
            if (store.activeProfile() == null) {
                toast(getString(R.string.error_no_key))
            } else {
                startActivity(Intent(this, ShareActivity::class.java))
            }
        })

        return bar
    }

    private fun iconButton(glyph: String, onClick: () -> Unit): View =
        TextView(this).apply {
            text = glyph
            textSize = 18f
            gravity = Gravity.CENTER
            setTextColor(Ui.color(this@MainActivity, R.color.cream))
            val side = Ui.dp(this@MainActivity, 40)
            layoutParams = LinearLayout.LayoutParams(side, side)
            background = GradientDrawable().apply {
                setColor(Color.TRANSPARENT)
                setStroke(Ui.dp(this@MainActivity, 1), Ui.color(this@MainActivity, R.color.line))
            }
            setOnClickListener { onClick() }
        }

    private fun buildStrip(): TextView {
        strip = TextView(this).apply {
            textSize = 10f
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@MainActivity, R.color.cream_dim))
            setPadding(0, Ui.dp(this@MainActivity, 6), 0, 0)
        }
        return strip
    }

    /** Нижняя плашка с ID активного ключа — как на компьютере. */
    private fun buildKeyBox(): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(this@MainActivity, 12), Ui.dp(this@MainActivity, 10),
                       Ui.dp(this@MainActivity, 12), Ui.dp(this@MainActivity, 10))
            background = GradientDrawable().apply {
                setColor(Ui.color(this@MainActivity, R.color.panel))
                setStroke(Ui.dp(this@MainActivity, 1), Ui.color(this@MainActivity, R.color.line))
            }
        }

        val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        top.addView(
            TextView(this).apply {
                text = getString(R.string.key_id_label)
                textSize = 9f
                typeface = Typeface.MONOSPACE
                setTextColor(Ui.color(this@MainActivity, R.color.cream_dim))
            },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        top.addView(
            TextView(this).apply {
                text = "v" + BuildConfig.VERSION_NAME
                textSize = 9f
                typeface = Typeface.MONOSPACE
                setTextColor(Ui.color(this@MainActivity, R.color.blue_2))
            }
        )
        box.addView(top)

        keyValue = TextView(this).apply {
            textSize = 11f
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@MainActivity, R.color.cream))
            setPadding(0, Ui.dp(this@MainActivity, 6), 0, 0)
            maxLines = 1
            setOnClickListener { copyKeyId() }
        }
        box.addView(keyValue)
        return box
    }

    /**
     * Полоса проверки обновлений — то же, что внизу на компьютере.
     *
     * Она сама по себе ничего не требует: если версия последняя, человек
     * увидит одну строку и забудет о ней. Если вышла новая — та же строка
     * становится кнопкой, и никуда идти не нужно.
     */
    private fun buildUpdateBar(): TextView {
        updateBar = TextView(this).apply {
            textSize = 10f
            typeface = Typeface.MONOSPACE
            gravity = Gravity.CENTER
            setTextColor(Ui.color(this@MainActivity, R.color.cream_dim))
            setPadding(0, Ui.dp(this@MainActivity, 10), 0, 0)
            text = ""
        }
        return updateBar
    }

    private fun checkUpdate() {
        if (updateChecked) return
        updateChecked = true
        updateBar.text = getString(R.string.update_checking)

        Updater.run(
            work = { Updater.check(BuildConfig.VERSION_NAME) },
            onDone = { release ->
                if (release == null) {
                    updateBar.text = getString(R.string.update_none, BuildConfig.VERSION_NAME)
                    updateBar.setOnClickListener(null)
                } else {
                    updateBar.text = getString(R.string.update_ready, release.version)
                    updateBar.setTextColor(Ui.color(this, R.color.blue_2))
                    updateBar.setOnClickListener { UpdateFlow.offer(this, release) }
                    UpdateFlow.offer(this, release)
                }
            },
            onError = {
                // молча: человек открыл приложение подключиться, а не
                // читать, что GitHub сегодня недоступен
                updateBar.text = getString(R.string.update_none, BuildConfig.VERSION_NAME)
            },
            post = { runOnUiThread(it) }
        )
    }

    private fun matchParent() = FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT
    )

    private fun matchWidth() = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
    )

    /* ------------------------------------------------------------------ */
    /* Поведение                                                           */
    /* ------------------------------------------------------------------ */

    private fun toggle() {
        when (EvaVpnService.status) {
            EvaVpnService.Status.Started, EvaVpnService.Status.Starting -> stopTunnel()
            else -> {
                if (store.activeProfile() == null) {
                    noKey()
                    return
                }
                val intent = VpnService.prepare(this)
                if (intent != null) vpnPermission.launch(intent) else startTunnel()
            }
        }
    }

    /** Ключа нет — ведём туда, где его проще всего получить: во вход в кабинет. */
    private fun noKey() {
        toast(getString(R.string.error_no_key))
        startActivity(Intent(this, AccountActivity::class.java))
    }

    private fun startTunnel() = Tunnel.start(this)

    private fun stopTunnel() = Tunnel.stop(this)

    /* ------------------------------------------------------------------ */
    /* Выбор сервера                                                       */
    /* ------------------------------------------------------------------ */

    private fun pickServer() {
        val profiles = store.profiles()
        if (profiles.isEmpty()) {
            noKey()
            return
        }
        val (main, reserve) = Servers.split(profiles)
        val activeId = store.activeProfile()?.id

        val list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(Ui.dp(this@MainActivity, 18), 0, Ui.dp(this@MainActivity, 18), Ui.dp(this@MainActivity, 8))
        }
        var dialog: AlertDialog? = null

        fun group(items: List<Profile>) {
            val card = Ui.card(this)
            items.forEachIndexed { index, p ->
                if (index > 0) card.addView(Ui.divider(this))
                val label = Servers.label(p.name)
                val marker = TextView(this).apply {
                    text = if (p.id == activeId) "●" else "○"
                    setTextColor(Ui.color(this@MainActivity, if (p.id == activeId) R.color.blue_2 else R.color.cream_dim))
                }
                card.addView(Ui.row(this, label.place, label.purpose, marker).apply {
                    isClickable = true
                    setOnClickListener {
                        dialog?.dismiss()
                        if (Tunnel.select(this@MainActivity, store, p.id)) {
                            toast(getString(R.string.picker_switching, label.place))
                        }
                        render(EvaVpnService.status, EvaVpnService.lastError)
                    }
                })
            }
            list.addView(card)
        }

        if (main.isNotEmpty()) {
            list.addView(Ui.label(this, getString(R.string.picker_main)))
            group(main)
        }
        if (reserve.isNotEmpty()) {
            list.addView(Ui.label(this, getString(R.string.picker_reserve)))
            list.addView(Ui.hint(this, getString(R.string.picker_reserve_hint)))
            group(reserve)
        }

        dialog = AlertDialog.Builder(this)
            .setTitle(R.string.picker_title)
            .setView(ScrollView(this).apply { addView(list) })
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    /* ------------------------------------------------------------------ */
    /* Постоянный VPN                                                      */
    /* ------------------------------------------------------------------ */

    /**
     * Один раз после первого удачного подключения предлагаем включить
     * системный «Постоянный VPN». На телефоне это и автозапуск после
     * перезагрузки, и kill switch: свой приёмник загрузки здесь бесполезен —
     * без разрешения, которое даёт только окно, служба VPN не поднимется.
     */
    private fun offerAlwaysOn() {
        if (store.alwaysOnOffered() || EvaVpnService.alwaysOn) return
        store.setAlwaysOnOffered()
        AlertDialog.Builder(this)
            .setTitle(R.string.always_on_title)
            .setMessage(R.string.always_on_text)
            .setPositiveButton(R.string.always_on_open) { _, _ ->
                if (!Tunnel.openSystemVpnSettings(this)) toast(getString(R.string.always_on_unavailable))
            }
            .setNegativeButton(R.string.always_on_later, null)
            .show()
    }

    private fun render(s: EvaVpnService.Status, error: String?) {
        val profile = store.activeProfile()
        val running = s == EvaVpnService.Status.Started

        statusText.text = when (s) {
            EvaVpnService.Status.Started -> getString(R.string.status_connected_short)
            EvaVpnService.Status.Starting -> getString(R.string.status_starting)
            EvaVpnService.Status.Stopping -> getString(R.string.status_stopping)
            EvaVpnService.Status.Stopped -> getString(R.string.status_stopped)
        }
        statusText.setTextColor(
            Ui.color(this, if (running) R.color.blue_2 else R.color.cream_dim)
        )

        // Стрелка — только когда выбирать есть из чего: с одним ключом
        // она обещала бы список, которого нет
        val more = if (store.profiles().size > 1) " ▾" else ""
        subtitle.text = when {
            error != null -> error
            profile != null -> "// " + profile.name + more
            else -> getString(R.string.status_no_key)
        }

        val guard = ArrayList<String>()
        guard.add(getString(R.string.strip_tunnel))
        // IPv6 по умолчанию мимо туннеля, ничего не блокируется; отмечаем
        // только непривычное — когда его пустили в туннель
        if (store.ipv6()) guard.add(getString(R.string.strip_ipv6))
        if (store.splitMode() != Store.SPLIT_OFF) guard.add(getString(R.string.strip_split))
        strip.text = "// " + guard.joinToString(" · ")

        heart.connected = running
        heart.keyColor = parseColor(profile?.color)

        if (running) {
            offerAlwaysOn()
            if (healthSession != EvaVpnService.sessionId) {
                healthSession = EvaVpnService.sessionId
                healthChecked = false
                healthInFlight = false
            }
            if (!healthChecked) health.text = getString(R.string.health_tap)
        } else {
            healthChecked = false
            healthInFlight = false
            healthSession = -1L
            handler.removeCallbacksAndMessages(null)
            health.text = ""
        }

        keyValue.text = profile?.keyId ?: getString(R.string.status_no_key)

        if (error != null) toast(error)
    }

    /**
     * Спрашивает у собственного ядра, идёт ли через него трафик.
     *
     * Появилось не от любви к диагностике. Приложение писало «ЗАЩИЩЕНО»,
     * когда сервер по ключу не отвечал: туннель поднят, значок горит, а не
     * открывается ничего. Отличить это от «интернет пропал» человек не мог
     * никак — и мы трое суток чинили не то. Теперь приложение проверяет себя
     * само и пишет, что именно не так.
     */
    private fun checkHealth() {
        if (healthChecked) return
        if (EvaVpnService.status != EvaVpnService.Status.Started) return
        healthChecked = true
        healthInFlight = true
        val session = EvaVpnService.sessionId
        health.setTextColor(Ui.color(this, R.color.cream_dim))
        health.text = getString(R.string.health_checking)

        SelfTest.run(
            context = this,
            profile = EvaVpnService.runningProfile,
            timeoutSeconds = store.connectTimeout(),
            directAllowed = store.splitMode() != Store.SPLIT_INCLUDE || store.splitApps().isEmpty(),
            onDone = { result ->
                if (isDestroyed || EvaVpnService.status != EvaVpnService.Status.Started ||
                    session != EvaVpnService.sessionId) return@run
                healthInFlight = false
                statusText.text = getString(R.string.status_connected_short)
                statusText.setTextColor(Ui.color(this, R.color.blue_2))
                when {
                    result.tunnelOk -> {
                        health.setTextColor(Ui.color(this, R.color.cream_dim))
                        health.text = getString(R.string.health_ok, result.tunnelDetail)
                    }
                    result.directOk == false -> {
                        health.setTextColor(Ui.color(this, R.color.cream_dim))
                        health.text = getString(R.string.health_no_internet)
                    }
                    result.serverOk == false -> {
                        health.setTextColor(Ui.color(this, R.color.danger))
                        health.text = getString(R.string.health_server_dead, result.serverDetail)
                        statusText.setTextColor(Ui.color(this, R.color.danger))
                        statusText.text = getString(R.string.status_no_traffic)
                    }
                    else -> {
                        health.setTextColor(Ui.color(this, R.color.danger))
                        health.text = getString(R.string.health_no_server)
                        statusText.setTextColor(Ui.color(this, R.color.danger))
                        statusText.text = getString(R.string.status_no_traffic)
                    }
                }
            },
            post = { runOnUiThread(it) }
        )
    }

    private fun parseColor(hex: String?): Int = try {
        if (hex.isNullOrEmpty()) Ui.color(this, R.color.blue_2) else Color.parseColor(hex)
    } catch (e: Exception) {
        Ui.color(this, R.color.blue_2)
    }

    private fun copyKeyId() {
        val profile = store.activeProfile() ?: return
        val clip = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clip.setPrimaryClip(ClipData.newPlainText("EVA VPN", profile.keyId))
        toast(getString(R.string.key_id_copied))
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_SHORT).show()
}
