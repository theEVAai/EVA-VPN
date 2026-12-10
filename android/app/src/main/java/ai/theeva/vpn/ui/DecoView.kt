package ai.theeva.vpn.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.util.AttributeSet
import android.view.View

/**
 * Фоновая геометрия в духе постера EVA: угловые треугольники, диагонали
 * и короткие штрихи по краям.
 *
 * Координаты те же, что в настольном приложении (поле 360 x 660), и
 * растягиваются под размер экрана. Так телефон и компьютер выглядят одним
 * продуктом, а не двумя разными.
 */
class DecoView @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null,
    defStyle: Int = 0
) : View(context, attrs, defStyle) {

    companion object {
        private const val ART_W = 360f
        private const val ART_H = 660f
    }

    private val blue = Color.parseColor("#1a3dcc")
    private val cream = Color.parseColor("#d8cdb8")

    private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
    }
    private val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        color = Color.argb(28, 216, 205, 184)
    }

    private val triangles = Path()
    private val diagonals = Path()
    private val ticks = Path()

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        build(w.toFloat(), h.toFloat())
    }

    private fun build(w: Float, h: Float) {
        val sx = w / ART_W
        val sy = h / ART_H
        fun x(v: Float) = v * sx
        fun y(v: Float) = v * sy

        /* --- синие углы --- */
        triangles.reset()
        triangles.moveTo(x(0f), y(660f))
        triangles.lineTo(x(0f), y(578f))
        triangles.lineTo(x(82f), y(660f))
        triangles.close()

        triangles.moveTo(x(360f), y(44f))
        triangles.lineTo(x(360f), y(118f))
        triangles.lineTo(x(286f), y(44f))
        triangles.close()

        triangles.addRect(x(353f), y(238f), x(360f), y(324f), Path.Direction.CW)

        /* --- диагонали --- */
        diagonals.reset()
        diagonals.moveTo(x(0f), y(128f)); diagonals.lineTo(x(128f), y(0f))
        diagonals.moveTo(x(0f), y(156f)); diagonals.lineTo(x(156f), y(0f))
        diagonals.moveTo(x(236f), y(660f)); diagonals.lineTo(x(360f), y(536f))

        /* --- кремовые штрихи --- */
        ticks.reset()
        ticks.addRect(x(330f), y(150f), x(356f), y(153f), Path.Direction.CW)
        ticks.addRect(x(330f), y(160f), x(344f), y(163f), Path.Direction.CW)
        ticks.addRect(x(12f), y(452f), x(15f), y(464f), Path.Direction.CW)
        ticks.addRect(x(12f), y(470f), x(15f), y(482f), Path.Direction.CW)
        ticks.addRect(x(12f), y(488f), x(15f), y(500f), Path.Direction.CW)

        line.strokeWidth = 1f * sx
    }

    override fun onDraw(canvas: Canvas) {
        fill.color = blue
        fill.alpha = 190
        canvas.drawPath(triangles, fill)

        canvas.drawPath(diagonals, line)

        fill.color = cream
        fill.alpha = 90
        canvas.drawPath(ticks, fill)
    }
}
