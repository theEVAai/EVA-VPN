package ai.theeva.vpn

import ai.theeva.vpn.core.Profile
import ai.theeva.vpn.core.Qr
import ai.theeva.vpn.core.Store
import ai.theeva.vpn.ui.EvaScreenActivity
import ai.theeva.vpn.ui.Ui
import android.app.Dialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Передать ключ.
 *
 * Ключ — это строка на триста символов; диктовать её по телефону нельзя,
 * а в переписке она ломается переносами. Поэтому три способа, и все три
 * на одном экране: код для соседнего телефона, отправка в мессенджер и
 * буфер обмена.
 *
 * Отдельная кнопка «крупно» не украшение: чтобы код считался, экран должен
 * светить ярко, а телефоны в режиме энергосбережения гасят подсветку до
 * уровня, на котором чужая камера видит серое пятно.
 */
class ShareActivity : EvaScreenActivity() {

    override val screenTitle: String
        get() = getString(R.string.share_title)

    private lateinit var store: Store
    private var profile: Profile? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = Store(this)

        val id = intent.getStringExtra(EXTRA_PROFILE_ID)
        profile = if (id.isNullOrEmpty()) store.activeProfile()
        else store.profiles().firstOrNull { it.id == id } ?: store.activeProfile()

        val current = profile
        if (current == null) {
            content.addView(Ui.hint(this, getString(R.string.error_no_key)))
            return
        }

        content.addView(
            TextView(this).apply {
                text = current.name
                setTextColor(Ui.color(this@ShareActivity, R.color.cream))
                textSize = 15f
                typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                gravity = Gravity.CENTER
                setPadding(0, 0, 0, Ui.dp(this@ShareActivity, 12))
            }
        )

        content.addView(qrCard(current.link))
        content.addView(Ui.spacer(this, 16))
        content.addView(buttons(current))
        content.addView(Ui.spacer(this, 14))

        content.addView(Ui.label(this, getString(R.string.share_id_label)))
        content.addView(
            TextView(this).apply {
                text = current.keyId
                setTextColor(Ui.color(this@ShareActivity, R.color.cream))
                textSize = 12f
                typeface = Typeface.MONOSPACE
                setTextIsSelectable(true)
            }
        )
        content.addView(Ui.hint(this, getString(R.string.share_warning)))
    }

    /** Код в кремовой рамке: так он читается камерой лучше, чем на чёрном. */
    private fun qrCard(link: String): LinearLayout {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            val pad = Ui.dp(this@ShareActivity, 14)
            setPadding(pad, pad, pad, pad)
            background = GradientDrawable().apply {
                setColor(Ui.color(this@ShareActivity, R.color.cream))
            }
        }

        val side = Ui.dp(this, 240)
        val bitmap = Qr.bitmap(link, side)
        if (bitmap == null) {
            box.addView(
                TextView(this).apply {
                    text = getString(R.string.share_too_long)
                    setTextColor(Color.parseColor("#0d0d0d"))
                    textSize = 13f
                    gravity = Gravity.CENTER
                }
            )
        } else {
            box.addView(
                ImageView(this).apply {
                    // код — сетка из квадратов, сглаживание при растяжении
                    // только размывает границы
                    setImageDrawable(crisp(bitmap))
                    layoutParams = LinearLayout.LayoutParams(side, side)
                }
            )
        }
        return box
    }

    private fun buttons(current: Profile): LinearLayout {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }

        fun add(view: android.view.View, weight: Float) {
            row.addView(
                view,
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, weight)
            )
        }

        val big = Ui.ghost(this, getString(R.string.share_big))
        big.textSize = 10.5f
        big.setOnClickListener { showBig(current.link) }
        add(big, 1f)

        add(Ui.spacer(this, 0).apply {
            layoutParams = LinearLayout.LayoutParams(Ui.dp(this@ShareActivity, 8), 1)
        }, 0f)

        val send = Ui.primary(this, getString(R.string.share_send))
        send.textSize = 10.5f
        send.setOnClickListener { sendLink(current) }
        add(send, 1f)

        add(Ui.spacer(this, 0).apply {
            layoutParams = LinearLayout.LayoutParams(Ui.dp(this@ShareActivity, 8), 1)
        }, 0f)

        val copy = Ui.ghost(this, getString(R.string.share_copy))
        copy.textSize = 10.5f
        copy.setOnClickListener { copyLink(current) }
        add(copy, 1f)

        return row
    }

    /** Код во весь экран и подсветка на максимум — чтобы его сняли с первого раза. */
    private fun showBig(link: String) {
        val side = Ui.dp(this, 320)
        val bitmap = Qr.bitmap(link, side) ?: run {
            toast(getString(R.string.share_too_long))
            return
        }

        val image = ImageView(this).apply {
            setImageDrawable(crisp(bitmap))
            setBackgroundColor(Ui.color(this@ShareActivity, R.color.cream))
            val pad = Ui.dp(this@ShareActivity, 20)
            setPadding(pad, pad, pad, pad)
        }

        val dialog = Dialog(this)
        dialog.setContentView(image)
        dialog.window?.let { window ->
            val params = window.attributes
            params.screenBrightness = 1f
            window.attributes = params
            window.setLayout(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.WRAP_CONTENT
            )
        }
        image.setOnClickListener { dialog.dismiss() }
        dialog.show()
    }

    /** Растянутый код без сглаживания: иначе границы квадратов плывут. */
    private fun crisp(bitmap: android.graphics.Bitmap): BitmapDrawable =
        BitmapDrawable(resources, bitmap).apply { isFilterBitmap = false }

    private fun sendLink(current: Profile) {
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, current.link)
            putExtra(Intent.EXTRA_SUBJECT, getString(R.string.app_name))
        }
        startActivity(Intent.createChooser(intent, getString(R.string.share_send)))
    }

    private fun copyLink(current: Profile) {
        val clip = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clip.setPrimaryClip(ClipData.newPlainText(getString(R.string.app_name), current.link))
        toast(getString(R.string.share_copied))
    }

    companion object {
        const val EXTRA_PROFILE_ID = "profileId"
    }
}
