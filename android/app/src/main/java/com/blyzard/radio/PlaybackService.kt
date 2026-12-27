package com.blyzard.radio

import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.LibraryResult
import androidx.media3.session.MediaLibraryService
import androidx.media3.session.MediaSession
import com.google.common.collect.ImmutableList
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.guava.future

/**
 * Plays the stations. Android Auto, the phone screen, the lock screen and "Hey Google"
 * all talk to this one service, so they always agree on what's playing.
 */
@OptIn(UnstableApi::class)
class PlaybackService : MediaLibraryService() {

    private lateinit var player: ExoPlayer
    private var session: MediaLibrarySession? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val main = Handler(Looper.getMainLooper())
    private var retries = 0

    override fun onCreate() {
        super.onCreate()

        // A deep buffer to ride out patchy signal (mid Wales): hold up to 2 minutes,
        // start as soon as a few seconds are in hand.
        val load = DefaultLoadControl.Builder()
            .setBufferDurationsMs(30_000, 120_000, 2_500, 5_000)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()
        val http = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(10_000)
            .setReadTimeoutMs(15_000)
            .setUserAgent("Radio (radio.blyzard.com) Android")
        player = ExoPlayer.Builder(this)
            .setLoadControl(load)
            .setMediaSourceFactory(DefaultMediaSourceFactory(DefaultDataSource.Factory(this, http)))
            .setAudioAttributes(
                AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(),
                true, // pause for sat-nav and calls, resume after
            )
            .setHandleAudioBecomingNoisy(true) // headphones out: stop
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()

        player.addListener(object : Player.Listener {
            // Dropped stream: keep reconnecting to the same station for as long as it's meant
            // to be playing, backing off up to 30 s between tries.
            override fun onPlayerError(error: PlaybackException) {
                if (!player.playWhenReady) return
                retries++
                main.postDelayed({ if (player.playWhenReady) reconnect() }, minOf(2000L * retries, 30_000L))
            }
            override fun onIsPlayingChanged(isPlaying: Boolean) { if (isPlaying) retries = 0 }

            // Many radio servers close each listener's connection after a while (often 20 to
            // 30 minutes). The player sees that as the stream ending and would stop, or move on
            // to the next preset. A live station never really ends, so reconnect to it.
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED && player.playWhenReady) main.postDelayed({ reconnect() }, 500)
            }
            override fun onMediaItemTransition(item: MediaItem?, reason: Int) {
                if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                    // the stream ended and the playlist moved on by itself: go back to the station
                    val back = Stations.lastIndex(this@PlaybackService)
                    if (back in 0 until player.mediaItemCount && back != player.currentMediaItemIndex) {
                        main.post { player.seekToDefaultPosition(back); player.prepare(); player.play() }
                        return
                    }
                }
                Stations.indexOf(item?.mediaId).takeIf { it >= 0 }?.let { Stations.setLastIndex(this@PlaybackService, it) }
            }
        })

        session = MediaLibrarySession.Builder(this, player, Callback()).build()
        main.post(pace)
    }

    /**
     * The buffer setting (from the dial's Buffer button): play 4% slower, pitch kept, until
     * that much audio is in hand (about 2.4 s gained a minute), then normal speed.
     */
    private val pace = object : Runnable {
        override fun run() {
            val target = Stations.bufferSecs(this@PlaybackService) * 1000L
            val speed = if (player.isPlaying && target > 10_000 && player.totalBufferedDuration < target - 1000) 0.96f else 1f
            if (player.playbackParameters.speed != speed) player.setPlaybackSpeed(speed)
            main.postDelayed(this, 3000)
        }
    }

    /** Reconnect to the current station at the live point. */
    private fun reconnect() {
        if (player.mediaItemCount == 0) return
        player.seekToDefaultPosition(player.currentMediaItemIndex)
        player.prepare()
        player.play()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo) = session

    override fun onTaskRemoved(rootIntent: android.content.Intent?) {
        if (!player.playWhenReady || player.mediaItemCount == 0) stopSelf()
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        scope.cancel()
        session?.run { player.release(); release() }
        session = null
        super.onDestroy()
    }

    private inner class Callback : MediaLibrarySession.Callback {
        private val ROOT = "root"

        private fun rootItem() = MediaItem.Builder().setMediaId(ROOT).setMediaMetadata(
            MediaMetadata.Builder().setTitle("Presets").setIsBrowsable(true).setIsPlayable(false)
                .setMediaType(MediaMetadata.MEDIA_TYPE_FOLDER_RADIO_STATIONS).build()
        ).build()

        override fun onGetLibraryRoot(
            session: MediaLibrarySession, browser: MediaSession.ControllerInfo, params: LibraryParams?,
        ): ListenableFuture<LibraryResult<MediaItem>> = Futures.immediateFuture(LibraryResult.ofItem(rootItem(), params))

        // The car asks for the list: give the cached one instantly if we have it, else fetch.
        override fun onGetChildren(
            session: MediaLibrarySession, browser: MediaSession.ControllerInfo, parentId: String,
            page: Int, pageSize: Int, params: LibraryParams?,
        ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> = scope.future {
            if (parentId != ROOT) return@future LibraryResult.ofItemList(ImmutableList.of(), params)
            val list = Stations.refresh(this@PlaybackService)
            LibraryResult.ofItemList(ImmutableList.copyOf(Stations.items(list)), params)
        }

        override fun onGetItem(
            session: MediaLibrarySession, browser: MediaSession.ControllerInfo, mediaId: String,
        ): ListenableFuture<LibraryResult<MediaItem>> {
            val list = Stations.cached(this@PlaybackService)
            val i = Stations.indexOf(mediaId)
            return Futures.immediateFuture(
                if (i in list.indices) LibraryResult.ofItem(Stations.item(i, list[i]), null)
                else LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE)
            )
        }

        override fun onSearch(
            session: MediaLibrarySession, browser: MediaSession.ControllerInfo, query: String, params: LibraryParams?,
        ): ListenableFuture<LibraryResult<Void>> {
            val list = Stations.cached(this@PlaybackService)
            session.notifySearchResultChanged(browser, query, if (Stations.match(list, query) >= 0) 1 else 0, params)
            return Futures.immediateFuture(LibraryResult.ofVoid())
        }

        override fun onGetSearchResult(
            session: MediaLibrarySession, browser: MediaSession.ControllerInfo, query: String,
            page: Int, pageSize: Int, params: LibraryParams?,
        ): ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> {
            val list = Stations.cached(this@PlaybackService)
            val i = Stations.match(list, query)
            val out = if (i >= 0) ImmutableList.of(Stations.item(i, list[i])) else ImmutableList.of()
            return Futures.immediateFuture(LibraryResult.ofItemList(out, params))
        }

        /**
         * Something asked to play a station (tile tapped in the car, the phone, or a voice
         * search). Load all ten as a playlist starting at that one, so the steering-wheel
         * skip buttons step through the presets.
         */
        override fun onSetMediaItems(
            mediaSession: MediaSession, controller: MediaSession.ControllerInfo,
            mediaItems: MutableList<MediaItem>, startIndex: Int, startPositionMs: Long,
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> = scope.future {
            var list = Stations.cached(this@PlaybackService)
            if (list.isEmpty()) list = Stations.refresh(this@PlaybackService)
            val req = mediaItems.getOrNull(startIndex.coerceAtLeast(0)) ?: mediaItems.firstOrNull()
            val query = req?.requestMetadata?.searchQuery
            var i = when {
                !query.isNullOrBlank() -> Stations.match(list, query)
                else -> Stations.indexOf(req?.mediaId)
            }
            if (i !in list.indices) i = Stations.lastIndex(this@PlaybackService).coerceIn(0, (list.size - 1).coerceAtLeast(0))
            retries = 0
            MediaSession.MediaItemsWithStartPosition(Stations.items(list), i, C.TIME_UNSET)
        }

        override fun onAddMediaItems(
            mediaSession: MediaSession, controller: MediaSession.ControllerInfo, mediaItems: MutableList<MediaItem>,
        ): ListenableFuture<MutableList<MediaItem>> {
            val list = Stations.cached(this@PlaybackService)
            val out = mediaItems.mapNotNull { m ->
                val q = m.requestMetadata.searchQuery
                val i = if (!q.isNullOrBlank()) Stations.match(list, q) else Stations.indexOf(m.mediaId)
                if (i in list.indices) Stations.item(i, list[i]) else null
            }.toMutableList()
            return Futures.immediateFuture(out)
        }

        // "Resume" from the car or the lock screen after the app was closed: the last station.
        override fun onPlaybackResumption(
            mediaSession: MediaSession, controller: MediaSession.ControllerInfo,
        ): ListenableFuture<MediaSession.MediaItemsWithStartPosition> = scope.future {
            var list = Stations.cached(this@PlaybackService)
            if (list.isEmpty()) list = Stations.refresh(this@PlaybackService)
            val i = Stations.lastIndex(this@PlaybackService).coerceIn(0, (list.size - 1).coerceAtLeast(0))
            MediaSession.MediaItemsWithStartPosition(Stations.items(list), i, C.TIME_UNSET)
        }
    }
}
