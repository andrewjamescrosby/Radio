package com.blyzard.radio

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.google.common.util.concurrent.ListenableFuture
import com.google.common.util.concurrent.MoreExecutors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The phone screen: your ten presets as big tiles and a big play button. Playback itself
 * lives in PlaybackService, which Android Auto uses too. The swipe dial stays in the web
 * app; this screen is for setting a profile and quick control.
 */
class MainActivity : AppCompatActivity() {

    private val BG = Color.parseColor("#0D0E10")
    private val SURF = Color.parseColor("#17191C")
    private val INK = Color.parseColor("#E8E9EB")
    private val MUT = Color.parseColor("#8B9098")
    private val OR = Color.parseColor("#FF5A14")

    private var controllerFuture: ListenableFuture<MediaController>? = null
    private val controller get() = controllerFuture?.takeIf { it.isDone }?.get()

    private lateinit var who: Button
    private lateinit var status: TextView
    private lateinit var play: Button
    private lateinit var row: LinearLayout
    private var stations: List<Station> = emptyList()

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) // radio on the dashboard

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BG)
            setPadding(dp(16), dp(12), dp(16), dp(12))
        }

        // top bar: name, status, profile
        val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val titles = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        titles.addView(TextView(this).apply { text = "Radio"; setTextColor(INK); textSize = 26f; typeface = Typeface.DEFAULT_BOLD })
        status = TextView(this).apply { text = "Pick a station"; setTextColor(MUT); textSize = 14f }
        titles.addView(status)
        top.addView(titles, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        who = pill("Profile").apply { setOnClickListener { pickProfile() } }
        top.addView(who)
        top.addView(pill("Dial").apply {
            setOnClickListener { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://radio.blyzard.com"))) }
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { leftMargin = dp(8) })
        root.addView(top)

        // the presets, as a sideways row of big tiles
        row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val scroller = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; addView(row) }
        root.addView(scroller, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))

        // big play / stop, easy to hit while driving
        play = Button(this).apply {
            text = "▶  Play"; textSize = 24f; setTextColor(Color.WHITE); isAllCaps = false
            background = GradientDrawable().apply { cornerRadius = dp(40).toFloat(); setColor(OR) }
            setOnClickListener { toggle() }
        }
        root.addView(play, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(80)))

        setContentView(root)

        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        }

        who.text = Stations.profileName(this).ifBlank { "Profile" }
        stations = Stations.cached(this)
        drawTiles()
        if (Stations.profileId(this) == 0) pickProfile() else reload()
    }

    override fun onStart() {
        super.onStart()
        val token = SessionToken(this, ComponentName(this, PlaybackService::class.java))
        controllerFuture = MediaController.Builder(this, token).buildAsync().also { f ->
            f.addListener({
                f.get().addListener(object : Player.Listener {
                    override fun onEvents(player: Player, events: Player.Events) = refreshState()
                })
                refreshState()
            }, MoreExecutors.directExecutor())
        }
    }

    override fun onStop() {
        controllerFuture?.let { MediaController.releaseFuture(it) }
        controllerFuture = null
        super.onStop()
    }

    private fun pill(label: String) = Button(this).apply {
        text = label; isAllCaps = false; textSize = 15f; setTextColor(INK)
        background = GradientDrawable().apply { cornerRadius = dp(22).toFloat(); setColor(SURF) }
        minHeight = dp(48); setPadding(dp(18), 0, dp(18), 0)
    }

    private fun reload() = lifecycleScope.launch {
        stations = Stations.refresh(this@MainActivity)
        drawTiles()
        if (stations.isEmpty()) status.text = "No presets yet. Set them up in the web app"
    }

    private fun drawTiles() {
        row.removeAllViews()
        val size = (resources.displayMetrics.heightPixels * 0.45).toInt().coerceIn(dp(120), dp(260))
        stations.forEachIndexed { i, s ->
            val tile = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER_HORIZONTAL
                setPadding(dp(8), dp(8), dp(8), dp(8))
                setOnClickListener { playAt(i) }
            }
            val img = ImageView(this).apply {
                scaleType = ImageView.ScaleType.FIT_CENTER
                setPadding(dp(12), dp(12), dp(12), dp(12))
                background = GradientDrawable().apply { cornerRadius = dp(20).toFloat(); setColor(Color.parseColor("#F2F2F2")) }
                contentDescription = s.name
            }
            tile.addView(img, LinearLayout.LayoutParams(size, size))
            tile.addView(TextView(this).apply {
                text = "${i + 1}. ${s.name}"; setTextColor(INK); textSize = 15f; gravity = Gravity.CENTER
                setPadding(0, dp(6), 0, 0)
            }, LinearLayout.LayoutParams(size, LinearLayout.LayoutParams.WRAP_CONTENT))
            tile.tag = i
            row.addView(tile)
            loadLogo(s, img)
        }
        refreshState()
    }

    private fun loadLogo(s: Station, img: ImageView) {
        val uri = Stations.artworkUri(s.logo) ?: return
        lifecycleScope.launch {
            val bmp = withContext(Dispatchers.IO) {
                try { contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it) } } catch (e: Exception) { null }
            }
            if (bmp != null) img.setImageBitmap(bmp)
        }
    }

    private fun playAt(i: Int) {
        val c = controller ?: return
        c.setMediaItem(MediaItem.Builder().setMediaId("st:$i").build())
        c.prepare(); c.play()
        status.text = "Tuning…"
    }

    private fun toggle() {
        val c = controller ?: return
        if (c.isPlaying || c.playWhenReady) c.pause()
        else if (c.mediaItemCount > 0) { c.prepare(); c.play() }
        else playAt(Stations.lastIndex(this).coerceIn(0, (stations.size - 1).coerceAtLeast(0)))
    }

    private fun refreshState() {
        val c = controller
        val cur = Stations.indexOf(c?.currentMediaItem?.mediaId)
        for (v in 0 until row.childCount) {
            val t = row.getChildAt(v)
            t.alpha = if (cur < 0 || t.tag == cur) 1f else 0.55f
        }
        if (c == null) return
        val on = c.playWhenReady
        play.text = if (on) "■  Stop" else "▶  Play"
        val name = stations.getOrNull(cur)?.name
        status.text = when {
            name == null -> "Pick a station"
            !on -> "$name · stopped"
            c.playbackState == Player.STATE_BUFFERING -> "$name · tuning…"
            c.isPlaying -> "$name · live"
            else -> name
        }
        if (cur >= 0) (row.getChildAt(cur) as? View)?.let { v ->
            (row.parent as? HorizontalScrollView)?.smoothScrollTo((v.left - dp(24)).coerceAtLeast(0), 0)
        }
    }

    private fun pickProfile() = lifecycleScope.launch {
        val people = try { Stations.people() } catch (e: Exception) { emptyList() }
        if (people.isEmpty()) { status.text = "Can't reach radio.blyzard.com just now"; return@launch }
        AlertDialog.Builder(this@MainActivity)
            .setTitle("Who's listening?")
            .setItems(people.map { it.name }.toTypedArray()) { _, w ->
                Stations.setProfile(this@MainActivity, people[w])
                who.text = people[w].name
                controller?.stop()
                reload()
            }
            .show()
    }
}
