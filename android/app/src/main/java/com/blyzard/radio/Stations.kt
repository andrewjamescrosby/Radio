package com.blyzard.radio

import android.content.Context
import android.net.Uri
import android.util.Base64
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** One preset, as stored by the web app in Cloudflare D1. */
data class Station(val name: String, val url: String, val logo: String)

data class Person(val id: Int, val name: String)

/**
 * Presets come from the same API as the web app (radio.blyzard.com/api), so reordering on
 * one updates the other. The last good copy is kept on the phone for when there's no signal.
 */
object Stations {
    const val API = "https://radio.blyzard.com/api"
    private const val PREFS = "radio"

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun profileId(ctx: Context): Int = prefs(ctx).getInt("profileId", 0)
    fun profileName(ctx: Context): String = prefs(ctx).getString("profileName", "") ?: ""
    fun setProfile(ctx: Context, p: Person) {
        prefs(ctx).edit().putInt("profileId", p.id).putString("profileName", p.name).apply()
    }

    fun lastIndex(ctx: Context) = prefs(ctx).getInt("lastIndex", 0)
    fun setLastIndex(ctx: Context, i: Int) = prefs(ctx).edit().putInt("lastIndex", i).apply()

    fun bufferSecs(ctx: Context) = prefs(ctx).getInt("bufferSecs", 10)
    fun setBufferSecs(ctx: Context, v: Int) = prefs(ctx).edit().putInt("bufferSecs", v.coerceIn(0, 120)).apply()

    /** The page's current presets (it saves them to the server too). */
    fun setFromJson(ctx: Context, json: String) {
        val list = parse(json)
        if (list.isEmpty()) return
        prefs(ctx).edit().putString("presets", json).apply()
        memo = list
    }

    @Volatile private var memo: List<Station>? = null

    /** The cached list, straight away (empty if never loaded). */
    fun cached(ctx: Context): List<Station> {
        memo?.let { return it }
        val list = parse(prefs(ctx).getString("presets", null) ?: "[]")
        memo = list
        return list
    }

    /** Fetch the latest from the server; falls back to the cached copy on any failure. */
    suspend fun refresh(ctx: Context): List<Station> = withContext(Dispatchers.IO) {
        val id = profileId(ctx).takeIf { it > 0 } ?: firstProfile(ctx)?.id ?: return@withContext cached(ctx)
        try {
            val body = get("$API/people/$id/presets")
            val list = parse(body)
            if (list.isNotEmpty()) {
                prefs(ctx).edit().putString("presets", body).apply()
                memo = list
            }
            list.ifEmpty { cached(ctx) }
        } catch (e: Exception) {
            cached(ctx)
        }
    }

    suspend fun people(): List<Person> = withContext(Dispatchers.IO) {
        val a = JSONArray(get("$API/people"))
        (0 until a.length()).map { a.getJSONObject(it).let { o -> Person(o.getInt("id"), o.getString("name")) } }
    }

    /** If no profile has been picked yet (e.g. first use is in the car), use the first one. */
    private suspend fun firstProfile(ctx: Context): Person? = try {
        people().firstOrNull()?.also { setProfile(ctx, it) }
    } catch (e: Exception) { null }

    private fun parse(json: String): List<Station> = try {
        val a = JSONArray(json)
        (0 until a.length()).map { i ->
            val o = a.getJSONObject(i)
            Station(o.optString("name", "Station"), o.optString("url", ""), o.optString("logo", ""))
        }.filter { it.url.isNotBlank() }
    } catch (e: Exception) { emptyList() }

    fun get(url: String): String {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 8000; c.readTimeout = 10000
        c.setRequestProperty("Accept", "application/json")
        try {
            if (c.responseCode !in 200..299) throw java.io.IOException("HTTP ${c.responseCode}")
            return c.inputStream.bufferedReader().use { it.readText() }
        } finally { c.disconnect() }
    }

    // ---------- media items ----------

    /** Android Auto shows only local artwork, so logos go through ArtworkProvider. */
    fun artworkUri(logo: String): Uri? {
        if (logo.isBlank()) return null
        val key = Base64.encodeToString(logo.toByteArray(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
        return Uri.parse("content://com.blyzard.radio.art/$key")
    }

    /** Logos are fetched through the web app's logo service (one address, cached at the edge). */
    fun logoProxy(logo: String) = "$API/logo?u=" + URLEncoder.encode(logo, "UTF-8")

    fun item(i: Int, s: Station): MediaItem {
        val meta = MediaMetadata.Builder()
            .setTitle(s.name)
            .setArtist("Live radio")
            .setStation(s.name)
            .setArtworkUri(artworkUri(s.logo))
            .setIsPlayable(true)
            .setIsBrowsable(false)
            .setMediaType(MediaMetadata.MEDIA_TYPE_RADIO_STATION)
            .build()
        val b = MediaItem.Builder().setMediaId("st:$i").setUri(s.url).setMediaMetadata(meta)
        if (Regex("\\.m3u8(\\?|$)", RegexOption.IGNORE_CASE).containsMatchIn(s.url)) b.setMimeType(MimeTypes.APPLICATION_M3U8)
        return b.build()
    }

    fun items(list: List<Station>) = list.mapIndexed { i, s -> item(i, s) }

    fun indexOf(mediaId: String?): Int = mediaId?.removePrefix("st:")?.toIntOrNull() ?: -1

    // ---------- voice search: "play Radio 4 on Radio" ----------

    private val NUMS = mapOf("one" to "1", "two" to "2", "three" to "3", "four" to "4", "five" to "5",
        "six" to "6", "seven" to "7", "eight" to "8", "nine" to "9", "ten" to "10", "eighties" to "80s")

    private fun norm(t: String) = t.lowercase().replace(Regex("['’]"), "").replace(Regex("[^a-z0-9 ]"), " ")
        .split(Regex("\\s+")).filter { it.isNotBlank() }.map { NUMS[it] ?: it }
        .filter { it != "bbc" && it != "radio" && it != "fm" && it != "uk" && it != "the" && it != "on" && it != "play" }

    /** Best preset for a spoken query, or -1. "preset 3" and "station 3" pick by number. */
    fun match(list: List<Station>, query: String): Int {
        val q = norm(query)
        if (q.isEmpty()) return -1
        if (q.size == 2 && (q[0] == "preset" || q[0] == "station" || q[0] == "number")) {
            q[1].toIntOrNull()?.let { if (it in 1..list.size) return it - 1 }
        }
        var best = -1; var bestScore = 0
        list.forEachIndexed { i, s ->
            val n = norm(s.name)
            val score = when {
                n == q -> 100
                n.containsAll(q) -> 60 - (n.size - q.size)
                else -> q.count { it in n } * 10
            }
            if (score > bestScore) { bestScore = score; best = i }
        }
        return if (bestScore >= 10) best else -1
    }
}
