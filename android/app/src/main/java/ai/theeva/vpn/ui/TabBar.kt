package ai.theeva.vpn.ui

import ai.theeva.vpn.AccountActivity
import ai.theeva.vpn.MainActivity
import ai.theeva.vpn.MenuActivity
import ai.theeva.vpn.R
import android.app.Activity
import android.content.Intent
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Три вкладки внизу: главная, кабинет, настройки — как в приложении для
 * компьютера (владелец 11.12: «вторая снизу — личный кабинет, третья —
 * настройки и всё остальное»).
 *
 * Вкладка — отдельный экран, а переход между ними без анимации и без
 * копий в стеке: уже открытый экран поднимается наверх, а не создаётся
 * заново, и «назад» не листает вкладки по кругу.
 */
object TabBar {

    enum class Tab(val screen: Class<out Activity>, val glyph: String, val title: Int) {
        HOME(MainActivity::class.java, "♡", R.string.tab_home),
        ACCOUNT(AccountActivity::class.java, "◯", R.string.tab_account),
        SETTINGS(MenuActivity::class.java, "⚙", R.string.tab_settings)
    }

    fun build(activity: Activity, current: Tab): View {
        val bar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(Ui.dp(activity, 5), Ui.dp(activity, 5), Ui.dp(activity, 5), Ui.dp(activity, 5))
            background = Ui.rounded(activity, R.color.panel, 22)
            elevation = Ui.dp(activity, 6).toFloat()
        }
        for (tab in Tab.values()) {
            val on = tab == current
            val item = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setPadding(0, Ui.dp(activity, 7), 0, Ui.dp(activity, 7))
                if (on) background = Ui.rounded(activity, R.color.blue_soft, 17)
                isClickable = true
                contentDescription = activity.getString(tab.title)
                setOnClickListener { open(activity, tab, current) }
            }
            val tint = Ui.color(activity, if (on) R.color.blue_2 else R.color.cream_dim)
            item.addView(TextView(activity).apply {
                text = tab.glyph
                textSize = 18f
                gravity = Gravity.CENTER
                setTextColor(tint)
            })
            item.addView(TextView(activity).apply {
                text = activity.getString(tab.title)
                textSize = 11f
                typeface = Ui.medium
                gravity = Gravity.CENTER
                setTextColor(tint)
            })
            bar.addView(item, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        }
        return bar
    }

    private fun open(activity: Activity, tab: Tab, current: Tab) {
        if (tab == current) return
        activity.startActivity(
            Intent(activity, tab.screen).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_NO_ANIMATION)
        )
        @Suppress("DEPRECATION")
        activity.overridePendingTransition(0, 0)
    }
}
