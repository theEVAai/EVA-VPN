package ai.theeva.vpn

import ai.theeva.vpn.core.AccountSync
import ai.theeva.vpn.core.Failure
import ai.theeva.vpn.core.Reason
import ai.theeva.vpn.core.Site
import ai.theeva.vpn.core.Store
import ai.theeva.vpn.ui.EvaScreenActivity
import ai.theeva.vpn.ui.TabBar
import ai.theeva.vpn.ui.Messages
import ai.theeva.vpn.ui.Tunnel
import ai.theeva.vpn.ui.Ui
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.graphics.Typeface

/**
 * Личный кабинет.
 *
 * Сайт отдаёт приложению обычную сессионную куку — ту же, что браузеру,
 * поэтому отдельного «мобильного API» не понадобилось. Смысл экрана один:
 * человек входит один раз, а ключи дальше приезжают сами — сразу после
 * входа и при каждом запуске приложения (core/AccountSync.kt).
 *
 * Кроме входа здесь то же, что в кабинете настольного клиента: баланс и
 * дни, лояльность, свежая новость и переход в поддержку. Пополнение — на
 * сайте: платёжные страницы провайдеров живут только там.
 */
class AccountActivity : EvaScreenActivity() {

    override val screenTitle: String
        get() = getString(R.string.account_title)

    override val tab: TabBar.Tab
        get() = TabBar.Tab.ACCOUNT

    private lateinit var store: Store

    // Вход через сайт: опрос идёт, пока экран жив и заявка не закрыта
    private val handler = Handler(Looper.getMainLooper())
    private var linkToken: String? = null

    /** Всё, что показывает кабинет, одним фоновым запросом. */
    private class Dashboard(val account: Site.Account, val news: Site.News?, val loyalty: Site.Loyalty?)

