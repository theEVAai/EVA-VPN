package ai.theeva.vpn.core

import android.graphics.Bitmap
import android.graphics.Color
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel

/**
 * Код для передачи ключа с телефона на телефон.
 *
 * Ключи бывают длинные — vless с reality легко переваливает за 300 символов,
 * а значит код получается плотным. Поэтому два решения:
 *
 *   уровень коррекции L — чем выше уровень, тем больше места уходит на
 *   восстановление и тем мельче становятся точки; на экране, который никто
 *   не поцарапает, запас прочности не нужен;
 *
 *   рисуем чёрным по кремовому, а не белым по чёрному — почти все сканеры
 *   умеют инверсию, но не все, и ошибка всплывёт уже у друга.
 */
object Qr {

    fun bitmap(text: String, sizePx: Int): Bitmap? {
        if (text.isEmpty()) return null
        return try {
            val hints = mapOf(
                EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.L,
                EncodeHintType.MARGIN to 1,
                EncodeHintType.CHARACTER_SET to "UTF-8"
            )
            val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, sizePx, sizePx, hints)
            val w = matrix.width
            val h = matrix.height
            val pixels = IntArray(w * h)
            val dark = Color.parseColor("#0d0d0d")
            val light = Color.parseColor("#d8cdb8")
            for (y in 0 until h) {
                val row = y * w
                for (x in 0 until w) {
                    pixels[row + x] = if (matrix.get(x, y)) dark else light
                }
            }
            Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888).apply {
                setPixels(pixels, 0, w, 0, 0, w, h)
            }
        } catch (e: Exception) {
            // слишком длинная строка в код не влезет — это единственный
            // реальный отказ, и он должен выглядеть как «кода нет»
            null
        }
    }
}
