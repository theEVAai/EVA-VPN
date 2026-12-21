package ai.theeva.vpn

import ai.theeva.vpn.bg.EvaVpnService
import ai.theeva.vpn.core.Store
import ai.theeva.vpn.core.Updater
import ai.theeva.vpn.ui.EvaScreenActivity
import ai.theeva.vpn.ui.Messages
import ai.theeva.vpn.ui.Tunnel
import ai.theeva.vpn.ui.Ui
import ai.theeva.vpn.ui.UpdateFlow
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog

/**
 * Настройки.
 *
 * Сверху то, что трогают: версия и обновление. Ниже — сеть, которую трогать
 * не нужно, пока всё работает. Внизу передача ключа и его номер: именно
 * номер спрашивают в поддержке, поэтому он лежит там, где его легко найти
 * и нельзя задеть случайно.
 */
class SettingsActivity : EvaScreenActivity() {

    override val screenTitle: String
        get() = getString(R.string.settings_title)

    private lateinit var store: Store
    private lateinit var versionRow: LinearLayout
    private lateinit var versionCard: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)

        /* ---------------- версия и обновление ---------------- */
        content.addView(Ui.label(this, getString(R.string.settings_version_label)))
        versionCard = Ui.card(this)
        content.addView(versionCard)
        renderVersion(getString(R.string.settings_version_idle))

        versionCard.addView(Ui.divider(this))
        versionCard.addView(
            Ui.toggleRow(
                this,
                getString(R.string.settings_auto_update),
                getString(R.string.settings_auto_update_hint),
                store.autoUpdate()
            ) { store.setAutoUpdate(it) }
        )

        /* ---------------- подключение ---------------- */
        content.addView(Ui.label(this, getString(R.string.settings_connection_label)))
        val connection = Ui.card(this)
        content.addView(connection)
        connection.addView(
            Ui.toggleRow(
                this,
                getString(R.string.settings_auto_connect),
                getString(R.string.settings_auto_connect_hint),
                store.autoConnect()
            ) { store.setAutoConnect(it) }
        )
        connection.addView(Ui.divider(this))
        connection.addView(
            Ui.toggleRow(
                this,
                getString(R.string.settings_roblox),
                getString(R.string.settings_roblox_hint),
                store.robloxGuard()
            ) { on ->
                store.setRobloxGuard(on)
                // Настройка живёт в конфигурации ядра: включённый VPN
                // перезапускаем, при выключенном ставим или снимаем заглушку
                if (Tunnel.running()) Tunnel.restart(this) else EvaVpnService.guard(this)
            }
        )
        connection.addView(Ui.divider(this))
        connection.addView(
            Ui.navRow(
                this,
                getString(R.string.always_on_title),
                getString(R.string.settings_always_on_hint),
                {
                    if (!Tunnel.openSystemVpnSettings(this)) toast(getString(R.string.always_on_unavailable))
                }
            )
        )

        /* ---------------- сеть ---------------- */
        content.addView(Ui.label(this, getString(R.string.settings_network_label)))
        val network = Ui.card(this)
        content.addView(network)

        val timeoutRow = Ui.navRow(
            this,
            getString(R.string.settings_connect_timeout),
            getString(R.string.settings_connect_timeout_hint, store.connectTimeout()),
            {
                val values = intArrayOf(15, 30, 60, 120)
                AlertDialog.Builder(this)
                    .setTitle(R.string.settings_connect_timeout)
                    .setSingleChoiceItems(
                        values.map { getString(R.string.settings_timeout_seconds, it) }.toTypedArray(),
                        values.indexOf(store.connectTimeout())
                    ) { dialog, index ->
                        store.setConnectTimeout(values[index])
                        dialog.dismiss()
                        recreate()
                    }
                    .setNegativeButton(android.R.string.cancel, null)
                    .show()
            }
        )
        network.addView(timeoutRow)
        network.addView(Ui.divider(this))

        network.addView(
            Ui.toggleRow(
                this,
                getString(R.string.settings_ipv6),
                getString(R.string.settings_ipv6_hint),
                store.ipv6()
            ) { store.setIpv6(it) }
        )
        network.addView(Ui.divider(this))
        network.addView(
            fieldRow(
                getString(R.string.settings_mtu),
                store.mtu().toString(),
                InputType.TYPE_CLASS_NUMBER
            ) { text ->
                val value = text.toIntOrNull()
                // Верхняя граница не 1500: стек завершает соединение у себя,
                // наружу пакет уходит обычного размера. Нижняя оставлена на
                // случай, когда канал и правда узкий.
                if (value != null && value in 1000..9000) store.setMtu(value)
            }
        )
        network.addView(Ui.divider(this))
        network.addView(
            fieldRow(
                getString(R.string.settings_dns_remote),
                store.dnsRemote(),
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            ) { store.setDnsRemote(it.trim()) }
        )
        network.addView(Ui.divider(this))
        network.addView(
            fieldRow(
                getString(R.string.settings_dns_direct),
                store.dnsDirect(),
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            ) { store.setDnsDirect(it.trim()) }
        )
        content.addView(Ui.hint(this, getString(R.string.settings_restart_hint)))

        /* ---------------- ключ ---------------- */
        content.addView(Ui.label(this, getString(R.string.settings_key_label)))
        val keys = Ui.card(this)
        content.addView(keys)

        keys.addView(
            Ui.navRow(
                this,
                getString(R.string.settings_share),
                getString(R.string.settings_share_hint),
                {
                    if (store.activeProfile() == null) toast(getString(R.string.error_no_key))
                    else startActivity(Intent(this, ShareActivity::class.java))
                }
            )
        )
        keys.addView(Ui.divider(this))
        keys.addView(
            Ui.navRow(
                this,
                getString(R.string.menu_keys),
                getString(R.string.settings_keys_hint),
                { startActivity(Intent(this, KeysActivity::class.java)) }
            )
        )

        /* ---------------- номер ключа ---------------- */
        content.addView(Ui.spacer(this, 18))
        content.addView(
            TextView(this).apply {
                text = getString(R.string.key_id_label)
                setTextColor(Ui.color(this@SettingsActivity, R.color.cream_dim))
                textSize = 10f
                typeface = Typeface.MONOSPACE
            }
        )

        val profile = store.activeProfile()
        content.addView(
            TextView(this).apply {
                text = profile?.keyId ?: getString(R.string.status_no_key)
                setTextColor(Ui.color(this@SettingsActivity, R.color.cream))
                textSize = 12f
                typeface = Typeface.MONOSPACE
                setPadding(0, Ui.dp(this@SettingsActivity, 4), 0, 0)
                setTextIsSelectable(true)
                setOnClickListener {
                    val id = profile?.keyId ?: return@setOnClickListener
                    val clip = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                    clip.setPrimaryClip(ClipData.newPlainText(getString(R.string.app_name), id))
                    toast(getString(R.string.key_id_copied))
                }
            }
        )
    }

    /* ------------------------------------------------------------------ */
    /* Версия                                                              */
    /* ------------------------------------------------------------------ */

    private fun renderVersion(hint: String) {
        if (::versionRow.isInitialized) versionCard.removeView(versionRow)

        val check = Ui.ghost(this, getString(R.string.settings_check))
        check.textSize = 10f
        check.setOnClickListener { checkUpdate(check) }

        versionRow = Ui.row(
            this,
            getString(R.string.settings_version, BuildConfig.VERSION_NAME),
            hint,
            check
        )
        versionCard.addView(versionRow, 0)
    }

    private fun checkUpdate(button: android.widget.Button) {
        button.isEnabled = false
        button.text = getString(R.string.settings_checking)

        Updater.run(
            work = { Updater.check(BuildConfig.VERSION_NAME) },
            onDone = { release ->
                button.isEnabled = true
                button.text = getString(R.string.settings_check)
                if (release == null) {
                    renderVersion(getString(R.string.settings_version_latest))
                    toast(getString(R.string.settings_version_latest))
                } else {
                    renderVersion(getString(R.string.update_found, release.version))
                    UpdateFlow.offer(this, release)
                }
            },
            onError = { error ->
                button.isEnabled = true
                button.text = getString(R.string.settings_check)
                renderVersion(Messages.of(this, error))
            },
            post = { runOnUiThread(it) }
        )
    }

    /* ------------------------------------------------------------------ */
    /* Поле с сохранением по мере ввода                                    */
    /* ------------------------------------------------------------------ */

    /**
     * Значение записывается сразу при наборе, без кнопки «сохранить».
     * Кнопка здесь была бы ловушкой: человек меняет адрес DNS, выходит и
     * потом ищет, почему ничего не поменялось.
     */
    private fun fieldRow(
        title: String,
        value: String,
        inputType: Int,
        onChange: (String) -> Unit
    ): LinearLayout {
        val field = EditText(this).apply {
            setText(value)
            setTextColor(Ui.color(this@SettingsActivity, R.color.cream))
            textSize = 13f
            typeface = Typeface.MONOSPACE
            setInputType(inputType)
            setBackgroundColor(android.graphics.Color.TRANSPARENT)
            gravity = android.view.Gravity.END
            layoutParams = LinearLayout.LayoutParams(
                Ui.dp(this@SettingsActivity, 140),
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
            addTextChangedListener(object : TextWatcher {
                override fun afterTextChanged(s: Editable?) = onChange(s?.toString().orEmpty())
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            })
        }
        return Ui.row(this, title, null, field)
    }
}