    override fun onDestroy() {
        linkToken = null
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)
        render()
    }

    private fun render() {
        content.removeAllViews()
        if (store.session() == null) renderLogin() else renderAccount()
    }

    private fun wide(view: View) {
        content.addView(
            view,
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        )
    }

    /* ------------------------------------------------------------------ */
    /* Вход                                                                */
    /* ------------------------------------------------------------------ */

    private fun renderLogin() {
        content.addView(Ui.hint(this, getString(R.string.account_login_hint)))

        val email = Ui.input(this, getString(R.string.account_email)).apply {
            setText(store.accountEmail().orEmpty())
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
        }
        content.addView(email)
        content.addView(Ui.spacer(this, 8))

        val password = Ui.input(this, getString(R.string.account_password)).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        content.addView(password)
        content.addView(Ui.spacer(this, 8))

        // Поле кода показываем сразу, но подписываем как необязательное:
        // просить его только после отказа значило бы, что у человека с
        // двухфакторной защитой первый вход всегда заканчивается ошибкой.
        val code = Ui.input(this, getString(R.string.account_code)).apply {
            inputType = InputType.TYPE_CLASS_NUMBER
        }
        content.addView(code)
        content.addView(Ui.spacer(this, 12))

        val enter = Ui.primary(this, getString(R.string.account_enter))
        wide(enter)
        enter.setOnClickListener {
            val mail = email.text.toString().trim()
            val pass = password.text.toString()
            if (mail.isEmpty() || pass.isEmpty()) {
                toast(getString(R.string.account_fill))
                return@setOnClickListener
            }
            login(enter, mail, pass, code)
        }

        // Без пароля (Telegram, Google) войти можно только через сайт
        content.addView(Ui.spacer(this, 12))
        val viaSite = Ui.ghost(this, getString(R.string.account_link))
        viaSite.setOnClickListener { startLink(viaSite) }
        wide(viaSite)
        content.addView(Ui.hint(this, getString(R.string.account_link_hint)))

        content.addView(Ui.spacer(this, 12))
        val site = Ui.ghost(this, getString(R.string.account_register))
        site.setOnClickListener { openSite("/login") }
        wide(site)
    }

    private fun startLink(button: Button) {
        button.isEnabled = false
        Site.run(
            work = { Site.linkStart(Build.MODEL ?: "Android") },
            onDone = { started ->
                linkToken = started.pollToken
                content.removeAllViews()
                content.addView(Ui.hint(this, getString(R.string.account_link_wait)))
                content.addView(Ui.row(this, started.code, null, null))
                val cancel = Ui.ghost(this, getString(R.string.account_link_cancel))
                cancel.setOnClickListener {
                    linkToken = null
                    handler.removeCallbacksAndMessages(null)
                    render()
                }
                content.addView(cancel)
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(started.url)))
                } catch (e: Exception) {
                    toast(getString(R.string.account_no_browser))
                }
                pollLink(started.pollToken)
            },
            onError = { error ->
                button.isEnabled = true
                toast(Messages.of(this, error))
            },
            post = { runOnUiThread(it) }
        )
    }

    private fun pollLink(token: String) {
        handler.postDelayed({
            if (linkToken != token) return@postDelayed
            Site.run(
                work = {
                    if (!Site.linkPoll(store, token)) null
                    else runCatching { AccountSync.pull(store, askSite = true) }
                },
                onDone = { pulled ->
                    if (linkToken != token) return@run
                    if (pulled == null) {
                        pollLink(token)
                        return@run
                    }
                    linkToken = null
                    signedIn(pulled)
                },
                onError = { error ->
                    if (linkToken != token) return@run
                    linkToken = null
                    toast(Messages.of(this, error))
                    render()
                },
                post = { runOnUiThread(it) }
            )
        }, 2500)
    }

    /**
     * Ключи забираются в том же фоновом заходе, что и вход: человек входит
     * ради ключа, и экран «вы вошли, теперь нажмите ещё кнопку» был лишним
     * шагом, на котором многие останавливались.
     */
    private fun login(button: Button, mail: String, pass: String, code: EditText) {
        button.isEnabled = false
        button.text = getString(R.string.account_entering)

        Site.run(
            work = {
                Site.login(store, mail, pass, code.text.toString())
                runCatching { AccountSync.pull(store, askSite = true) }
            },
            onDone = { pulled -> signedIn(pulled) },
            onError = { error ->
                button.isEnabled = true
                button.text = getString(R.string.account_enter)
                toast(Messages.of(this, error))
            },
            post = { runOnUiThread(it) }
        )
    }

    /** Вход удался; ключей могло и не быть — например, тариф не оплачен. */
    private fun signedIn(pulled: Result<AccountSync.Result>) {
        pulled.fold(
            onSuccess = {
                Tunnel.followActive(this, store)
                toast(keysText(it))
            },
            onFailure = { toast(Messages.of(this, it)) }
        )
        render()
    }

    private fun keysText(r: AccountSync.Result): String =
        if (r.place.isEmpty()) getString(R.string.account_keys_ready, r.count)
        else getString(R.string.account_key_ready, r.place)

    /* ------------------------------------------------------------------ */
    /* Кабинет                                                             */
    /* ------------------------------------------------------------------ */

    private fun renderAccount() {
        val news = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(news)

        content.addView(Ui.label(this, getString(R.string.account_label)))
        val card = Ui.card(this)
        content.addView(card)
        card.addView(Ui.row(this, getString(R.string.account_loading), null, null))

        val actions = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        content.addView(actions)

        Site.run(
            work = {
                val me = Site.me(store)
                AccountSync.followExits(store, me.allExits)
                Dashboard(me, Site.news(store), Site.loyalty(store))
            },
            onDone = { d ->
                fillNews(news, d.news)
                fillAccount(card, d)
                fillActions(actions)
            },
            onError = { error ->
                card.removeAllViews()
                card.addView(Ui.row(this, Messages.of(this, error), null, null))
                // истёкшая сессия — не ошибка сети: Site уже забыл её,
                // предлагаем войти заново
                val expired = error is Failure && error.reason == Reason.UNAUTHORIZED
                if (expired) {
                    actions.addView(Ui.spacer(this, 14))
                    actions.addView(Ui.primary(this, getString(R.string.account_login_again)).apply {
                        setOnClickListener { render() }
                    })
                } else {
                    fillActions(actions)
                }
            },
            post = { runOnUiThread(it) }
        )
    }

    private fun fillNews(box: LinearLayout, news: Site.News?) {
        box.removeAllViews()
        news ?: return
        box.addView(Ui.label(this, getString(R.string.account_news_label)))
        val card = Ui.card(this)
        val hide = Ui.ghost(this, getString(R.string.account_news_hide))
        hide.textSize = 10f
        hide.setOnClickListener {
            box.removeAllViews()
            // Не дождались ответа — не беда: новость просто вернётся при
            // следующем открытии кабинета
            Site.run(work = { Site.dismissNews(store) }, onDone = {}, onError = {}, post = { runOnUiThread(it) })
        }
        card.addView(Ui.row(this, news.title, news.body, hide))
        box.addView(card)
    }

    /**
     * Баланс и тариф одним блоком, как на сайте и в приложении для компьютера
     * (владелец 11.12: «баланс тарифа совместили в одно»).
     */
    private fun fillAccount(card: LinearLayout, d: Dashboard) {
        val account = d.account
        card.removeAllViews()
        val pad = Ui.dp(this, 16)
        card.setPadding(pad, pad, pad, pad)
        card.addView(TextView(this).apply {
            text = account.email ?: account.name
            textSize = 10f
            letterSpacing = 0.1f
            typeface = Typeface.MONOSPACE
            setTextColor(Ui.color(this@AccountActivity, R.color.faint))
        })
        card.addView(TextView(this).apply {
            text = getString(R.string.account_balance_big, account.balanceRub)
            textSize = 38f
            typeface = Ui.display
            setTextColor(Ui.color(this@AccountActivity, R.color.cream))
        })
        val days = when {
            account.daysUnlimited -> getString(R.string.account_days_unlimited)
            else -> getString(R.string.account_days, account.daysLeft) +
                (account.expiresAt?.let { " · " + getString(R.string.account_until, Messages.date(it)) } ?: "")
        }
        card.addView(TextView(this).apply {
            text = (account.planName?.let { getString(R.string.account_plan, it) } ?: getString(R.string.account_no_plan)) + " · " + days
            textSize = 13.5f
            setTextColor(Ui.color(this@AccountActivity, R.color.cream_dim))
            setPadding(0, Ui.dp(this@AccountActivity, 4), 0, 0)
        })

        // Лояльность — главный повод позвать друзей, а сайт человек
        // открывает редко; поэтому и путь к ней, и действующая — здесь
        val loyalty = d.loyalty
        val loyaltyText = when {
            // скидка только на PRO (loyaltyDiscount с сайта); статус без PRO — повод сменить тариф
            account.loyaltyDiscount -> getString(R.string.account_loyalty_active) + " · " + getString(R.string.account_loyalty_active_hint)
            account.isLoyal -> getString(R.string.account_loyalty_pro_only)
            loyalty != null && loyalty.required > 0 -> getString(R.string.account_loyalty_progress, loyalty.signups, loyalty.required)
            else -> null
        }
        loyaltyText?.let {
            card.addView(TextView(this).apply {
                text = it
                textSize = 12f
                setTextColor(Ui.color(this@AccountActivity, R.color.cream_dim))
                setPadding(0, Ui.dp(this@AccountActivity, 6), 0, 0)
            })
        }
    }

    private fun fillActions(actions: LinearLayout) {
        actions.removeAllViews()
        actions.addView(Ui.spacer(this, 14))

        val pull = Ui.primary(this, getString(R.string.account_pull_key))
        actions.addView(pull, matchWidth())
        pull.setOnClickListener { pullKeys(pull) }
        actions.addView(Ui.hint(this, getString(R.string.account_pull_hint)))

        val nav = Ui.card(this)
        nav.addView(
            Ui.navRow(this, getString(R.string.menu_support), getString(R.string.menu_support_hint)) {
                startActivity(Intent(this, SupportActivity::class.java))
            }
        )
        nav.addView(Ui.divider(this))
        nav.addView(
            Ui.navRow(this, getString(R.string.account_top_up), getString(R.string.account_top_up_hint)) {
                openSite("/dashboard")
            }
        )
        actions.addView(nav)

        actions.addView(Ui.spacer(this, 14))
        actions.addView(Ui.ghost(this, getString(R.string.account_sign_out)).apply {
            layoutParams = matchWidth()
            setOnClickListener { signOut(this) }
        })
    }

    private fun matchWidth() =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)

    /**
     * Выход гасит сессию, но ключи оставляет: доступ оплачен, и подписка
     * по постоянному адресу продолжает обновляться — так же ведёт себя
     * настольный клиент.
     */
    private fun signOut(button: Button) {
        button.isEnabled = false
        Site.run(
            work = { Site.logout(store) },
            onDone = { render() },
            onError = { render() },
            post = { runOnUiThread(it) }
        )
    }

    /* ------------------------------------------------------------------ */
    /* Ключи из кабинета                                                   */
    /* ------------------------------------------------------------------ */

    private fun pullKeys(button: Button) {
        button.isEnabled = false
        button.text = getString(R.string.account_pulling)

        Site.run(
            work = { AccountSync.pull(store, askSite = true) },
            onDone = { result ->
                button.isEnabled = true
                button.text = getString(R.string.account_pull_key)
                Tunnel.followActive(this, store)
                toast(keysText(result))
            },
            onError = { error ->
                button.isEnabled = true
                button.text = getString(R.string.account_pull_key)
                toast(Messages.of(this, error))
                if (store.session() == null) render()
            },
            post = { runOnUiThread(it) }
        )
    }

    private fun openSite(path: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(Site.BASE + path)))
        } catch (e: Exception) {
            toast(getString(R.string.account_no_browser))
        }
    }
}
