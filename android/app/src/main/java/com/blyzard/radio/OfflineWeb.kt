package com.blyzard.radio

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Lets the app open with no signal. Every page file, preset list and logo the app loads
 * is saved on the phone as it comes in; when the network is unreachable it's served from
 * that copy, or failing that from the copy of the web app bundled inside the APK.
 *
 * Page files and presets: network first (so updates arrive), saved copy if offline.
 * Logos and the fonts/libraries from CDNs: saved copy first (they don't change).
 * Station searches and the audio streams are not touched.
 */
class OfflineWeb(private val ctx: Context) {

    private val dir = File(ctx.filesDir, "web").apply { mkdirs() }
    private val ourHost = "radio.blyzard.com"
    private val cdnHosts = setOf("cdnjs.cloudflare.com", "fonts.googleapis.com", "fonts.gstatic.com")

    fun intercept(req: WebResourceRequest): WebResourceResponse? {
        if (req.method != "GET") return null
        val url = req.url
        val host = url.host ?: return null
        val path = url.path ?: "/"
        val ours = host == ourHost
        if (!ours && host !in cdnHosts) return null
        if (ours && path.startsWith("/api/search")) return null

        // page files are the same whatever the query string (?app=android); API calls aren't
        val key = if (ours && !path.startsWith("/api/")) "page" + (if (path == "/" || path.isEmpty()) "/index.html" else path)
                  else url.toString()
        val cacheFirst = !ours || path.startsWith("/api/logo")

        if (cacheFirst) saved(key)?.let { return it }
        try {
            val c = URL(url.toString()).openConnection() as HttpURLConnection
            c.connectTimeout = 5000; c.readTimeout = 10000
            c.instanceFollowRedirects = true
            req.requestHeaders["Accept"]?.let { c.setRequestProperty("Accept", it) }
            c.setRequestProperty("User-Agent", req.requestHeaders["User-Agent"] ?: "RadioAndroid/1")
            val code = c.responseCode
            if (code in 200..299) {
                val bytes = c.inputStream.use { it.readBytes() }
                val type = (c.contentType ?: guess(path)).substringBefore(';').trim()
                c.disconnect()
                save(key, bytes, type)
                return respond(bytes, type)
            }
            c.disconnect()
            if (code in 400..499 && ours && path.startsWith("/api/")) return null // a real "no", let the page see it
        } catch (e: Exception) { /* offline or unreachable: fall through to the saved copy */ }

        return saved(key) ?: bundled(ours, path)
    }

    // ---------- storage ----------

    private fun file(key: String): File {
        val h = MessageDigest.getInstance("SHA-1").digest(key.toByteArray()).joinToString("") { "%02x".format(it) }
        return File(dir, h)
    }

    private fun save(key: String, bytes: ByteArray, type: String) {
        try {
            val f = file(key)
            val tmp = File(dir, f.name + ".part")
            tmp.writeBytes(bytes)
            tmp.renameTo(f)
            File(dir, f.name + ".type").writeText(type)
        } catch (e: Exception) { }
    }

    private fun saved(key: String): WebResourceResponse? {
        val f = file(key)
        if (!f.exists()) return null
        val type = File(dir, f.name + ".type").takeIf { it.exists() }?.readText() ?: "application/octet-stream"
        return respond(f.readBytes(), type)
    }

    /** First run with no signal: the copy of the web app packed into the APK. */
    private fun bundled(ours: Boolean, path: String): WebResourceResponse? {
        if (!ours || path.startsWith("/api/")) return null
        val name = if (path == "/" || path.isEmpty()) "index.html" else path.trimStart('/')
        return try {
            val bytes = ctx.assets.open("web/$name").use { it.readBytes() }
            respond(bytes, guess(name))
        } catch (e: Exception) { null }
    }

    private fun respond(bytes: ByteArray, type: String): WebResourceResponse {
        val text = type.startsWith("text/") || type.contains("javascript") || type.contains("json") || type.contains("xml") || type.contains("manifest")
        return WebResourceResponse(type, if (text) "utf-8" else null, ByteArrayInputStream(bytes)).apply {
            responseHeaders = mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "no-cache")
        }
    }

    private fun guess(path: String) = when (path.substringAfterLast('.', "").lowercase()) {
        "html", "" -> "text/html"
        "js" -> "application/javascript"
        "css" -> "text/css"
        "json" -> "application/json"
        "webmanifest" -> "application/manifest+json"
        "png" -> "image/png"
        "svg" -> "image/svg+xml"
        "jpg", "jpeg" -> "image/jpeg"
        "webp" -> "image/webp"
        "woff2" -> "font/woff2"
        else -> "application/octet-stream"
    }
}
