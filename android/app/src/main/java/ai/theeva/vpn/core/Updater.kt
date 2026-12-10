package ai.theeva.vpn.core

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Обновление приложения.
 *
 * Магазина у нас нет, значит APK ставится руками — и ровно поэтому здесь
 * есть проверка контрольной суммы. Файл, который человек ставит сам,
 * никто за него не проверит: подменённый apk установится так же гладко,
 * как настоящий. GitHub отдаёт sha256 прямо в описании файла (поле digest),
 * и если он есть — сверяем перед тем, как предложить установку.
 *
 * Берём список релизов целиком и выбираем наибольший номер версии, а не
 * /releases/latest: тот считает последним самый свежий по дате, и перевыпуск
 * старого тега увёл бы всех на устаревшую сборку.
 */
object Updater {

    private const val REPO = "theEVAai/EVA-VPN"
    private val pool = Executors.newSingleThreadExecutor()

    data class Release(
        val version: String,
        val notes: String,
        val url: String,
        val size: Long,
        val sha256: String?
    )

    /* ------------------------------------------------------------------ */
    /* Проверка                                                            */
    /* ------------------------------------------------------------------ */

    /** Возвращает релиз новее текущего или null, если обновляться некуда. */
    @Throws(Exception::class)
    fun check(currentVersion: String): Release? {
        val c = (URL("https://api.github.com/repos/$REPO/releases?per_page=50")
            .openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000
            readTimeout = 20000
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "EVA VPN Android")
        }

        val text = try {
            if (c.responseCode !in 200..299) throw Failure(Reason.UPDATE_HTTP, c.responseCode.toString())
            c.inputStream.bufferedReader().use { it.readText() }
        } finally {
            c.disconnect()
        }

        val list = JSONArray(text)
        var best: Release? = null
        var bestVersion: List<Int>? = null

        for (i in 0 until list.length()) {
            val release = list.optJSONObject(i) ?: continue
            if (release.optBoolean("draft") || release.optBoolean("prerelease")) continue

            val version = parseVersion(release.optString("tag_name")) ?: continue
            val apk = findApk(release.optJSONArray("assets")) ?: continue

            if (bestVersion == null || compare(version, bestVersion) > 0) {
                bestVersion = version
                best = Release(
                    version = version.joinToString("."),
                    notes = release.optString("body").take(600),
                    url = apk.optString("browser_download_url"),
                    size = apk.optLong("size"),
                    sha256 = apk.optString("digest")
                        .takeIf { it.startsWith("sha256:") }
                        ?.removePrefix("sha256:")
                )
            }
        }

        val current = parseVersion(currentVersion) ?: return best
        val found = bestVersion ?: return null
        return if (compare(found, current) > 0) best else null
    }

    private fun findApk(assets: JSONArray?): JSONObject? {
        if (assets == null) return null
        for (i in 0 until assets.length()) {
            val a = assets.optJSONObject(i) ?: continue
            if (a.optString("name").endsWith(".apk", ignoreCase = true)) return a
        }
        return null
    }

    fun parseVersion(raw: String?): List<Int>? {
        val match = Regex("(\\d+)\\.(\\d+)\\.(\\d+)").find(raw.orEmpty()) ?: return null
        return match.groupValues.drop(1).map { it.toIntOrNull() ?: 0 }
    }

    private fun compare(a: List<Int>, b: List<Int>): Int {
        for (i in 0 until maxOf(a.size, b.size)) {
            val x = a.getOrElse(i) { 0 }
            val y = b.getOrElse(i) { 0 }
            if (x != y) return x - y
        }
        return 0
    }

    /* ------------------------------------------------------------------ */
    /* Загрузка                                                            */
    /* ------------------------------------------------------------------ */

    /**
     * Скачивает сборку. progress зовётся долями от 0 до 1 — прямо из
     * фонового потока, вызывающий сам решает, как их показать.
     */
    @Throws(Exception::class)
    fun download(context: Context, release: Release, progress: (Float) -> Unit): File {
        val dir = File(context.filesDir, "updates").apply { mkdirs() }
        // старые сборки не копим: каждая весит десятки мегабайт
        dir.listFiles()?.forEach { it.delete() }
        val target = File(dir, "eva-vpn-${release.version}.apk")

        val c = (URL(release.url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000
            readTimeout = 60000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", "EVA VPN Android")
        }

        try {
            if (c.responseCode !in 200..299) throw Failure(Reason.DOWNLOAD_HTTP, c.responseCode.toString())
            // contentLengthLong появился только в API 24; на Android 6
            // берём обычный int — файлов больше двух гигабайт у нас не бывает
            val reported = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) c.contentLengthLong
            else c.contentLength.toLong()
            val total = if (release.size > 0) release.size else reported

            c.inputStream.use { input ->
                target.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var done = 0L
                    var lastReported = 0f
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        output.write(buffer, 0, read)
                        done += read
                        if (total > 0) {
                            val value = done.toFloat() / total
                            // не дёргаем интерфейс на каждый буфер
                            if (value - lastReported >= 0.01f) {
                                lastReported = value
                                progress(value)
                            }
                        }
                    }
                }
            }
        } finally {
            c.disconnect()
        }

        release.sha256?.let { expected ->
            val actual = sha256(target)
            if (!actual.equals(expected, ignoreCase = true)) {
                target.delete()
                throw Failure(Reason.DOWNLOAD_CORRUPT)
            }
        }

        progress(1f)
        return target
    }

    private fun sha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val read = input.read(buffer)
                if (read <= 0) break
                digest.update(buffer, 0, read)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    /* ------------------------------------------------------------------ */
    /* Установка                                                           */
    /* ------------------------------------------------------------------ */

    /**
     * Отдаёт файл системному установщику. Дальше решает человек: Android
     * всё равно покажет свой экран согласия, без него apk не поставить.
     */
    fun install(context: Context, apk: File) {
        val uri: Uri = FileProvider.getUriForFile(
            context,
            context.packageName + ".files",
            apk
        )
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    /* ------------------------------------------------------------------ */
    /* Запуск в фоне                                                       */
    /* ------------------------------------------------------------------ */

    fun <T> run(
        work: () -> T,
        onDone: (T) -> Unit,
        onError: (Exception) -> Unit,
        post: (Runnable) -> Unit
    ) {
        pool.execute {
            try {
                val result = work()
                post(Runnable { onDone(result) })
            } catch (e: Exception) {
                post(Runnable { onError(e) })
            }
        }
    }
}
