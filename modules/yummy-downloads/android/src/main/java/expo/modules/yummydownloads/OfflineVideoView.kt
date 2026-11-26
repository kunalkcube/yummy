package expo.modules.yummydownloads

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.LinearLayout
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.abs

@OptIn(UnstableApi::class)
class OfflineVideoView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  val onPlaybackError by EventDispatcher()
  val onReady by EventDispatcher()
  val onPlaybackProgress by EventDispatcher()
  var requestedId = ""
  var resumePositionMs = 0L
  var resumeDurationMs = 0L
  private val video = PlayerView(context).apply {
    setShowSubtitleButton(true)
    layoutParams = LinearLayout.LayoutParams(-1, -1)
  }
  private var player: ExoPlayer? = null
  private var downloadId = ""
  private var lastTime: Long? = null
  private var advanced = false
  private var sequence = 0
  private val handler = Handler(Looper.getMainLooper())
  private val tick = object : Runnable {
    override fun run() {
      val exo = player ?: return
      if (exo.isPlaying) {
        val position = exo.currentPosition
        val movement = position - (lastTime ?: position)
        lastTime = position
        if (movement in 1..3_000) {
          advanced = true
          report("progress", false)
        }
      }
      handler.postDelayed(this, 750)
    }
  }

  private fun report(type: String, flush: Boolean) {
    val exo = player ?: return
    val duration = exo.duration
    if (!advanced || duration <= 0) return
    onPlaybackProgress(mapOf("type" to type, "sequence" to ++sequence,
      "position" to exo.currentPosition.coerceIn(0, duration) / 1_000.0,
      "duration" to duration / 1_000.0, "flush" to flush))
  }

  init { addView(video) }

  fun load(id: String) {
    if (downloadId == id && player != null) return
    downloadId = id
    release()
    if (id.isEmpty()) return
    try {
      val download = DownloadStore.completed(context, id)
      val meta = DownloadStore.metadata(download.request)
      val item = DownloadStore.offlineItem(context, id)
      lastTime = null
      advanced = false
      sequence = 0
      var prepared = false
      player = ExoPlayer.Builder(context)
        .setMediaSourceFactory(DefaultMediaSourceFactory(DownloadStore.offlineSource()))
        .build().also { exo ->
          video.player = exo
          exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, meta.optString("caption") == "None").build()
          exo.addListener(object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) {
              if (player !== exo) return
              report("progress", true)
              handler.removeCallbacks(tick)
              onPlaybackError(mapOf("message" to "The offline video could not be played. Try downloading it again."))
            }
            override fun onPlaybackStateChanged(state: Int) {
              if (player !== exo) return
              if (state == Player.STATE_READY && !prepared) {
                prepared = true
                if (exo.isCurrentMediaItemSeekable && resumePositionMs in 1 until exo.duration &&
                    abs(exo.duration - resumeDurationMs) <= 2_000) {
                  exo.seekTo(resumePositionMs)
                }
                onReady(mapOf("durationMs" to exo.duration))
                exo.playWhenReady = true
                handler.post(tick)
              } else if (state == Player.STATE_ENDED) {
                report("ended", true)
                advanced = false
                lastTime = null
              }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
              lastTime = null
              if (!isPlaying && exo.playbackState != Player.STATE_ENDED) report("progress", true)
            }

            override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
              lastTime = null
              if (reason == Player.DISCONTINUITY_REASON_SEEK) report("progress", true)
            }
          })
          exo.setMediaItem(item)
          exo.prepare()
        }
    } catch (_: Exception) {
      onPlaybackError(mapOf("message" to "This offline video is incomplete or missing. Download it again."))
    }
  }

  fun release() {
    handler.removeCallbacks(tick)
    video.player = null
    val previous = player
    player = null
    previous?.release()
  }

  override fun onDetachedFromWindow() { release(); super.onDetachedFromWindow() }
  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (visibility != View.VISIBLE) player?.pause()
  }
}
