package com.getinfinitary.app

import android.os.Looper
import android.webkit.WebResourceResponse
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.PhoneMediaRange
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.io.InputStream

/**
 * A card recording as a browser's media element reads it: by byte range, a piece at a time through the computer
 * (docs/android.md, "Cards"), so a recording up to 1 GB plays without the phone holding the file.
 */
internal object CardMediaStream {
    /** The reads the stream makes happen on the main thread, where the session lives, while the WebView thread waits. */
    private class Pieces(
        private val assets: PhoneCardAssets,
        private val address: String,
        private val job: Job,
        private var position: Long,
        private val end: Long,
    ) : InputStream() {
        override fun read(): Int {
            val one = ByteArray(1)
            return if (read(one, 0, 1) < 0) -1 else one[0].toInt() and 0xff
        }

        override fun read(into: ByteArray, offset: Int, length: Int): Int {
            if (length == 0) return 0
            if (position > end) return -1
            val want = minOf(length.toLong(), end - position + 1).toInt()
            val got = runCatching {
                runBlocking { withContext(job + Dispatchers.Main) { assets.readRecording(address, position, into, offset, want) } }
            }.getOrElse { throw java.io.IOException("The recording could not be read.") }
            if (got <= 0) return -1
            position += got
            return got
        }

        override fun available(): Int = minOf(end - position + 1, Int.MAX_VALUE.toLong()).toInt().coerceAtLeast(0)
    }

    /** Whether `address` names an MP4 recording, which this answers by range; any other asset is read whole. */
    fun isRecording(address: String): Boolean =
        PhoneCardAssets.served(address)?.let { (host, name) -> host == PhoneCardAssets.MEDIA && name.endsWith(".mp4") } == true

    /**
     * The answer to one request for a recording: 200 with the whole file when no range is asked, 206 with
     * `Content-Range` for one span, and 416 for a span past its end. Null where the recording cannot be read.
     */
    fun serve(address: String, range: String?, assets: PhoneCardAssets, job: Job): WebResourceResponse? {
        if (Looper.myLooper() == Looper.getMainLooper()) return null
        val recording = runCatching { runBlocking { withContext(job + Dispatchers.Main) { assets.recordingOf(address) } } }.getOrNull() ?: return null
        val headers = mutableMapOf("Access-Control-Allow-Origin" to "*", "X-Content-Type-Options" to "nosniff", "Accept-Ranges" to "bytes")
        return when (val reading = PhoneMediaRange.read(range, recording.size)) {
            PhoneMediaRange.Reading.Whole -> {
                headers["Content-Length"] = recording.size.toString()
                WebResourceResponse(recording.contentType, null, 200, "OK", headers, Pieces(assets, address, job, 0, recording.size - 1))
            }
            is PhoneMediaRange.Reading.Partial -> {
                headers["Content-Range"] = reading.span.contentRange(recording.size)
                headers["Content-Length"] = reading.span.length.toString()
                WebResourceResponse(recording.contentType, null, 206, "Partial Content", headers, Pieces(assets, address, job, reading.span.start, reading.span.end))
            }
            PhoneMediaRange.Reading.Unsatisfiable -> {
                headers["Content-Range"] = "bytes */${recording.size}"
                WebResourceResponse("text/plain", "utf-8", 416, "Range Not Satisfiable", headers, ByteArrayInputStream(ByteArray(0)))
            }
        }
    }
}
