package ai.theeva.vpn.ui

import ai.theeva.vpn.R
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat

/**
 * Оформление экранов.
 *
 * Разметка собирается кодом, а не XML: экранов немного, зато так нет
 * рассинхрона между идентификаторами в файле и в коде, и весь фирменный
 * стиль задан в одном месте.
 *
 * С 11.12 стиль — как у сайта и приложения для компьютера: скруглённые
 * карточки без рамок, заголовки с засечками, обычный регистр на кнопках.
 */
object Ui {

    fun color(ctx: Context, id: Int): Int = ContextCompat.getColor(ctx, id)

    fun dp(ctx: Context, value: Int): Int =
        (value * ctx.resources.displayMetrics.density).toInt()

    /** Скруглённая заливка — основа карточек и кнопок. */
    fun rounded(ctx: Context, colorId: Int, radiusDp: Int): GradientDrawable = GradientDrawable().apply {
        setColor(color(ctx, colorId))
        cornerRadius = dp(ctx, radiusDp).toFloat()
    }

    /** Шрифт заголовков: с засечками, как крупные надписи на сайте. */
    val display: Typeface = Typeface.create(Typeface.SERIF, Typeface.NORMAL)

    /** Полужирный рубленый — названия строк и кнопок. */
    val medium: Typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)

    /** Подпись раздела в духе «// что режем». */
    fun label(ctx: Context, text: String): TextView = TextView(ctx).apply {
        this.text = text
        setTextColor(color(ctx, R.color.faint))
        textSize = 10f
        letterSpacing = 0.12f
        isAllCaps = true
        typeface = Typeface.MONOSPACE
        setPadding(dp(ctx, 4), dp(ctx, 16), 0, dp(ctx, 6))
    }

    /** Пояснение обычными словами. */
    fun hint(ctx: Context, text: String): TextView = TextView(ctx).apply {
        this.text = text
        setTextColor(color(ctx, R.color.cream_dim))
        textSize = 12f
        setLineSpacing(dp(ctx, 3).toFloat(), 1f)
        setPadding(0, dp(ctx, 2), 0, dp(ctx, 10))
    }

    /** Рамка-карточка, в которую складываются строки списка. */
    fun card(ctx: Context): LinearLayout = LinearLayout(ctx).apply {
        orientation = LinearLayout.VERTICAL
        background = rounded(ctx, R.color.panel, 16)
        clipToOutline = true
    }

    fun input(ctx: Context, hintText: String): EditText = EditText(ctx).apply {
        hint = hintText
        setHintTextColor(color(ctx, R.color.cream_dim))
        setTextColor(color(ctx, R.color.cream))
        textSize = 14f
        setPadding(dp(ctx, 12), dp(ctx, 11), dp(ctx, 12), dp(ctx, 11))
        background = rounded(ctx, R.color.panel, 12)
    }

    fun primary(ctx: Context, text: String): Button = Button(ctx).apply {
        this.text = text
        setTextColor(Color.WHITE)
        textSize = 14f
        typeface = medium
        isAllCaps = false
        stateListAnimator = null
        minHeight = dp(ctx, 48)
        background = rounded(ctx, R.color.blue_2, 14)
    }

    fun ghost(ctx: Context, text: String): Button = Button(ctx).apply {
        this.text = text
        setTextColor(color(ctx, R.color.cream))
        textSize = 14f
        typeface = medium
        isAllCaps = false
        stateListAnimator = null
        minHeight = dp(ctx, 48)
        background = GradientDrawable().apply {
            setColor(Color.TRANSPARENT)
            cornerRadius = dp(ctx, 14).toFloat()
            setStroke(dp(ctx, 1), color(ctx, R.color.faint))
        }
    }

    /** Строка списка: заголовок, пояснение и произвольная кнопка справа. */
    fun row(
        ctx: Context,
        title: String,
        hintText: String?,
        right: View?
    ): LinearLayout {
        val row = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(ctx, 14), dp(ctx, 13), dp(ctx, 14), dp(ctx, 13))
        }
        val texts = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
        texts.addView(
            TextView(ctx).apply {
                this.text = title
                setTextColor(color(ctx, R.color.cream))
                textSize = 15f
                typeface = medium
            }
        )
        if (!hintText.isNullOrEmpty()) {
            texts.addView(
                TextView(ctx).apply {
                    this.text = hintText
                    setTextColor(color(ctx, R.color.cream_dim))
                    textSize = 11.5f
                    setPadding(0, dp(ctx, 3), 0, 0)
                }
            )
        }
        row.addView(
            texts,
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        )
        right?.let { row.addView(it) }
        return row
    }

    /** Строка перехода в раздел: то же, что row, плюс стрелка и нажатие. */
    fun navRow(
        ctx: Context,
        title: String,
        hintText: String?,
        onClick: () -> Unit
    ): LinearLayout {
        val arrow = TextView(ctx).apply {
            text = "›"
            textSize = 22f
            setTextColor(color(ctx, R.color.faint))
            setPadding(dp(ctx, 8), 0, 0, 0)
        }
        return row(ctx, title, hintText, arrow).apply {
            isClickable = true
            setOnClickListener { onClick() }
        }
    }

    /** Строка с тумблером. */
    fun toggleRow(
        ctx: Context,
        title: String,
        hintText: String?,
        checked: Boolean,
        listener: (Boolean) -> Unit
    ): LinearLayout {
        val toggle = PillToggle(ctx)
        toggle.setOn(checked)
        toggle.onChange(listener)
        return row(ctx, title, hintText, toggle).apply {
            // по строке тоже можно попасть: целиться в тумблер пальцем неудобно
            isClickable = true
            setOnClickListener { toggle.performClick() }
        }
    }

    /** Тонкая черта между строками. */
    fun divider(ctx: Context): View = View(ctx).apply {
        setBackgroundColor(color(ctx, R.color.line))
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(ctx, 1)
        )
    }

    fun spacer(ctx: Context, height: Int): View = View(ctx).apply {
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(ctx, height)
        )
    }
}
