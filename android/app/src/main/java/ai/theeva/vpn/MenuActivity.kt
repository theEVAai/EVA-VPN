package ai.theeva.vpn

import ai.theeva.vpn.core.Store
import ai.theeva.vpn.ui.EvaScreenActivity
import ai.theeva.vpn.ui.TabBar
import ai.theeva.vpn.ui.Ui
import android.content.Intent
import android.os.Bundle
import android.widget.LinearLayout

/**
 * Вкладка «Настройки» (владелец 11.12: «третья — настройки и всё остальное»).
 * Те же группы, что в приложении для компьютера: подключение, ключи,
 * приложение. Кабинет — своя вкладка, здесь его нет.
 */
class MenuActivity : EvaScreenActivity() {

    override val screenTitle: String
        get() = getString(R.string.menu_title)

    override val tab: TabBar.Tab
        get() = TabBar.Tab.SETTINGS

    private lateinit var store: Store
    private lateinit var connection: LinearLayout
    private lateinit var keys: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)

        content.addView(Ui.label(this, getString(R.string.menu_connection_label)))
        connection = Ui.card(this)
        content.addView(connection)

        content.addView(Ui.label(this, getString(R.string.menu_keys_label)))
        keys = Ui.card(this)
        content.addView(keys)

        content.addView(Ui.label(this, getString(R.string.menu_access_label)))
        val app = Ui.card(this)
        content.addView(app)
        app.addView(
            Ui.navRow(this, getString(R.string.menu_support), getString(R.string.menu_support_hint)) {
                open(SupportActivity::class.java)
            }
        )
        app.addView(Ui.divider(this))
        app.addView(
            Ui.navRow(this, getString(R.string.menu_log), getString(R.string.menu_log_hint)) {
                open(LogActivity::class.java)
            }
        )
    }

    override fun onResume() {
        super.onResume()
        renderLive()
    }

    /** Карточки с числами перечитываются каждый раз: числа в них живые. */
    private fun renderLive() {
        connection.removeAllViews()
        connection.addView(
            Ui.navRow(this, getString(R.string.menu_settings), getString(R.string.menu_settings_hint)) {
                open(SettingsActivity::class.java)
            }
        )
        connection.addView(Ui.divider(this))
        val rules = store.enabledModules().size + store.userRules().size
        connection.addView(
            Ui.navRow(this, getString(R.string.menu_rules), getString(R.string.menu_rules_hint, rules)) {
                open(RulesActivity::class.java)
            }
        )
        connection.addView(Ui.divider(this))
        val apps = store.splitApps().size
        val appsHint = when (store.splitMode()) {
            Store.SPLIT_EXCLUDE -> getString(R.string.menu_apps_exclude, apps)
            Store.SPLIT_INCLUDE -> getString(R.string.menu_apps_include, apps)
            else -> getString(R.string.apps_mode_off)
        }
        connection.addView(Ui.navRow(this, getString(R.string.menu_apps), appsHint) { open(AppsActivity::class.java) })

        keys.removeAllViews()
        val keyCount = store.profiles().size
        keys.addView(
            Ui.navRow(
                this,
                getString(R.string.menu_keys),
                if (keyCount == 0) getString(R.string.keys_empty) else getString(R.string.menu_keys_hint, keyCount)
            ) { open(KeysActivity::class.java) }
        )
    }

    private fun open(target: Class<*>) {
        startActivity(Intent(this, target))
    }
}
