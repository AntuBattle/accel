package com.getinfinitary.app

import android.app.Application
import android.media.MediaDataSource
import android.media.MediaPlayer
import android.os.Handler
import android.os.Looper
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneJson
import java.io.File
import java.io.IOException
import java.util.Base64
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowMediaPlayer
import org.robolectric.shadows.util.DataSource

/**
 * The captain, "I want to be able to play the video": a card's recording in full screen plays, pauses, seeks and plays
 * again without the app freezing. A piece of it waits on the main thread, where the session lives, so the player asking
 * for one on the main thread would wait on itself for good.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35], shadows = [RecordingPlayerTest.ReadingPlayer::class])
class RecordingPlayerTest {
    /**
     * Android's player as the freezes on a phone showed it: a call waits for a piece on its own thread, and starting has
     * it look for subtitles in one on the thread that made it (`MediaPlayer.scanInternalSubtitleTracks`).
     */
    @Implements(MediaPlayer::class)
    class ReadingPlayer : ShadowMediaPlayer() {
        private val made = Handler(Looper.myLooper() ?: Looper.getMainLooper())
        private var clip: MediaDataSource? = null

        private fun read() { clip?.readAt(0, ByteArray(16), 0, 16) }

        @Implementation override fun setDataSource(source: MediaDataSource) { clip = source; read(); super.setDataSource(source) }
        @Implementation override fun start() { read(); super.start(); made.post(::read) }
        @Implementation override fun _pause() { read(); super._pause() }
        @Implementation override fun getCurrentPosition(): Int { read(); return super.getCurrentPosition() }
    }

    /** The card's own read of a recording, except that a piece asked for on the main thread fails here instead of freezing. */
    private class Pieces(private val ranged: RangedMedia) : MediaDataSource() {
        @Volatile var onMain = 0
        override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
            if (Looper.getMainLooper().isCurrentThread) { onMain += 1; throw IOException("A piece asked for on the main thread waits on itself") }
            return ranged.readAt(position, buffer, offset, size)
        }
        override fun getSize() = ranged.size
        override fun close() = ranged.close()
    }

    private val file = File("../../tests/fixtures/demo/moving-box.mp4").readBytes()
    private val assets = PhoneCardAssets(
        read = { _, _ ->
            PhoneJson.obj(
                "size" to JsonPrimitive(file.size), "contentType" to JsonPrimitive("video/mp4"),
                "data" to JsonPrimitive(Base64.getEncoder().encodeToString(file)),
            )
        },
        font = { null },
    )
    private val clip = Pieces(RangedMedia(assets, "app-frame://media/clip-0123456789abcdef0123456789abcdef.mp4", file.size.toLong()))
    private val players = mutableListOf<RecordingPlayer>()

    private fun open(play: Boolean, startAt: Long = 0) = RecordingPlayer(clip, play, startAt).also { players += it; it.open() }

    @Before fun recording() {
        ShadowMediaPlayer.addMediaInfo(DataSource.toDataSource(clip), ShadowMediaPlayer.MediaInfo(LENGTH_MS, 0))
    }

    @After fun end() = players.forEach { it.release() }

    /** Waits on the player's thread while the main looper answers its reads and moves the clock both run on. */
    private fun until(what: String, condition: () -> Boolean) {
        val end = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (!condition()) {
            assertTrue("Never came: $what", System.nanoTime() < end)
            ShadowLooper.idleMainLooper(50, TimeUnit.MILLISECONDS)
            Thread.sleep(1)
        }
    }

    @Test fun aRecordingPlaysToItsEndAndAgainWithNoPieceAskedForOnTheMainThread() {
        val player = open(play = true)
        until("it plays once opened") { player.state == CardSound.State.Playing }
        until("its clock moves") { player.time > 0 }
        until("it plays to its end") { player.finished }
        assertEquals(CardSound.State.Ended, player.state)
        assertEquals(LENGTH_MS / 1000.0, player.time, 0.0)
        player.toggle()
        until("Replay plays it again") { player.state == CardSound.State.Playing && !player.finished }
        player.toggle()
        until("Pause pauses it") { player.state == CardSound.State.Paused }
        assertEquals("Pieces asked for on the main thread", 0, clip.onMain)
    }

    @Test fun aRecordingOpenedPausedStandsWhereTheCardLeftItAndSeeks() {
        val player = open(play = false, startAt = 1_500)
        until("it opens paused") { player.state == CardSound.State.Paused }
        assertEquals("Where the card's player stood", 1.5, player.time, 0.0)
        player.seek(2.0)
        player.toggle()
        until("it plays on from where it was put") { player.state == CardSound.State.Playing && player.time > 2.0 }
        player.pause()
        until("leaving the app pauses it") { player.state == CardSound.State.Paused }
        assertEquals("Pieces asked for on the main thread", 0, clip.onMain)
    }

    private companion object {
        /** The fixture's length (tests/helpers/mp4Fixture.ts, `MOVING_BOX`). */
        const val LENGTH_MS = 3_000
    }
}
