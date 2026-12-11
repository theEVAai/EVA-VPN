package ai.theeva.vpn.ui

import ai.theeva.vpn.R
import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Кнопка подключения внизу главного экрана: ползунок, у которого вместо
 * кружка — сердце (владелец 11.12: «перенеси сердечко вниз и сделай его
 * ползунком… оно будет биться, если включаешь; выключаешь — серое»).
 *
 * Форма — как у «Tap to connect» в INCY: короткая круглая дорожка-пилюля,
 * а сердце чуть крупнее дорожки и выходит за её края.
 *
 * Выключено — сердце слева, серое. Подключается — на полпути. Подключено —
 * справа, бьётся, а края дорожки и свечение — в цвет ключа. Нажимается вся
 * плашка целиком: попадать пальцем в сердце не нужно.
 */
class ConnectBar(context: Context) : LinearLayout(context) {

    enum class State { OFF, BUSY, ON }

    val heart = HeartView(context)
    private val label = TextView(context)
    private val track = FrameLayout(context)
    private val trackBg = GradientDrawable()
    private val barBg = GradientDrawable()
    private val trackWidth = Ui.dp(context, 60)
    private val thumb = Ui.dp(context, 39)
    private var state = State.OFF

    init {
        orientation = HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        clipChildren = false
        clipToPadding = false
        setPadding(Ui.dp(context, 16), 0, Ui.dp(context, 16), 0)
        minimumHeight = Ui.dp(context, 60)
        barBg.cornerRadius = Ui.dp(context, 24).toFloat()
        barBg.setColor(Ui.color(context, R.color.panel))
        background = barBg
        isClickable = true

        trackBg.cornerRadius = Ui.dp(context, 16).toFloat()
        trackBg.setColor(Ui.color(context, R.color.black))
        track.background = trackBg
        track.clipChildren = false
        track.clipToPadding = false
        // сердце крупнее дорожки: вылезает за её края сверху, снизу и слева
        track.addView(heart, FrameLayout.LayoutParams(thumb, Ui.dp(context, 37)).apply {
            gravity = Gravity.CENTER_VERTICAL
            leftMargin = -Ui.dp(context, 4)
        })
        addView(track, LayoutParams(trackWidth, Ui.dp(context, 32)))

        label.textSize = 16f
        label.typeface = Ui.medium
        label.maxLines = 1
        label.setPadding(Ui.dp(context, 16), 0, Ui.dp(context, 8), 0)
        addView(label, LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        render()
    }

    fun set(state: State, text: String, keyColor: Int) {
        heart.keyColor = keyColor
        label.text = text
        this.state = state
        render(keyColor)
    }

    private fun render(keyColor: Int = heart.keyColor) {
        val travel = trackWidth - thumb + Ui.dp(context, 8)
        val target = when (state) {
            State.OFF -> 0f
            State.BUSY -> travel / 2f
            State.ON -> travel.toFloat()
        }
        heart.animate().translationX(target).setDuration(380).start()
        heart.connected = state == State.ON
        val on = state == State.ON
        trackBg.setStroke(Ui.dp(context, if (on) 2 else 1), if (on) keyColor else Ui.color(context, R.color.line))
        barBg.setStroke(Ui.dp(context, 1), if (on) withAlpha(keyColor, 110) else Ui.color(context, R.color.line))
        label.setTextColor(Ui.color(context, if (state == State.OFF) R.color.cream_dim else R.color.cream))
    }

    private fun withAlpha(color: Int, alpha: Int) = (color and 0x00ffffff) or (alpha shl 24)
}
