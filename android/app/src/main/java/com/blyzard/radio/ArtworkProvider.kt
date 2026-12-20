package com.blyzard.radio

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.util.Base64
import java.io.File
import java.io.FileNotFoundException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * Hands station logos to Android Auto (and the phone screen) as content:// files.
 * Each logo is fetched once through radio.blyzard.com/api/logo and kept in the cache.
 * Read-only, and only ever serves station logos, so it is safe to leave open.
 */
class ArtworkProvider : ContentProvider() {

    override fun onCreate() = true

    override fun getType(uri: Uri) = "image/*"

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val ctx = context ?: throw FileNotFoundException()
        val key = uri.lastPathSegment ?: throw FileNotFoundException()
        val logo = try {
            String(Base64.decode(key, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING))
        } catch (e: IllegalArgumentException) { throw FileNotFoundException() }
        if (!logo.startsWith("http")) throw FileNotFoundException()
        val f = file(ctx.cacheDir, logo)
        if (!f.exists() || f.length() == 0L) download(logo, f)
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    companion object {
        fun file(cacheDir: File, logo: String): File {
            val dir = File(cacheDir, "art").apply { mkdirs() }
            val h = MessageDigest.getInstance("SHA-1").digest(logo.toByteArray()).joinToString("") { "%02x".format(it) }
            return File(dir, "$h.img")
        }

        /** Fetch a logo into the cache; throws FileNotFoundException if it can't. */
        fun download(logo: String, f: File) {
            val c = URL(Stations.logoProxy(logo)).openConnection() as HttpURLConnection
            c.connectTimeout = 8000; c.readTimeout = 10000
            try {
                if (c.responseCode !in 200..299) throw FileNotFoundException()
                val bytes = c.inputStream.use { it.readBytes() }
                val tmp = File(f.parentFile, f.name + ".part")
                val head = String(bytes, 0, minOf(bytes.size, 512)).lowercase()
                if (head.contains("<svg") || head.trimStart().startsWith("<?xml")) {
                    // draw the SVG at 512 px, keeping its shape
                    val svg = com.caverock.androidsvg.SVG.getFromString(String(bytes))
                    val w = svg.documentWidth.takeIf { it > 0 } ?: svg.documentViewBox?.width() ?: 512f
                    val h = svg.documentHeight.takeIf { it > 0 } ?: svg.documentViewBox?.height() ?: 512f
                    val scale = 512f / maxOf(w, h)
                    val bmp = android.graphics.Bitmap.createBitmap(maxOf(1, (w * scale).toInt()), maxOf(1, (h * scale).toInt()), android.graphics.Bitmap.Config.ARGB_8888)
                    svg.setDocumentWidth("100%"); svg.setDocumentHeight("100%")
                    if (svg.documentViewBox == null) svg.setDocumentViewBox(0f, 0f, w, h)
                    svg.renderToCanvas(android.graphics.Canvas(bmp))
                    tmp.outputStream().use { bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, it) }
                } else tmp.writeBytes(bytes)
                if (!tmp.renameTo(f)) throw FileNotFoundException()
            } catch (e: Exception) {
                throw FileNotFoundException(e.message)
            } finally { c.disconnect() }
        }
    }

    override fun query(uri: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): Cursor? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, s: String?, a: Array<out String>?) = 0
    override fun update(uri: Uri, v: ContentValues?, s: String?, a: Array<out String>?) = 0
}
