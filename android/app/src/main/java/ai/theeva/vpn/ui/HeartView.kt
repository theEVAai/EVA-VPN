package ai.theeva.vpn.ui

import ai.theeva.vpn.R
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.util.AttributeSet
import android.view.View
import android.view.animation.LinearInterpolator

/**
 * Сердце с замочной скважиной — то же, что на компьютере.
 *
 * Рисуется кодом, а не картинкой, по двум причинам: нужен удар сердца
 * (картинку так не оживить) и нужен цвет скважины, который меняется вместе
 * с активным ключом — по нему страна узнаётся, не читая названия.
 *
 * Удар сделан двойным, как настоящий: короткий сильный толчок, спад,
 * второй послабее, и пауза. Ровная пульсация выглядит механической.
 *
 * С 11.12 цвет ключа — это и края, и волны, и скважина (владелец: «вместе с
 * сердцевиной пусть меняется цвет сердцебиения и краёв»). Выключенное
 * сердце серое.
 */
class HeartView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyle: Int = 0
) : View(context, attrs, defStyle) {

    companion object {
        // Исходный контур нарисован в поле 120 x 112 — те же числа,
        // что в настольном приложении и в иконке.
        private const val ART_W = 120f
        private const val ART_H = 112f
    }

    private val outerPath = Path()
    private val innerPath = Path()
    private val keyholePath = Path()

    private val outerPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
    }
    private val innerPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val keyholePaint = Paint(Paint.ANTI_ALIAS_FLAG)

    private var beat = 1f
    private var animator: ValueAnimator? = null

    /** Подключён ли туннель: от этого зависит заливка и удар сердца. */
    var connected: Boolean = false
        set(value) {
            if (field == value) return
            field = value
            if (value) startBeat() else stopBeat()
            invalidate()
        }

    /** Цвет активного ключа: края, волны и скважина подключённого сердца. */
    var keyColor: Int = Color.parseColor("#2450e8")
        set(value) {
            field = value
            invalidate()
        }

    private val inner = Ui.color(context, R.color.heart_inner)
    // выключенное сердце — сплошное серое, как кружок у обычного тумблера
    private val offFill = Ui.color(context, R.color.faint)
    private val offInner = Ui.color(context, R.color.line)
    private val offHole = Ui.color(context, R.color.black)
    private val ripplePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    /** Фаза волны 0..1: расходится от сердца, пока туннель поднят */
    private var ripple = 0f

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        buildPaths(w.toFloat(), h.toFloat())
    }

    private fun buildPaths(w: Float, h: Float) {
        val sx = w / ART_W
        val sy = h / ART_H
        fun x(v: Float) = v * sx
        fun y(v: Float) = v * sy

        outerPath.reset()
        outerPath.moveTo(x(60f), y(104f))
        outerPath.cubicTo(x(60f), y(104f), x(8f), y(74f), x(8f), y(39f))
        outerPath.cubicTo(x(8f), y(19f), x(24f), y(6f), x(41f), y(6f))
        outerPath.cubicTo(x(51f), y(6f), x(57f), y(11f), x(60f), y(17f))
        outerPath.cubicTo(x(63f), y(11f), x(69f), y(6f), x(79f), y(6f))
        outerPath.cubicTo(x(96f), y(6f), x(112f), y(19f), x(112f), y(39f))
        outerPath.cubicTo(x(112f), y(74f), x(60f), y(104f), x(60f), y(104f))
        outerPath.close()

        innerPath.reset()
        innerPath.moveTo(x(60f), y(96f))
        innerPath.cubicTo(x(60f), y(96f), x(17f), y(70f), x(17f), y(41f))
        innerPath.cubicTo(x(17f), y(24f), x(30f), y(14f), x(43f), y(14f))
        innerPath.cubicTo(x(51f), y(14f), x(57f), y(18f), x(60f), y(23f))
        innerPath.cubicTo(x(63f), y(18f), x(69f), y(14f), x(77f), y(14f))
        innerPath.cubicTo(x(90f), y(14f), x(103f), y(24f), x(103f), y(41f))
        innerPath.cubicTo(x(103f), y(70f), x(60f), y(96f), x(60f), y(96f))
        innerPath.close()

        keyholePath.reset()
        keyholePath.addOval(
            RectF(x(49f), y(34f), x(71f), y(56f)),
            Path.Direction.CW
        )
        keyholePath.moveTo(x(55.5f), y(52f))
        keyholePath.lineTo(x(52f), y(70f))
        keyholePath.lineTo(x(68f), y(70f))
        keyholePath.lineTo(x(64.5f), y(52f))
        keyholePath.close()

        strokePaint.strokeWidth = 3f * sx
    }

    override fun onDraw(canvas: Canvas) {
        val cx = width / 2f
        val cy = height / 2f
        canvas.save()
        canvas.scale(beat, beat, cx, cy)

        if (connected) {
            // волна — увеличенный контур, тающий по мере роста
            for (phase in floatArrayOf(ripple, (ripple + 0.5f) % 1f)) {
                val scale = 1f + 0.7f * phase
                ripplePaint.color = keyColor
                ripplePaint.alpha = (140 * (1f - phase)).toInt()
                ripplePaint.strokeWidth = strokePaint.strokeWidth
                canvas.save()
                canvas.scale(scale, scale, cx, cy)
                canvas.drawPath(outerPath, ripplePaint)
                canvas.restore()
            }
            outerPaint.color = keyColor
            canvas.drawPath(outerPath, outerPaint)
            strokePaint.color = keyColor
            canvas.drawPath(outerPath, strokePaint)
            innerPaint.color = inner
            canvas.drawPath(innerPath, innerPaint)
        } else {
            outerPaint.color = offFill
            canvas.drawPath(outerPath, outerPaint)
            innerPaint.color = offInner
            canvas.drawPath(innerPath, innerPaint)
        }

        keyholePaint.color = if (connected) keyColor else offHole
        canvas.drawPath(keyholePath, keyholePaint)

        canvas.restore()
    }

    /**
     * Двойной удар: 1.0 → 1.07 → 1.0 → 1.035 → 1.0 и пауза.
     * Доли подобраны так, чтобы движение читалось как сердцебиение,
     * а не как равномерное дыхание.
     */
    private fun startBeat() {
        stopBeat()
        animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 1400
            repeatCount = ValueAnimator.INFINITE
            interpolator = LinearInterpolator()
            addUpdateListener {
                val t = it.animatedFraction
                ripple = (ripple + 0.012f) % 1f
                beat = when {
                    t < 0.10f -> 1f + 0.07f * (t / 0.10f)
                    t < 0.22f -> 1.07f - 0.07f * ((t - 0.10f) / 0.12f)
                    t < 0.32f -> 1f + 0.035f * ((t - 0.22f) / 0.10f)
                    t < 0.44f -> 1.035f - 0.035f * ((t - 0.32f) / 0.12f)
                    else -> 1f
                }
                invalidate()
            }
            start()
        }
    }

    private fun stopBeat() {
        animator?.cancel()
        animator = null
        beat = 1f
    }

    override fun onDetachedFromWindow() {
        stopBeat()
        super.onDetachedFromWindow()
    }
}
