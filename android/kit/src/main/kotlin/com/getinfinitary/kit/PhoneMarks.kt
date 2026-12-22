package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * How a note's place is made on a phone, the Mac's `cardNoteMarks.ts`: the geometry a finger or the arrow keys give, in
 * the picture's own pixels (docs/card-threads.md, "Pointing at a place"). A place is a box, where a box of no size is a
 * spot, or lines drawn freehand; `at` is the moment in a recording that a frame was taken at.
 */
object PhoneMarks {
    /** The most points one line keeps, and the most lines one place holds: a note rides one connection frame. */
    const val LINE_POINTS_MAX = 256
    const val PLACE_LINES_MAX = 8
    /** The latest moment a note can name in a recording: a day. */
    const val MOMENT_MS_MAX = 86_400_000L

    data class Size(val width: Int, val height: Int)
    data class Point(val x: Int, val y: Int)
    data class Box(val x: Int, val y: Int, val width: Int, val height: Int) {
        val spot: Boolean get() = width == 0 && height == 0
    }
    data class Place(val size: Size, val box: Box? = null, val lines: List<List<Point>> = emptyList()) {
        /** A place with something to draw: a moment kept alone has nothing on its frame. */
        val marked: Boolean get() = box != null || lines.isNotEmpty()
    }

    private fun clamp(value: Double, low: Double, high: Double) = min(max(value, low), high)
    private fun clamp(value: Int, low: Int, high: Int) = min(max(value, low), high)

    /** One unit of a mark's drawing in picture pixels, so a mark reads the same on a small picture and a large one. */
    fun unit(size: Size): Double = max(1.0, max(size.width, size.height) / 500.0)

    /** The box between two points of a drag, inside the picture; a press with no drag is a spot. */
    fun box(size: Size, fromX: Double, fromY: Double, toX: Double, toY: Double): Place {
        val left = clamp(min(fromX, toX), 0.0, size.width.toDouble()).roundToInt()
        val top = clamp(min(fromY, toY), 0.0, size.height.toDouble()).roundToInt()
        val right = clamp(max(fromX, toX), 0.0, size.width.toDouble()).roundToInt()
        val bottom = clamp(max(fromY, toY), 0.0, size.height.toDouble()).roundToInt()
        return Place(size, box = Box(left, top, right - left, bottom - top))
    }

    /** One drawn line inside the picture: each point rounded, repeats dropped, a long line thinned evenly keeping its ends. */
    fun line(size: Size, points: List<Pair<Double, Double>>): Place? {
        val drawn = ArrayList<Point>()
        for ((x, y) in points) {
            val next = Point(clamp(x, 0.0, size.width.toDouble()).roundToInt(), clamp(y, 0.0, size.height.toDouble()).roundToInt())
            if (drawn.lastOrNull() == next) continue
            drawn += next
        }
        if (drawn.isEmpty()) return null
        val kept = if (drawn.size <= LINE_POINTS_MAX) drawn else List(LINE_POINTS_MAX) { at ->
            drawn[((at.toLong() * (drawn.size - 1)).toDouble() / (LINE_POINTS_MAX - 1)).roundToInt()]
        }
        return Place(size, lines = listOf(kept))
    }

    /** The box the arrow keys start from: the picture's middle, a quarter of each side. */
    fun middleBox(size: Size): Place {
        val width = max(1, (size.width / 4.0).roundToInt())
        val height = max(1, (size.height / 4.0).roundToInt())
        return Place(size, box = Box(((size.width - width) / 2.0).roundToInt(), ((size.height - height) / 2.0).roundToInt(), width, height))
    }

    /** How far one arrow press moves or sizes a box: a hundredth of the picture's longer side. */
    fun keyStep(size: Size): Int = max(1, (max(size.width, size.height) / 100.0).roundToInt())

    /** A box moved by the arrows, kept whole inside its picture. */
    fun moved(place: Place, dx: Int, dy: Int): Place {
        val box = place.box ?: return place
        return place.copy(box = box.copy(
            x = clamp(box.x + dx, 0, max(0, place.size.width - box.width)),
            y = clamp(box.y + dy, 0, max(0, place.size.height - box.height)),
        ))
    }

    /** A box sized by Shift and the arrows from its top left corner, never under a pixel or past its picture. */
    fun sized(place: Place, dw: Int, dh: Int): Place {
        val box = place.box ?: return place
        return place.copy(box = box.copy(
            width = clamp(box.width + dw, 1, max(1, place.size.width - box.x)),
            height = clamp(box.height + dh, 1, max(1, place.size.height - box.y)),
        ))
    }

    /** A moment in a recording as the player writes it: `0:42`, or `1:02:07` past an hour. */
    fun clock(ms: Long): String {
        val whole = max(0L, ms / 1000)
        val seconds = (whole % 60).toString().padStart(2, '0')
        val hours = whole / 3600
        val minutes = (whole / 60) % 60
        return if (hours > 0) "$hours:${minutes.toString().padStart(2, '0')}:$seconds" else "$minutes:$seconds"
    }

    /**
     * The note's `place` as the Mac reads it (`cardNoteSchema`): the picture's size, which picture of its part it is,
     * the moment of a recording, and the box or lines.
     */
    fun json(place: Place, picture: Int? = null, atMs: Long? = null): JsonObject {
        val fields = mutableMapOf<String, JsonElement>(
            "width" to JsonPrimitive(place.size.width), "height" to JsonPrimitive(place.size.height),
        )
        if (picture != null) fields["picture"] = JsonPrimitive(picture)
        if (atMs != null) fields["at"] = JsonPrimitive(atMs.coerceIn(0, MOMENT_MS_MAX))
        place.box?.let { fields["box"] = JsonObject(mapOf("x" to JsonPrimitive(it.x), "y" to JsonPrimitive(it.y), "width" to JsonPrimitive(it.width), "height" to JsonPrimitive(it.height))) }
        if (place.lines.isNotEmpty()) {
            fields["lines"] = JsonArray(place.lines.take(PLACE_LINES_MAX).map { line ->
                JsonArray(line.map { JsonObject(mapOf("x" to JsonPrimitive(it.x), "y" to JsonPrimitive(it.y))) })
            })
        }
        return JsonObject(fields)
    }

    /** The place a note holds, or null for a note of a part or words alone. */
    fun of(note: JsonElement?): Place? {
        val place = note["place"]?.takeUnless { it is JsonNull } ?: return null
        val width = place["width"].numeric?.toInt() ?: return null
        val height = place["height"].numeric?.toInt() ?: return null
        val size = Size(width, height)
        val box = place["box"]?.takeUnless { it is JsonNull }?.let {
            Box(it["x"].numeric?.toInt() ?: return null, it["y"].numeric?.toInt() ?: return null, it["width"].numeric?.toInt() ?: return null, it["height"].numeric?.toInt() ?: return null)
        }
        val lines = place["lines"].list.map { line -> line.list.mapNotNull { p -> Point(p["x"].numeric?.toInt() ?: return@mapNotNull null, p["y"].numeric?.toInt() ?: return@mapNotNull null) } }
        return Place(size, box, lines)
    }

    /** The moment a note names in a recording, in ms, or null. */
    fun momentOf(note: JsonElement?): Long? = note["place"]["at"].numeric?.toLong()

    /**
     * The numbers a reply's notes carry on its marks, the Mac's `markNumbers`: a note with a place takes the next number
     * in order, and a note with none takes none.
     */
    fun numbers(notes: List<JsonElement>): List<Int?> {
        var next = 0
        return notes.map { if (it["place"]?.takeUnless { place -> place is JsonNull } != null) ++next else null }
    }
}
