package ai.theeva.vpn.ui

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.util.AttributeSet
import android.view.View
import android.view.animation.DecelerateInterpolator

/**
 * Тумблер.
 *
 * Системный переключатель тянет за собой material-оформление и рисуется
 * зелёным поверх нашей палитры. Здесь всего две фигуры — дорожка и кружок,
 * поэтому проще нарисовать свой и получить ровно те цвета, что на постере.
 *
 * Ширина намеренно больше высоты вдвое: на ощупь такой тумблер читается
 * как «есть куда переключить», в отличие от квадратной галочки.
 */
class PillToggle @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyle: Int = 0
) : View(context, attrs, defStyle) {

    private val trackPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
    }
    private val knobPaint = Paint(Paint.ANTI_ALIAS_FLAG)

    private val on = Color.parseColor("#1a3dcc")
    private val offTrack = Color.parseColor("#00000000")
    private val line = Color.parseColor("#29d8cdb8")
    private val cream = Color.parseColor("#d8cdb8")
    private val creamDim = Color.parseColor("#6bd8cdb8")

    /** 0 — выключен, 1 — включён; дробные значения нужны для перехода. */
    private var travel = 0f
    private var animator: ValueAnimator? = null

    private var listener: ((Boolean) -> Unit)? = null

    var isOn: Boolean = false
        private set

    init {
        isClickable = true
        isFocusable = true
        setOnClickListener { toggle() }
    }

    /**
     * Ставит состояние без вызова обработчика: нужно при построении списка,
     * иначе перерисовка экрана сама себе запишет настройки.
     */
    fun setOn(value: Boolean, animate: Boolean = false) {
        if (isOn == value) return
        isOn = value
        if (animate) animateTo(if (value) 1f else 0f) else {
            travel = if (value) 1f else 0f
            invalidate()
        }
    }

    fun onChange(listener: (Boolean) -> Unit) {
        this.listener = listener
    }

    private fun toggle() {
        isOn = !isOn
        animateTo(if (isOn) 1f else 0f)
        listener?.invoke(isOn)
    }

    private fun animateTo(target: Float) {
        animator?.cancel()
        animator = ValueAnimator.ofFloat(travel, target).apply {
            duration = 140
            interpolator = DecelerateInterpolator()
            addUpdateListener {
                travel = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val h = Ui.dp(context, 26)
        val w = Ui.dp(context, 48)
        setMeasuredDimension(
            resolveSize(w, widthMeasureSpec),
            resolveSize(h, heightMeasureSpec)
        )
    }

    override fun onDraw(canvas: Canvas) {
        val pad = Ui.dp(context, 1).toFloat()
        val rect = RectF(pad, pad, width - pad, height - pad)
        val radius = rect.height() / 2f

        trackPaint.color = blend(offTrack, on, travel)
        canvas.drawRoundRect(rect, radius, radius, trackPaint)

        strokePaint.color = line
        strokePaint.strokeWidth = Ui.dp(context, 1).toFloat()
        canvas.drawRoundRect(rect, radius, radius, strokePaint)

        val knobRadius = radius - Ui.dp(context, 4)
        val left = rect.left + radius
        val right = rect.right - radius
        val cx = left + (right - left) * travel

        knobPaint.color = blend(creamDim, cream, travel)
        canvas.drawCircle(cx, rect.centerY(), knobRadius, knobPaint)
    }

    /** Плавный переход цвета вместе с кружком: без него щелчок выглядит рвано. */
    private fun blend(from: Int, to: Int, t: Float): Int {
        val a = (Color.alpha(from) + (Color.alpha(to) - Color.alpha(from)) * t).toInt()
        val r = (Color.red(from) + (Color.red(to) - Color.red(from)) * t).toInt()
        val g = (Color.green(from) + (Color.green(to) - Color.green(from)) * t).toInt()
        val b = (Color.blue(from) + (Color.blue(to) - Color.blue(from)) * t).toInt()
        return Color.argb(a, r, g, b)
    }

    override fun onDetachedFromWindow() {
        animator?.cancel()
        animator = null
        super.onDetachedFromWindow()
    }
}
