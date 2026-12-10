package ai.theeva.vpn.ui

import ai.theeva.vpn.R
import ai.theeva.vpn.core.Updater
import android.app.Activity
import android.app.Dialog
import android.graphics.Typeface
import android.view.Gravity
import android.view.ViewGroup
import android.view.Window
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast

/**
 * Окно обновления: спросить, скачать, поставить.
 *
 * Живёт отдельно от экранов, потому что вызывается из двух мест — из полосы
 * внизу главного экрана и из настроек. Дублировать здесь было бы опаснее
 * обычного: расхождение в проверке контрольной суммы означало бы, что один
 * путь ставит проверенный файл, а другой какой придётся.
 */
object UpdateFlow {

    /** Показывает, что нашлось, и предлагает поставить. */
    fun offer(activity: Activity, release: Updater.Release) {
        val dialog = Dialog(activity)
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE)

        val column = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            val pad = Ui.dp(activity, 20)
            setPadding(pad, pad, pad, pad)
            setBackgroundColor(Ui.color(activity, R.color.panel))
        }

        column.addView(
            TextView(activity).apply {
                text = activity.getString(R.string.update_found, release.version)
                setTextColor(Ui.color(activity, R.color.cream))
                textSize = 16f
                typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            }
        )

        val megabytes = if (release.size > 0) release.size / 1024f / 1024f else 0f
        column.addView(
            Ui.hint(
                activity,
                if (megabytes > 0) activity.getString(R.string.update_size, megabytes)
                else activity.getString(R.string.update_size_unknown)
            )
        )

        if (release.notes.isNotBlank()) {
            column.addView(
                TextView(activity).apply {
                    text = release.notes
                    setTextColor(Ui.color(activity, R.color.cream_dim))
                    textSize = 12f
                    maxLines = 8
                    setPadding(0, 0, 0, Ui.dp(activity, 10))
                }
            )
        }

        val bar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            visibility = android.view.View.GONE
        }
        column.addView(
            bar,
            LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                Ui.dp(activity, 6)
            )
        )

        val state = TextView(activity).apply {
            setTextColor(Ui.color(activity, R.color.cream_dim))
            textSize = 12f
            typeface = Typeface.MONOSPACE
            setPadding(0, Ui.dp(activity, 8), 0, 0)
        }
        column.addView(state)

        val buttons = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
            setPadding(0, Ui.dp(activity, 14), 0, 0)
        }
        val later = Ui.ghost(activity, activity.getString(R.string.update_later))
        val install = Ui.primary(activity, activity.getString(R.string.update_install))
        buttons.addView(later)
        buttons.addView(Ui.spacer(activity, 0).apply {
            layoutParams = LinearLayout.LayoutParams(Ui.dp(activity, 8), 1)
        })
        buttons.addView(install)
        column.addView(buttons)

        later.setOnClickListener { dialog.dismiss() }

        install.setOnClickListener {
            install.isEnabled = false
            later.isEnabled = false
            bar.visibility = android.view.View.VISIBLE
            state.text = activity.getString(R.string.update_downloading)

            Updater.run(
                work = {
                    Updater.download(activity, release) { value ->
                        activity.runOnUiThread { bar.progress = (value * 100).toInt() }
                    }
                },
                onDone = { file ->
                    state.text = activity.getString(R.string.update_thanks)
                    bar.progress = 100
                    dialog.dismiss()
                    Updater.install(activity, file)
                },
                onError = { error ->
                    val message = Messages.of(activity, error)
                    install.isEnabled = true
                    later.isEnabled = true
                    bar.visibility = android.view.View.GONE
                    state.text = message
                    Toast.makeText(activity, message, Toast.LENGTH_LONG).show()
                },
                post = { activity.runOnUiThread(it) }
            )
        }

        dialog.setContentView(column)
        dialog.show()
    }
}
