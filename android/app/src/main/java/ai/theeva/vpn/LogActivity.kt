package ai.theeva.vpn

import ai.theeva.vpn.bg.EvaVpnService
import ai.theeva.vpn.core.SelfTest
import ai.theeva.vpn.core.Store
import ai.theeva.vpn.ui.EvaScreenActivity
import ai.theeva.vpn.ui.Ui
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import java.io.File

/**
 * Журнал подключения.
 *
 * Ядро пишет сюда само — через log.output в конфигурации. Через
 * Libbox.redirectStderr это не работает: тот перехватывает только аварийный
 * дамп (debug.SetCrashOutput), а обычные строки журнала мимо него. Из-за
 * этой ошибки экран показывал «журнал пуст» даже при поднятом туннеле.
 *
 * Читать журнал целиком незачем: интересен всегда хвост — то, что
 * произошло перед тем, как связь пропала.
 */
class LogActivity : EvaScreenActivity() {

    override val screenTitle: String
        get() = getString(R.string.log_title)

    private lateinit var body: TextView
    private lateinit var verdict: TextView

    companion object {
        /** Больше нескольких сотен строк никто не читает, а экран тормозит. */
        private const val TAIL_LINES = 400
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        content.addView(Ui.hint(this, getString(R.string.log_hint)))

        // Проверка стоит выше журнала намеренно: она отвечает на вопрос
        // «в чём дело» одной строкой, а журнал нужен, только если её ответа
        // не хватило.
        verdict = TextView(this).apply {
            setTextColor(Ui.color(this@LogActivity, R.color.cream))
            textSize = 13f
            setLineSpacing(Ui.dp(this@LogActivity, 3).toFloat(), 1f)
            setPadding(0, 0, 0, Ui.dp(this@LogActivity, 10))
            setTextIsSelectable(true)
            visibility = android.view.View.GONE
        }
        content.addView(verdict)

        val test = Ui.primary(this, getString(R.string.log_test))
        test.setOnClickListener { runSelfTest(test) }
        content.addView(
            test,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        )
        content.addView(Ui.spacer(this, 12))

        val buttons = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }

        val refresh = Ui.ghost(this, getString(R.string.log_refresh))
        refresh.textSize = 10.5f
        refresh.setOnClickListener { render() }
        buttons.addView(
            refresh,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        buttons.addView(Ui.spacer(this, 0).apply {
            layoutParams = LinearLayout.LayoutParams(Ui.dp(this@LogActivity, 8), 1)
        })

        val copy = Ui.ghost(this, getString(R.string.log_copy))
        copy.textSize = 10.5f
        copy.setOnClickListener { copyAll() }
        buttons.addView(
            copy,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        buttons.addView(Ui.spacer(this, 0).apply {
            layoutParams = LinearLayout.LayoutParams(Ui.dp(this@LogActivity, 8), 1)
        })

        val send = Ui.ghost(this, getString(R.string.log_send))
        send.textSize = 10.5f
        send.setOnClickListener { sendAll() }
        buttons.addView(
            send,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )

        content.addView(buttons)
        content.addView(Ui.spacer(this, 12))

        val card = Ui.card(this)
        body = TextView(this).apply {
            setTextColor(Ui.color(this@LogActivity, R.color.cream))
            textSize = 10.5f
            typeface = Typeface.MONOSPACE
            val pad = Ui.dp(this@LogActivity, 10)
            setPadding(pad, pad, pad, pad)
            setTextIsSelectable(true)
        }
        card.addView(body)
        content.addView(card)

        render()
    }

    /**
     * Спрашивает у собственного ядра, проходит ли через него запрос, и
     * сравнивает с запросом мимо туннеля. Две строки вместо догадок.
     */
    private fun runSelfTest(button: android.widget.Button) {
        if (EvaVpnService.status != EvaVpnService.Status.Started) {
            toast(getString(R.string.log_connect_first))
            return
        }
        val session = EvaVpnService.sessionId
        val store = Store(this)
        button.isEnabled = false
        button.text = getString(R.string.log_testing)
        verdict.visibility = android.view.View.VISIBLE
        verdict.text = getString(R.string.log_testing)

        SelfTest.run(
            context = this,
            profile = EvaVpnService.runningProfile,
            timeoutSeconds = store.connectTimeout(),
            directAllowed = store.splitMode() != Store.SPLIT_INCLUDE || store.splitApps().isEmpty(),
            onDone = { result ->
                if (isDestroyed) return@run
                button.isEnabled = true
                button.text = getString(R.string.log_test)
                if (session != EvaVpnService.sessionId || EvaVpnService.status != EvaVpnService.Status.Started) {
                    verdict.text = getString(R.string.health_session_changed)
                    return@run
                }
                verdict.text = buildString {
                    appendLine(getString(verdictOf(result)))
                    appendLine()
                    val direct = when (result.directOk) {
                        true -> R.string.selftest_passed
                        false -> R.string.selftest_failed
                        null -> R.string.selftest_not_checked
                    }
                    appendLine(getString(R.string.selftest_direct, getString(direct), result.directDetail))
                    val tunnel = if (result.tunnelOk) R.string.selftest_passed else R.string.selftest_failed
                    append(getString(R.string.selftest_tunnel, getString(tunnel), result.tunnelDetail))
                    result.serverOk?.let { reached ->
                        appendLine()
                        val server = if (reached) R.string.selftest_server_up else R.string.selftest_server_down
                        append(getString(R.string.selftest_server, getString(server), result.serverDetail))
                    }
                }
                render()
            },
            post = { runOnUiThread(it) }
        )
    }

    /** Вывод проверки одной фразой: что именно сломалось, а не просто «не работает». */
    private fun verdictOf(result: SelfTest.Result): Int = when {
        result.tunnelOk -> R.string.selftest_verdict_ok
        result.directOk == false -> R.string.selftest_verdict_no_internet
        result.serverOk == false -> R.string.selftest_verdict_server
        else -> R.string.selftest_verdict_tunnel
    }

    private fun logFile(): File = File(filesDir, EvaVpnService.LOG_NAME)

    private fun tail(): String {
        val file = logFile()
        if (!file.exists() || file.length() == 0L) return getString(R.string.log_empty)
        return try {
            val lines = file.readLines()
            val from = maxOf(0, lines.size - TAIL_LINES)
            lines.subList(from, lines.size).joinToString("\n")
        } catch (e: Exception) {
            e.message ?: getString(R.string.log_empty)
        }
    }

    private fun render() {
        body.text = tail()
    }

    private fun copyAll() {
        val clip = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clip.setPrimaryClip(ClipData.newPlainText("EVA VPN log", body.text.toString()))
        toast(getString(R.string.log_copied))
    }

    private fun sendAll() {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, "EVA VPN " + BuildConfig.VERSION_NAME)
            putExtra(Intent.EXTRA_TEXT, body.text.toString())
        }
        startActivity(Intent.createChooser(intent, getString(R.string.log_send)))
    }
}
