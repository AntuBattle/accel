package com.getinfinitary.kit

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.Base64

/**
 * The captain: "I want to be able to play the video", a recording of up to 1 GB in the card itself. The phone reads such
 * a recording in 1 MiB pieces as the player asks for places in it, and answers the player's `Range` header the way a
 * web server does (RFC 9110, section 14), so no read holds the whole file.
 */
class PhoneCardMediaTest {
    private val mib = 1024 * 1024
    private val whole = ByteArray(2 * mib + 10) { (it * 31 + it / 7).toByte() }

    private class Computer(val file: ByteArray, val size: Long = file.size.toLong()) {
        val asked = mutableListOf<Long>()
        val assets = PhoneCardAssets(
            read = { _, args ->
                val start = (args[1] as JsonPrimitive).content.toLong()
                val length = (args[2] as JsonPrimitive).content.toLong()
                asked += start
                val data = file.copyOfRange(start.toInt(), minOf(file.size.toLong(), start + length).toInt())
                PhoneJson.obj(
                    "size" to JsonPrimitive(size), "contentType" to JsonPrimitive("video/mp4"),
                    "data" to JsonPrimitive(Base64.getEncoder().encodeToString(data)),
                )
            },
            font = { null },
        )
    }

    private val address = "app-frame://media/clip-0123456789abcdef0123456789abcdef.mp4"

    @Test fun aReadAcrossTwoPiecesReturnsTheFilesOwnBytes() = runBlocking {
        val computer = Computer(whole)
        val into = ByteArray(100)
        val got = computer.assets.readRecording(address, mib - 40L, into, 0, 100)
        assertEquals(100, got)
        assertArrayEquals(whole.copyOfRange(mib - 40, mib + 60), into)
        assertEquals(listOf(0L, mib.toLong()), computer.asked.sorted())
    }

    @Test fun aPieceAskedAgainIsNotReadAgain() = runBlocking {
        val computer = Computer(whole)
        val into = ByteArray(10)
        computer.assets.readRecording(address, 5, into, 0, 10)
        computer.assets.readRecording(address, 50, into, 0, 10)
        assertEquals(listOf(0L), computer.asked)
    }

    @Test fun aReadPastTheEndReturnsMinusOneAndTheLastReadStopsAtTheEnd() = runBlocking {
        val computer = Computer(whole)
        val into = ByteArray(64)
        assertEquals(-1, computer.assets.readRecording(address, whole.size.toLong(), into, 0, 64))
        assertEquals(10, computer.assets.readRecording(address, whole.size - 10L, into, 0, 64))
    }

    @Test fun aRecordingOverAGigabyteIsRefused() {
        val computer = Computer(ByteArray(mib), size = 1024L * mib + 1)
        try { runBlocking { computer.assets.recordingOf(address) }; fail("a recording over 1 GiB loaded") } catch (_: PhoneError.InvalidReply) {}
    }

    @Test fun aRecordingOfOneGigabyteTakesOnlyItsFirstPiece() = runBlocking {
        val computer = Computer(ByteArray(mib), size = 1024L * mib)
        assertEquals(1024L * mib, computer.assets.recordingOf(address).size)
        assertEquals(listOf(0L), computer.asked)
    }

    @Test fun aSizeThatChangesBetweenPiecesIsRefused() {
        var size = whole.size.toLong()
        val assets = PhoneCardAssets(
            read = { _, args ->
                val start = (args[1] as JsonPrimitive).content.toLong()
                val data = whole.copyOfRange(start.toInt(), minOf(whole.size.toLong(), start + mib).toInt())
                PhoneJson.obj("size" to JsonPrimitive(size.also { size += 1 }), "contentType" to JsonPrimitive("video/mp4"),
                    "data" to JsonPrimitive(Base64.getEncoder().encodeToString(data)))
            },
            font = { null },
        )
        try { runBlocking { assets.readRecording(address, 0, ByteArray(1), 0, 1); assets.readRecording(address, mib + 1L, ByteArray(1), 0, 1) }; fail("a moving size was read") } catch (_: PhoneError.InvalidReply) {}
    }

