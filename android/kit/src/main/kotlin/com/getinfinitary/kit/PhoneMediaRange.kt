package com.getinfinitary.kit

/**
 * One `Range` header read against a file of known size, as a browser's media element sends it (RFC 9110, section 14):
 * what a card frame's player asks of the app's media address, which the app answers with 206 and `Content-Range`.
 */
object PhoneMediaRange {
    /** The bytes `start` to `end`, both included. */
    data class Span(val start: Long, val end: Long) {
        val length: Long get() = end - start + 1
        fun contentRange(size: Long) = "bytes $start-$end/$size"
    }

    sealed interface Reading {
        /** No range asked: the whole file. */
        data object Whole : Reading
        data class Partial(val span: Span) : Reading
        /** A range that starts past the file's end: answered 416 with `Content-Range: bytes * / size`. */
        data object Unsatisfiable : Reading
    }

    private val SINGLE = Regex("^bytes=(\\d*)-(\\d*)$")

    /**
     * The one span a header asks of a file of `size` bytes: `bytes=a-b`, `bytes=a-` to the end and `bytes=-n` for the
     * last n bytes, an end past the file's own clipped to it. A header that names several spans or is not a byte range
     * is read as none, so the whole file answers, as a server that ignores a range does.
     */
    fun read(header: String?, size: Long): Reading {
        val match = header?.trim()?.let { SINGLE.matchEntire(it) } ?: return Reading.Whole
        val (first, last) = match.destructured
        if (first.isEmpty() && last.isEmpty()) return Reading.Whole
        val start: Long
        val end: Long
        if (first.isEmpty()) {
            val tail = last.toLongOrNull() ?: return Reading.Whole
            if (tail == 0L) return Reading.Unsatisfiable
            start = maxOf(0, size - tail)
            end = size - 1
        } else {
            start = first.toLongOrNull() ?: return Reading.Unsatisfiable
            end = if (last.isEmpty()) size - 1 else minOf(last.toLongOrNull() ?: return Reading.Whole, size - 1)
        }
        return if (start >= size || end < start) Reading.Unsatisfiable else Reading.Partial(Span(start, end))
    }
}
