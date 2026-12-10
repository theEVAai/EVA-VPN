package ai.theeva.vpn.ui

import ai.theeva.vpn.R
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity

/**
 * Каркас любого экрана кроме главного: шапка со стрелкой назад,
 * прокручиваемое содержимое и — у вкладок — нижнее меню (TabBar).
 *
 * Стрелка живёт здесь, а не в каждом экране отдельно, ровно потому, что
 * в первой сборке её забыли добавить — и из раздела нельзя было выйти.
 * Теперь она есть по определению: экран без неё просто не построить.
 */
abstract class EvaScreenActivity : AppCompatActivity() {

    protected lateinit var content: LinearLayout
        private set

    /** Заголовок экрана. */
    protected abstract val screenTitle: String

    /** Экран-вкладка: внизу меню вкладок, стрелки назад нет. */
    protected open val tab: TabBar.Tab? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(buildRoot())
    }

    private fun buildRoot(): View {
        val root = FrameLayout(this)
        root.setBackgroundColor(Ui.color(this, R.color.black))

        val column = LinearLayout(this)
        column.orientation = LinearLayout.VERTICAL

        column.addView(buildHeader())

        val scroll = ScrollView(this)
        scroll.isFillViewport = true
        content = LinearLayout(this)
        content.orientation = LinearLayout.VERTICAL
        content.setPadding(Ui.dp(this, 16), 0, Ui.dp(this, 16), Ui.dp(this, 28))
        scroll.addView(
            content,
            ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            )
        )
        column.addView(
            scroll,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
        )
        tab?.let { current ->
            column.addView(
                TabBar.build(this, current),
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    setMargins(Ui.dp(this@EvaScreenActivity, 12), 0, Ui.dp(this@EvaScreenActivity, 12), Ui.dp(this@EvaScreenActivity, 12))
                }
            )
        }

        root.addView(
            column,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        )
        return root
    }

    private fun buildHeader(): View {
        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(Ui.dp(this@EvaScreenActivity, 12), Ui.dp(this@EvaScreenActivity, 14),
                       Ui.dp(this@EvaScreenActivity, 18), Ui.dp(this@EvaScreenActivity, 14))
        }

        val back = TextView(this).apply {
            text = "‹"
            textSize = 30f
            setTextColor(Ui.color(this@EvaScreenActivity, R.color.cream))
            gravity = Gravity.CENTER
            val size = Ui.dp(this@EvaScreenActivity, 44)
            layoutParams = LinearLayout.LayoutParams(size, size)
            contentDescription = getString(R.string.action_back)
            setOnClickListener { finish() }
        }
        if (tab == null) header.addView(back)
        else header.setPadding(Ui.dp(this, 20), Ui.dp(this, 18), Ui.dp(this, 18), Ui.dp(this, 10))

        header.addView(
            TextView(this).apply {
                text = screenTitle
                setTextColor(Ui.color(this@EvaScreenActivity, R.color.cream))
                textSize = if (tab == null) 24f else 30f
                typeface = Ui.display
            }
        )
        return header
    }

    protected fun toast(text: String) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show()
    }
}