    private fun span(header: String?, size: Long) = PhoneMediaRange.read(header, size)

    @Test fun noRangeAsksTheWholeFile() = assertEquals(PhoneMediaRange.Reading.Whole, span(null, 100))

    @Test fun aClosedRangeIsAnsweredWithItsBytes() {
        val reading = span("bytes=10-19", 100) as PhoneMediaRange.Reading.Partial
        assertEquals(10L, reading.span.start); assertEquals(19L, reading.span.end); assertEquals(10L, reading.span.length)
        assertEquals("bytes 10-19/100", reading.span.contentRange(100))
    }

    @Test fun anOpenRangeRunsToTheEnd() =
        assertEquals(PhoneMediaRange.Reading.Partial(PhoneMediaRange.Span(90, 99)), span("bytes=90-", 100))

    @Test fun aSuffixRangeIsTheLastBytes() =
        assertEquals(PhoneMediaRange.Reading.Partial(PhoneMediaRange.Span(95, 99)), span("bytes=-5", 100))

    @Test fun anEndPastTheFileIsClipped() =
        assertEquals(PhoneMediaRange.Reading.Partial(PhoneMediaRange.Span(50, 99)), span("bytes=50-5000", 100))

    @Test fun aStartPastTheEndIsUnsatisfiable() {
        assertEquals(PhoneMediaRange.Reading.Unsatisfiable, span("bytes=100-", 100))
        assertEquals(PhoneMediaRange.Reading.Unsatisfiable, span("bytes=30-20", 100))
    }

    @Test fun severalRangesOrOtherUnitsAreReadAsNone() {
        assertEquals(PhoneMediaRange.Reading.Whole, span("bytes=0-4,10-14", 100))
        assertEquals(PhoneMediaRange.Reading.Whole, span("items=0-4", 100))
    }


    // Formal verification, the range rule: a span the phone answers a player with always lies inside the file, starts
    // no later than it ends, and is the bytes the header named. Bounded check: every file size 1..12 against every
    // header "bytes=a-b", "bytes=a-" and "bytes=-n" for a and b in 0..14, run on the real parser. The expected span is
    // worked out from the header's own words (RFC 9110, section 14.1.2), not from the parser.
    @Test fun everySpanTheParserAnswersLiesInsideTheFileAndIsWhatTheHeaderAsked() {
        for (fileSize in 1L..12L) for (a in 0L..14L) {
            for (b in 0L..14L) {
                val reading = span("bytes=$a-$b", fileSize)
                if (a >= fileSize || b < a) assertEquals("bytes=$a-$b of $fileSize", PhoneMediaRange.Reading.Unsatisfiable, reading)
                else assertEquals("bytes=$a-$b of $fileSize", PhoneMediaRange.Reading.Partial(PhoneMediaRange.Span(a, minOf(b, fileSize - 1))), reading)
            }
            val open = span("bytes=$a-", fileSize)
            if (a >= fileSize) assertEquals(PhoneMediaRange.Reading.Unsatisfiable, open)
            else assertEquals(PhoneMediaRange.Reading.Partial(PhoneMediaRange.Span(a, fileSize - 1)), open)
            if (a >= 1) assertEquals(PhoneMediaRange.Reading.Partial(PhoneMediaRange.Span(maxOf(0, fileSize - a), fileSize - 1)), span("bytes=-$a", fileSize))
        }
    }

    // Formal verification, the marks rule: a box or line made from any finger positions, inside or outside the picture,
    // lies wholly inside it. Bounded check: every picture 1..6 by 1..6 and every drag between positions -2..8 on both axes.
    @Test fun everyMarkLiesInsideItsPicture() {
        for (w in 1..6) for (h in 1..6) {
            val size = PhoneMarks.Size(w, h)
            val range = (-2..8).map { it.toDouble() }
            for (x1 in range) for (y1 in range) for (x2 in range) for (y2 in range) {
                val box = PhoneMarks.box(size, x1, y1, x2, y2).box!!
                assertTrue("$w x $h from $x1,$y1 to $x2,$y2: $box", box.x >= 0 && box.y >= 0 && box.width >= 0 && box.height >= 0 && box.x + box.width <= w && box.y + box.height <= h)
            }
            for (x in range) for (y in range) {
                val point = PhoneMarks.line(size, listOf(x to y))!!.lines.single().single()
                assertTrue("$w x $h at $x,$y", point.x in 0..w && point.y in 0..h)
            }
        }
    }

