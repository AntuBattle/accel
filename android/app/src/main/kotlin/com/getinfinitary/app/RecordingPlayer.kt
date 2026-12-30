package com.getinfinitary.app

import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * The system player of a recording whose pieces come from the computer, on a thread of its own. A call on the player can
 * wait for a piece, and so can the player itself, on the thread that made it, when it looks for subtitles as it starts.
 * A piece waits on the main thread, where the session lives ([RangedMedia]), so a player made or called on the main
 * thread waits on itself and freezes the app: only [thread] touches it.
 */
internal class RecordingPlayer(private val clip: MediaDataSource, private val play: Boolean, private val startAt: Long) {
    var state by mutableStateOf(CardSound.State.Loading); private set
    var aspect by mutableFloatStateOf(16f / 9f); private set
    /** Where the recording stands and how long it is, in seconds. */
    var time by mutableDoubleStateOf(0.0); private set
    var length by mutableDoubleStateOf(0.0); private set
    /** It played to its end and has not been played again since. */
    var finished by mutableStateOf(false); private set

    private val thread = HandlerThread("card-recording").apply { start() }
    private val calls = Handler(thread.looper)
    private var player: MediaPlayer? = null
    private var surface: Surface? = null

    private val clock = object : Runnable {
        override fun run() {
            val playing = player?.takeIf { state == CardSound.State.Playing } ?: return
            time = playing.currentPosition / 1000.0
            calls.postDelayed(this, CLOCK_MS)
        }
    }

    /** Asked once the composition that made it applied: before that, [thread] cannot read the state it writes. */
    fun open() = ask {
        val opened = MediaPlayer()
        player = opened
        opened.setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build())
        opened.setOnPreparedListener {
            length = it.duration / 1000.0
            if (startAt > 0) { it.seekTo(startAt.toInt().coerceAtMost(it.duration)); time = startAt / 1000.0 }
            if (play) start(it) else state = CardSound.State.Paused
        }
        opened.setOnVideoSizeChangedListener { _, width, height -> if (width > 0 && height > 0) aspect = width.toFloat() / height }
        opened.setOnCompletionListener { time = length; state = CardSound.State.Ended; finished = true }
        opened.setOnErrorListener { _, _, _ -> state = CardSound.State.Failed; true }
        opened.setDataSource(clip)
        opened.prepareAsync()
    }

    /** Play, Pause or Replay, as the controls read. */
    fun toggle() = ask {
        val held = player ?: return@ask
        when (state) {
            CardSound.State.Playing -> pause(held)
            CardSound.State.Ended -> { held.seekTo(0); time = 0.0; start(held) }
            CardSound.State.Paused -> start(held)
            CardSound.State.Loading, CardSound.State.Failed -> {}
        }
    }

    fun again() = ask {
        val held = player ?: return@ask
        held.seekTo(0)
        time = 0.0
        start(held)
    }

    fun seek(seconds: Double) {
        val to = seconds.coerceIn(0.0, length)
        time = to
        ask {
            player?.seekTo((to * 1000).toInt())
            if (state == CardSound.State.Ended) state = CardSound.State.Paused
        }
    }

    fun pause() {
        ask { player?.let { if (state == CardSound.State.Playing) pause(it) } }
    }

    fun show(texture: SurfaceTexture) = ask { surface = Surface(texture).also { player?.setSurface(it) } }

    /** The player lets the picture go before its texture is released, so the view hands the texture over to this. */
    fun hide(texture: SurfaceTexture) {
        val taken = calls.post {
            player?.setSurface(null)
            surface?.release()
            surface = null
            texture.release()
        }
        if (!taken) texture.release()
    }

    /** The sheet left, which can come before its picture's texture goes. */
    fun release() {
        calls.post {
            player?.release()
            player = null
            surface?.release()
            surface = null
            thread.quitSafely()
        }
    }

    private fun start(held: MediaPlayer) {
        held.start()
        state = CardSound.State.Playing
        finished = false
        calls.removeCallbacks(clock)
        calls.post(clock)
    }

    private fun pause(held: MediaPlayer) {
        held.pause()
        state = CardSound.State.Paused
    }

    /** The system player refuses a call by throwing once it failed, which can come before it says so. */
    private fun ask(call: () -> Unit) {
        calls.post {
            try {
                call()
            } catch (_: Exception) {
                state = CardSound.State.Failed
            }
        }
    }

    private companion object {
        const val CLOCK_MS = 250L
    }
}
