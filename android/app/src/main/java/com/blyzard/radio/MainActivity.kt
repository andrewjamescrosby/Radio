package com.blyzard.radio

import android.Manifest
import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors
import org.json.JSONObject

/**
 * The phone screen is the web app itself (radio.blyzard.com): the full dial, presets
 * editor, profiles and buffer setting. It hands the audio to PlaybackService through the
 * RadioNative bridge, so it plays in the background, shows on the lock screen and stays
 * in step with Android Auto.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var web: WebView
    private lateinit var offline: OfflineWeb
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private val controller get() = controllerFuture?.takeIf { it.isDone }?.let { runCatching { it.get() }.getOrNull() }
    private var recognizer: SpeechRecognizer? = null
    private var pendingPlay: Pair<String, Int>? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setBackgroundDrawable(android.graphics.drawable.ColorDrawable(Color.parseColor("#0D0E10")))

        offline = OfflineWeb(this)
        web = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0D0E10"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.userAgentString = settings.userAgentString + " RadioAndroid/1"
            addJavascriptInterface(Bridge(), "RadioNative")
            webViewClient = object : WebViewClient() {
                // links to other sites (e.g. a station's page) open in the browser
                override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                    if (req.url.host == "radio.blyzard.com") return false
                    startActivity(Intent(Intent.ACTION_VIEW, req.url)); return true
                }
                // opens with no signal: saved copies of the page, presets and logos
                override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest) = offline.intercept(req)
            }
        }
        setContentView(web)

        // Keep the page clear of the status and navigation bars (Android 15 draws edge to edge).
        WindowCompat.setDecorFitsSystemWindows(window, false)
        ViewCompat.setOnApplyWindowInsetsListener(web) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        applyBars()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { if (web.canGoBack()) web.goBack() else moveTaskToBack(true) }
        })

        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }

        if (savedInstanceState == null) web.loadUrl("https://radio.blyzard.com/?app=android") else web.restoreState(savedInstanceState)
    }

    /** Landscape (the dial): hide the bars for the whole screen; swipe from the edge brings them back. */
    private fun applyBars() {
        val c = WindowInsetsControllerCompat(window, web)
        c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE) c.hide(WindowInsetsCompat.Type.systemBars())
        else c.show(WindowInsetsCompat.Type.systemBars())
    }

    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); applyBars() }

    override fun onSaveInstanceState(outState: Bundle) { super.onSaveInstanceState(outState); web.saveState(outState) }

    override fun onStart() {
        super.onStart()
        val token = SessionToken(this, ComponentName(this, PlaybackService::class.java))
        controllerFuture = MediaController.Builder(this, token).buildAsync().also { f ->
            f.addListener({
                val c = runCatching { f.get() }.getOrNull() ?: return@addListener
                c.addListener(object : Player.Listener {
                    override fun onEvents(player: Player, events: Player.Events) = pushState()
                })
                pendingPlay?.let { (json, i) -> pendingPlay = null; play(json, i) }
                pushState()
            }, MoreExecutors.directExecutor())
        }
    }

    override fun onStop() {
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        super.onStop()
    }

    override fun onDestroy() { recognizer?.destroy(); web.destroy(); super.onDestroy() }

    // ---------- native -> page ----------

    private fun js(code: String) = runOnUiThread { web.evaluateJavascript(code, null) }

    // Behind live: set when playback resumes after a pause on the same station (the player
    // carries on from its buffer). Cleared by Go live, a new station, or a fresh start.
    private var behind = false
    private var lastOn = false
    private var lastId: String? = null
    private var fresh = false

    private fun pushState() {
        val c = controller ?: return
        val i = Stations.indexOf(c.currentMediaItem?.mediaId)
        val id = c.currentMediaItem?.mediaId
        val onNow = c.playWhenReady
        if (id != lastId) behind = false
        else if (onNow && !lastOn && !fresh && c.mediaItemCount > 0) behind = true
        if (onNow) fresh = false
        lastOn = onNow; lastId = id
        val name = c.currentMediaItem?.mediaMetadata?.title?.toString() ?: ""
        val on = c.playWhenReady
        val text = when {
            !on -> if (c.mediaItemCount > 0) "Stopped" else ""
            c.playbackState == Player.STATE_BUFFERING -> "Buffering…"
            c.isPlaying && behind -> "Playing from where you paused"
            c.isPlaying -> bufferText(c)
            c.playerError != null -> "Reconnecting…"
            else -> "Tuning…"
        }
        val st = JSONObject().put("playing", on).put("index", i).put("text", text).put("live", c.isPlaying && !behind).put("name", name).put("behind", behind && on)
        js("window.radioNative && window.radioNative(${JSONObject.quote(st.toString())})")
    }

    /** "Live", or "Live · buffer 35s, building to 2 min" while the cushion grows. */
    private fun bufferText(c: MediaController): String {
        val target = Stations.bufferSecs(this)
        val have = (c.totalBufferedDuration / 1000).toInt()
        val label = if (target >= 60) "${target / 60} min" else "${target}s"
        return if (target > 10 && have < target - 1) "Live · buffer ${have}s, building to $label" else if (target > 0) "Live · $label buffer" else "Live"
    }

    private fun play(json: String, index: Int) {
        val c = controller ?: run { pendingPlay = json to index; return }
        Stations.setFromJson(this, json)
        fresh = true; behind = false
        c.setMediaItem(MediaItem.Builder().setMediaId("st:$index").build())
        c.prepare(); c.play()
    }

    /** Drop the buffer and reconnect, which lands on the live broadcast. */
    private fun goLive() {
        val c = controller ?: return
        if (c.mediaItemCount == 0) return
        fresh = true; behind = false
        c.stop(); c.prepare(); c.play()
        pushState()
    }

    private fun startListening() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), 2); return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) { js("window.radioNativeHeard('')"); return }
        val r = recognizer ?: SpeechRecognizer.createSpeechRecognizer(this).also { recognizer = it }
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(p: Bundle?) = js("window.radioNativeListening && window.radioNativeListening(true)")
            override fun onResults(b: Bundle?) {
                val text = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: ""
                js("window.radioNativeHeard(${JSONObject.quote(text)})")
            }
            override fun onError(error: Int) = js("window.radioNativeHeard('')")
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        r.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-GB")
        })
    }

    override fun onRequestPermissionsResult(code: Int, perms: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, perms, results)
        if (code == 2 && results.firstOrNull() == PackageManager.PERMISSION_GRANTED) startListening()
    }

    // ---------- page -> native ----------

    private inner class Bridge {
        @JavascriptInterface fun play(presetsJson: String, index: Int) { runOnUiThread { this@MainActivity.play(presetsJson, index) } }
        @JavascriptInterface fun stop() { runOnUiThread { controller?.pause() } }
        @JavascriptInterface fun presetsChanged(presetsJson: String) { Stations.setFromJson(this@MainActivity, presetsJson) }
        @JavascriptInterface fun profile(id: Int, name: String) { Stations.setProfile(this@MainActivity, Person(id, name)) }
        @JavascriptInterface fun setBuffer(secs: Int) { Stations.setBufferSecs(this@MainActivity, secs) }
        @JavascriptInterface fun setVolume(v: Double) { runOnUiThread { controller?.volume = v.toFloat().coerceIn(0f, 1f) } }
        @JavascriptInterface fun keepScreenOn(on: Boolean) {
            runOnUiThread {
                if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
        @JavascriptInterface fun listen() { runOnUiThread { startListening() } }
        @JavascriptInterface fun ready() { runOnUiThread { pushState() } }
        @JavascriptInterface fun goLive() { runOnUiThread { this@MainActivity.goLive() } }
        @JavascriptInterface fun open(url: String) { runOnUiThread { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } }
    }
}
