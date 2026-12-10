package ai.theeva.vpn

import ai.theeva.vpn.core.Store
import ai.theeva.vpn.ui.EvaScreenActivity
import ai.theeva.vpn.ui.Ui
import android.content.Intent
import android.os.Bundle
import android.widget.LinearLayout

/**
 * Меню.
 *
 * Раньше разделы висели тремя кнопками под сердцем и занимали главный экран
 * ради того, что открывают раз в месяц. Теперь всё это живёт за одной
 * кнопкой в левом верхнем углу, а главный экран снова про одно действие —
 * включить или выключить.
 */
class MenuActivity : EvaScreenActivity() {

    override val screenTitle: String
        get() = getString(R.string.menu_title)

    private lateinit var store: Store
    private lateinit var card: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)

        card = Ui.card(this)
        content.addView(card)

        content.addView(Ui.label(this, getString(R.string.menu_access_label)))
        val account = Ui.card(this)
        content.addView(account)

        account.addView(
            Ui.navRow(
                this,
                getString(R.string.menu_account),
                getString(R.string.menu_account_hint),
                { open(AccountActivity::class.java) }
            )
        )
        account.addView(Ui.divider(this))
        account.addView(
            Ui.navRow(
                this,
                getString(R.string.menu_support),
                getString(R.string.menu_support_hint),
                { open(SupportActivity::class.java) }
            )
        )
        account.addView(Ui.divider(this))
        account.addView(
            Ui.navRow(
                this,
                getString(R.string.menu_log),
                getString(R.string.menu_log_hint),
                { open(LogActivity::class.java) }
            )
        )
        account.addView(Ui.divider(this))
        account.addView(
            Ui.navRow(
                this,
                getString(R.string.menu_settings),
                getString(R.string.menu_settings_hint),
                { open(SettingsActivity::class.java) }
            )
        )
    }

    override fun onResume() {
        super.onResume()
        renderTop()
    }

    /** Верхняя карточка перечитывается каждый раз: числа в ней живые. */
    private fun renderTop() {
        card.removeAllViews()

        val keyCount = store.profiles().size
        card.addView(
            Ui.navRow(
                this,
                getString(R.string.menu_keys),
                if (keyCount == 0) getString(R.string.keys_empty)
                else getString(R.string.menu_keys_hint, keyCount),
                { open(KeysActivity::class.java) }
            )
        )
        card.addView(Ui.divider(this))

        val rules = store.enabledModules().size + store.userRules().size
        card.addView(
            Ui.navRow(
                this,
                getString(R.string.menu_rules),
                getString(R.string.menu_rules_hint, rules),
                { open(RulesActivity::class.java) }
            )
        )
        card.addView(Ui.divider(this))

        val apps = store.splitApps().size
        val appsHint = when (store.splitMode()) {
            Store.SPLIT_EXCLUDE -> getString(R.string.menu_apps_exclude, apps)
            Store.SPLIT_INCLUDE -> getString(R.string.menu_apps_include, apps)
            else -> getString(R.string.apps_mode_off)
        }
        card.addView(
            Ui.navRow(this, getString(R.string.menu_apps), appsHint, { open(AppsActivity::class.java) })
        )
    }

    private fun open(target: Class<*>) {
        startActivity(Intent(this, target))
    }
}
