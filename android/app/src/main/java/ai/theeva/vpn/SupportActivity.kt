package ai.theeva.vpn

import ai.theeva.vpn.core.Site
import ai.theeva.vpn.core.Store
import ai.theeva.vpn.ui.EvaScreenActivity
import ai.theeva.vpn.ui.Messages
import ai.theeva.vpn.ui.Ui
import android.content.Intent
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * Поддержка: та же переписка, что в кабинете на сайте (один тикет на
 * человека), — ответ приходит и сюда, и в Telegram.
 *
 * Только текст. Картинки сайт принимает отдельной загрузкой файла; на
 * телефоне это выбор из галереи и разрешения на чтение — ради редкого
 * случая. Присланное с сайта фото здесь помечается, открыть его можно там.
 */
class SupportActivity : EvaScreenActivity() {

    override val screenTitle: String
        get() = getString(R.string.support_title)

    private lateinit var store: Store
    private lateinit var list: LinearLayout
    private lateinit var input: android.widget.EditText
    private lateinit var send: Button
    private var busy = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)

        if (store.session() == null) {
            content.addView(Ui.hint(this, getString(R.string.support_login_first)))
            content.addView(Ui.primary(this, getString(R.string.account_enter)).apply {
                setOnClickListener {
                    startActivity(Intent(this@SupportActivity, AccountActivity::class.java))
                    finish()
                }
            }, matchWidth())
            return
        }

        list = Ui.card(this)
        content.addView(list)
        content.addView(Ui.spacer(this, 12))

        input = Ui.input(this, getString(R.string.support_input)).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or
                InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            minLines = 3
            gravity = Gravity.TOP or Gravity.START
        }
        content.addView(input)
        content.addView(Ui.spacer(this, 10))

        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val reload = Ui.ghost(this, getString(R.string.support_reload))
        send = Ui.primary(this, getString(R.string.support_send))
        row.addView(reload, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(Ui.spacer(this, 0).apply {
            layoutParams = LinearLayout.LayoutParams(Ui.dp(this@SupportActivity, 8), 1)
        })
        row.addView(send, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        content.addView(row)

        reload.setOnClickListener { load(null) }
        send.setOnClickListener {
            val text = input.text.toString().trim()
            if (text.isEmpty()) toast(getString(R.string.support_empty)) else load(text)
        }

        load(null)
    }

    private fun matchWidth() =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)

    /**
     * Отправить (если есть что) и перечитать ленту одним заходом: так после
     * отправки человек видит своё сообщение уже в ленте сайта, а не копию,
     * нарисованную приложением, — и сразу понятно, дошло ли оно.
     */
    private fun load(text: String?) {
        if (busy) return
        busy = true
        send.isEnabled = false
        if (text == null) {
            list.removeAllViews()
            list.addView(Ui.row(this, getString(R.string.account_loading), null, null))
        }
        Site.run(
            work = {
                if (text != null) Site.supportSend(store, text)
                // отправка уже прошла: сбой чтения ленты не должен вернуть
                // текст в поле, иначе человек отправит его второй раз
                runCatching { Site.support(store) }
            },
            onDone = { messages ->
                busy = false
                send.isEnabled = true
                if (text != null) input.setText("")
                messages.fold(
                    onSuccess = { render(it) },
                    onFailure = { showError(it, replaceList = text == null) }
                )
            },
            onError = { error ->
                busy = false
                send.isEnabled = true
                // не отправилось — текст в поле остаётся: набирать его заново
                // из-за сбоя сети обидно
                showError(error, replaceList = false)
            },
            post = { runOnUiThread(it) }
        )
    }

    private fun showError(error: Throwable, replaceList: Boolean) {
        val message = Messages.of(this, error)
        toast(message)
        if (replaceList) {
            list.removeAllViews()
            list.addView(Ui.row(this, message, null, null))
        }
    }

    private fun render(messages: List<Site.Message>) {
        list.removeAllViews()
        if (messages.isEmpty()) {
            list.addView(Ui.row(this, getString(R.string.support_none), null, null))
            return
        }
        messages.forEachIndexed { index, m ->
            if (index > 0) list.addView(Ui.divider(this))
            val who = getString(if (m.mine) R.string.support_me else R.string.support_them)
            val head = who + " · " + Messages.dateTime(m.createdAt)
            val body = m.body.ifEmpty { if (m.hasImage) getString(R.string.support_photo) else "" }
            list.addView(bubble(head, body, m.mine))
        }
        // свежие сообщения внизу — туда и прокручиваем
        (content.parent as? ScrollView)?.let { scroll -> scroll.post { scroll.fullScroll(View.FOCUS_DOWN) } }
    }

    private fun bubble(head: String, body: String, mine: Boolean): View =
        LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val pad = Ui.dp(this@SupportActivity, 12)
            setPadding(pad, Ui.dp(this@SupportActivity, 10), pad, Ui.dp(this@SupportActivity, 10))
            gravity = if (mine) Gravity.END else Gravity.START
            addView(TextView(this@SupportActivity).apply {
                text = head
                textSize = 10.5f
                setTextColor(Ui.color(this@SupportActivity, if (mine) R.color.blue_2 else R.color.cream_dim))
            })
            addView(TextView(this@SupportActivity).apply {
                text = body
                textSize = 13.5f
                setTextColor(Ui.color(this@SupportActivity, R.color.cream))
                setPadding(0, Ui.dp(this@SupportActivity, 4), 0, 0)
                setTextIsSelectable(true)
                gravity = if (mine) Gravity.END else Gravity.START
            })
        }
}
