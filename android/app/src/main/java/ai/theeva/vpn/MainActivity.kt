package ai.theeva.vpn

import ai.theeva.vpn.bg.EvaVpnService
import ai.theeva.vpn.core.AccountSync
import ai.theeva.vpn.core.Ping
import ai.theeva.vpn.core.Profile
import ai.theeva.vpn.core.SelfTest
import ai.theeva.vpn.core.Servers
import ai.theeva.vpn.core.Site
import ai.theeva.vpn.core.Store
import ai.theeva.vpn.core.Updater
import ai.theeva.vpn.ui.ConnectBar
import ai.theeva.vpn.ui.TabBar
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
 * Главный экран — как в приложении для компьютера (владелец 11.12).
 *
 * Сверху статус, под ним серверы подписки списком: флаг, город и пинг, без
 * VLESS/TCP/REALITY, — сервер меняется одним касанием. Ниже ID ключа с
 * глазиком, внизу ползунок подключения с сердцем вместо кружка и вкладки:
 * главная, кабинет, настройки.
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
    private lateinit var connect: ConnectBar
    private lateinit var statusText: TextView
    private lateinit var subtitle: TextView
    private lateinit var strip: TextView
    private lateinit var keyValue: TextView
    private lateinit var eye: TextView
    private lateinit var serverList: LinearLayout
    private lateinit var serverCount: TextView
    /** Пинг каждого ключа, мс (Ping.kt); null — не ответил */
    private val pings = HashMap<String, Int?>()
    private var pingedAt = 0L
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
            if (!Tunnel.running()) EvaVpnService.guard(this)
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
                refreshPings(force = true)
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
        refreshPings()
    }

    /* ------------------------------------------------------------------ */
    /* Разметка                                                            */
    /* ------------------------------------------------------------------ */

    private fun buildRoot(): View {
        val root = FrameLayout(this)
        root.setBackgroundColor(Ui.color(this, R.color.black))

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            clipChildren = false
            setPadding(Ui.dp(this@MainActivity, 16), 0, Ui.dp(this@MainActivity, 16), Ui.dp(this@MainActivity, 12))
        }

        column.addView(buildTopBar())
        column.addView(buildStrip())

        statusText = TextView(this).apply {
            textSize = 34f
            typeface = Ui.display
            setTextColor(Ui.color(this@MainActivity, R.color.cream))
            setPadding(0, Ui.dp(this@MainActivity, 6), 0, 0)
        }
        column.addView(statusText, matchWidth())

        subtitle = TextView(this).apply {
            textSize = 12f
            typeface = Typeface.MONOSPACE
            maxLines = 1
            setTextColor(Ui.color(this@MainActivity, R.color.cream_dim))
            setPadding(0, Ui.dp(this@MainActivity, 4), 0, 0)
        }
        column.addView(subtitle, matchWidth())

        health = TextView(this).apply {
            textSize = 11f
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@MainActivity, R.color.cream_dim))
            setPadding(0, Ui.dp(this@MainActivity, 4), 0, 0)
            text = ""
            setOnClickListener {
                if (healthInFlight) return@setOnClickListener
                healthChecked = false
                checkHealth()
            }
        }
        column.addView(health, matchWidth())

        column.addView(buildServersHead())
        serverList = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(
            ScrollView(this).apply { addView(serverList); isVerticalScrollBarEnabled = false },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        )

        column.addView(buildKeyBox(), matchWidth().apply { topMargin = Ui.dp(this@MainActivity, 10) })

        connect = ConnectBar(this)
        connect.setOnClickListener { toggle() }
        column.addView(connect, matchWidth().apply { topMargin = Ui.dp(this@MainActivity, 10) })

        column.addView(buildUpdateBar())
        column.addView(TabBar.build(this, TabBar.Tab.HOME), matchWidth().apply { topMargin = Ui.dp(this@MainActivity, 8) })

        root.addView(column, matchParent())
        return root
    }

    private fun buildTopBar(): View {
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(Ui.dp(this@MainActivity, 2), Ui.dp(this@MainActivity, 14), 0, Ui.dp(this@MainActivity, 4))
        }
        bar.addView(TextView(this).apply {
            text = getString(R.string.brand)
            textSize = 14f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Ui.color(this@MainActivity, R.color.cream))
        })
        bar.addView(TextView(this).apply {
            text = "v" + BuildConfig.VERSION_NAME
            textSize = 10f
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@MainActivity, R.color.blue_2))
            background = Ui.rounded(this@MainActivity, R.color.panel, 6)
            setPadding(Ui.dp(this@MainActivity, 6), Ui.dp(this@MainActivity, 2), Ui.dp(this@MainActivity, 6), Ui.dp(this@MainActivity, 2))
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            leftMargin = Ui.dp(this@MainActivity, 8)
        })
        bar.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
        bar.addView(iconButton("↗", getString(R.string.share_title)) {
            if (store.activeProfile() == null) toast(getString(R.string.error_no_key))
            else startActivity(Intent(this, ShareActivity::class.java))
        })
        return bar
    }

    private fun iconButton(glyph: String, description: String, onClick: () -> Unit): View =
        TextView(this).apply {
            text = glyph
            textSize = 17f
            gravity = Gravity.CENTER
            contentDescription = description
            setTextColor(Ui.color(this@MainActivity, R.color.cream))
            val side = Ui.dp(this@MainActivity, 38)
            layoutParams = LinearLayout.LayoutParams(side, side)
            background = Ui.rounded(this@MainActivity, R.color.panel, 12)
            setOnClickListener { onClick() }
        }

    /** Подпись над списком: «// серверы 5» и ссылка на все ключи */
    private fun buildServersHead(): View {
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(Ui.dp(this@MainActivity, 2), Ui.dp(this@MainActivity, 14), 0, Ui.dp(this@MainActivity, 6))
        }
        head.addView(TextView(this).apply {
            text = getString(R.string.home_servers)
            textSize = 10f
            letterSpacing = 0.12f
            isAllCaps = true
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@MainActivity, R.color.faint))
        })
        serverCount = TextView(this).apply {
            textSize = 10f
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@MainActivity, R.color.faint))
            setPadding(Ui.dp(this@MainActivity, 8), 0, 0, 0)
        }
        head.addView(serverCount, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        head.addView(TextView(this).apply {
            text = getString(R.string.home_all_keys)
            textSize = 13f
            typeface = Ui.medium
            setTextColor(Ui.color(this@MainActivity, R.color.blue_2))
            setOnClickListener { startActivity(Intent(this@MainActivity, KeysActivity::class.java)) }
        })
        return head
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

    /**
     * Плашка с ID активного ключа. Глазик размывает его, как пароль
     * (владелец 11.12), — на Android 12+ настоящим размытием, раньше точками.
     */
    private fun buildKeyBox(): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(Ui.dp(this@MainActivity, 14), Ui.dp(this@MainActivity, 4), Ui.dp(this@MainActivity, 4), Ui.dp(this@MainActivity, 4))
            background = Ui.rounded(this@MainActivity, R.color.panel, 14)
        }
        box.addView(TextView(this).apply {
            text = getString(R.string.key_id_label)
            textSize = 9f
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@MainActivity, R.color.faint))
            setPadding(0, 0, Ui.dp(this@MainActivity, 8), 0)
        })
        keyValue = TextView(this).apply {
            textSize = 11f
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@MainActivity, R.color.cream))
            maxLines = 1
            ellipsize = android.text.TextUtils.TruncateAt.END
            setOnClickListener { copyKeyId() }
        }
        box.addView(keyValue, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        eye = TextView(this).apply {
            textSize = 16f
            gravity = Gravity.CENTER
            setTextColor(Ui.color(this@MainActivity, R.color.cream_dim))
            val side = Ui.dp(this@MainActivity, 40)
            layoutParams = LinearLayout.LayoutParams(side, side)
            setOnClickListener {
                store.setKeyIdHidden(!store.keyIdHidden())
                render(EvaVpnService.status, null)
            }
        }
        box.addView(eye)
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
            setTextColor(Ui.color(this@MainActivity, R.color.faint))
            setPadding(0, Ui.dp(this@MainActivity, 8), 0, 0)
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
    /* Серверы на главном                                                  */
    /* ------------------------------------------------------------------ */

    /**
     * Серверы подписки из кабинета, ниже резервы и свои ключи. Касание по
     * строке — и сервер сменён (владелец 11.12: «чтобы это было в один клик»).
     */
    private fun renderServers() {
        serverList.removeAllViews()
        val profiles = store.profiles()
        serverCount.text = if (profiles.isEmpty()) "" else profiles.size.toString()
        if (profiles.isEmpty()) {
            serverList.addView(Ui.card(this).apply {
                addView(Ui.hint(this@MainActivity, getString(R.string.home_empty)).apply {
                    setPadding(Ui.dp(this@MainActivity, 14), Ui.dp(this@MainActivity, 14), Ui.dp(this@MainActivity, 14), Ui.dp(this@MainActivity, 4))
                })
                addView(Ui.primary(this@MainActivity, getString(R.string.home_sign_in)).apply {
                    setOnClickListener { noKey() }
                }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    setMargins(Ui.dp(this@MainActivity, 14), Ui.dp(this@MainActivity, 6), Ui.dp(this@MainActivity, 14), Ui.dp(this@MainActivity, 14))
                })
            })
            return
        }
        val account = profiles.filter { it.source == Store.SOURCE_ACCOUNT }
        val own = profiles.filter { it.source != Store.SOURCE_ACCOUNT }
        val (main, reserve) = Servers.split(account)
        val activeId = store.activeProfile()?.id
        main.forEach { serverList.addView(serverRow(it, activeId)) }
        if (reserve.isNotEmpty()) {
            serverList.addView(Ui.label(this, getString(R.string.picker_reserve)))
            reserve.forEach { serverList.addView(serverRow(it, activeId)) }
        }
        if (own.isNotEmpty()) {
            if (account.isNotEmpty()) serverList.addView(Ui.label(this, getString(R.string.home_own_keys)))
            own.forEach { serverList.addView(serverRow(it, activeId)) }
        }
    }

    private fun serverRow(p: Profile, activeId: String?): View {
        val active = p.id == activeId
        val label = Servers.label(p.name)
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(Ui.dp(this@MainActivity, 14), Ui.dp(this@MainActivity, 12), Ui.dp(this@MainActivity, 12), Ui.dp(this@MainActivity, 12))
            background = GradientDrawable().apply {
                cornerRadius = Ui.dp(this@MainActivity, 14).toFloat()
                setColor(Ui.color(this@MainActivity, R.color.panel))
                if (active) setStroke(Ui.dp(this@MainActivity, 2), parseColor(p.color))
            }
            isClickable = true
            setOnClickListener {
                if (active) return@setOnClickListener
                if (Tunnel.select(this@MainActivity, store, p.id)) toast(getString(R.string.picker_switching, label.place))
                render(EvaVpnService.status, null)
            }
        }
        val names = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        names.addView(TextView(this).apply {
            text = label.place
            textSize = 16f
            typeface = Ui.medium
            maxLines = 1
            setTextColor(Ui.color(this@MainActivity, R.color.cream))
        })
        if (label.purpose.isNotEmpty()) names.addView(TextView(this).apply {
            text = label.purpose
            textSize = 11.5f
            setTextColor(Ui.color(this@MainActivity, R.color.cream_dim))
        })
        row.addView(names, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val ms = pings[p.id]
        row.addView(TextView(this).apply {
            text = if (ms != null) getString(R.string.home_ping_ms, ms) else "—"
            textSize = 12f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Ui.color(this@MainActivity, when {
                ms == null -> R.color.faint
                ms < 90 -> R.color.good
                ms < 180 -> R.color.warn
                else -> R.color.danger
            }))
            setPadding(Ui.dp(this@MainActivity, 8), 0, Ui.dp(this@MainActivity, 10), 0)
        })
        row.addView(TextView(this).apply {
            text = if (active) "✓" else ""
            textSize = 12f
            gravity = Gravity.CENTER
            setTextColor(android.graphics.Color.WHITE)
            val side = Ui.dp(this@MainActivity, 22)
            layoutParams = LinearLayout.LayoutParams(side, side)
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                if (active) setColor(parseColor(p.color))
                else setStroke(Ui.dp(this@MainActivity, 2), Ui.color(this@MainActivity, R.color.line))
            }
        })
        return LinearLayout(this).apply {
            setPadding(0, 0, 0, Ui.dp(this@MainActivity, 6))
            addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
    }

    /** Пинг всех серверов — при открытии экрана, не чаще раза в минуту. */
    private fun refreshPings(force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - pingedAt < 60_000) return
        pingedAt = now
        Ping.all(store.profiles()) { id, ms ->
            if (isDestroyed) return@all
            pings[id] = ms
            renderServers()
        }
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

        val keyColor = parseColor(profile?.color)
        statusText.text = when (s) {
            EvaVpnService.Status.Started -> getString(R.string.status_connected_short)
            EvaVpnService.Status.Starting -> getString(R.string.status_starting)
            EvaVpnService.Status.Stopping -> getString(R.string.status_stopping)
            EvaVpnService.Status.Stopped -> getString(R.string.status_stopped)
        }
        statusText.setTextColor(if (running) keyColor else Ui.color(this, R.color.cream))

        subtitle.text = when {
            error != null -> error
            profile != null -> "// " + profile.name
            else -> getString(R.string.status_no_key)
        }

        connect.set(
            when (s) {
                EvaVpnService.Status.Started -> ConnectBar.State.ON
                EvaVpnService.Status.Starting, EvaVpnService.Status.Stopping -> ConnectBar.State.BUSY
                EvaVpnService.Status.Stopped -> ConnectBar.State.OFF
            },
            getString(when (s) {
                EvaVpnService.Status.Started -> R.string.connect_on
                EvaVpnService.Status.Starting -> R.string.connect_starting
                EvaVpnService.Status.Stopping -> R.string.connect_stopping
                EvaVpnService.Status.Stopped -> R.string.connect_off
            }),
            keyColor
        )

        val guard = ArrayList<String>()
        guard.add(getString(R.string.strip_tunnel))
        // IPv6 по умолчанию мимо туннеля, ничего не блокируется; отмечаем
        // только непривычное — когда его пустили в туннель
        if (store.ipv6()) guard.add(getString(R.string.strip_ipv6))
        if (store.splitMode() != Store.SPLIT_OFF) guard.add(getString(R.string.strip_split))
        strip.text = "// " + guard.joinToString(" · ")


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
        val hidden = store.keyIdHidden() && profile != null
        eye.text = if (hidden) "◡" else "◉"
        eye.contentDescription = getString(if (hidden) R.string.key_id_show else R.string.key_id_hide)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            keyValue.setRenderEffect(
                if (hidden) android.graphics.RenderEffect.createBlurEffect(14f, 14f, android.graphics.Shader.TileMode.CLAMP) else null
            )
        } else if (hidden) {
            keyValue.text = "•".repeat(minOf(profile?.keyId?.length ?: 0, 36))
        }

        renderServers()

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