    private val size = PhoneMarks.Size(1000, 500)

    @Test fun aDragMakesABoxInsideThePicture() {
        val place = PhoneMarks.box(size, 900.4, 100.0, 1200.0, -20.0)
        assertEquals(PhoneMarks.Box(900, 0, 100, 100), place.box)
    }

    @Test fun aPressWithNoDragIsASpot() {
        assertTrue(PhoneMarks.box(size, 40.0, 60.0, 40.0, 60.0).box!!.spot)
    }

    @Test fun theArrowKeysStartFromTheMiddleQuarter() {
        val place = PhoneMarks.middleBox(size)
        assertEquals(PhoneMarks.Box(375, 188, 250, 125), place.box)
        assertEquals(10, PhoneMarks.keyStep(size))
        assertEquals(PhoneMarks.Box(385, 178, 250, 125), PhoneMarks.moved(place, 10, -10).box)
    }

    @Test fun aBoxStaysWholeInsideItsPictureWhenMovedAndSized() {
        val place = PhoneMarks.middleBox(size)
        assertEquals(750, PhoneMarks.moved(place, 5000, 0).box!!.x)
        assertEquals(625, PhoneMarks.sized(place, 5000, 5000).box!!.width)
        assertEquals(1, PhoneMarks.sized(place, -5000, -5000).box!!.width)
    }

    @Test fun aLongLineIsThinnedKeepingItsEnds() {
        val points = (0 until 1000).map { it.toDouble() to (it % 50).toDouble() }
        val line = PhoneMarks.line(size, points)!!.lines.single()
        assertEquals(PhoneMarks.LINE_POINTS_MAX, line.size)
        assertEquals(PhoneMarks.Point(0, 0), line.first())
        assertEquals(PhoneMarks.Point(999, 49), line.last())
        assertNull(PhoneMarks.line(size, emptyList()))
    }

    @Test fun marksAreNumberedInTheOrderQueuedAndAMomentAloneStillTakesANumber() {
        fun note(place: Map<String, Any>?): JsonElement = json(if (place == null) mapOf("key" to "<p>x</p>") else mapOf("key" to "<p>x</p>", "place" to place))
        val numbers = PhoneMarks.numbers(listOf(note(null), note(mapOf("width" to 10, "height" to 10, "at" to 4000)), note(null), note(mapOf("width" to 10, "height" to 10)) ))
        assertEquals(listOf(null, 1, null, 2), numbers)
    }

    @Test fun aMomentIsWrittenAsTheMacWritesIt() {
        assertEquals("0:42", PhoneMarks.clock(42_900))
        assertEquals("1:02:07", PhoneMarks.clock(3_727_000))
    }

    @Test fun twoMarksOnOnePictureAreTwoNotesAndOneMarkNotedAgainIsOne() {
        val a = json(mapOf("key" to "k", "start" to 1, "place" to mapOf("width" to 10, "height" to 10, "box" to mapOf("x" to 1, "y" to 1, "width" to 2, "height" to 2))))
        val b = json(mapOf("key" to "k", "start" to 1, "place" to mapOf("width" to 10, "height" to 10, "box" to mapOf("x" to 5, "y" to 5, "width" to 2, "height" to 2))))
        assertEquals(listOf(a, b), PhoneCardNotes.queuing(b, PhoneCardNotes.queuing(a, emptyList())))
        assertEquals(listOf(a), PhoneCardNotes.queuing(a, listOf(a)))
    }

    private fun json(value: Map<String, Any>): JsonElement = PhoneJson.parse(toText(value))
    private fun toText(value: Any?): String = when (value) {
        null -> "null"
        is String -> "\"" + value + "\""
        is Map<*, *> -> value.entries.joinToString(",", "{", "}") { "\"${it.key}\":${toText(it.value)}" }
        else -> value.toString()
    }
}
