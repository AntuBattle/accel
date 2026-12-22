package com.getinfinitary.app

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import androidx.compose.foundation.Canvas as ComposeCanvas
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.input.pointer.changedToUp
import com.getinfinitary.kit.PhoneCardNotes
import com.getinfinitary.kit.PhoneMarks
import com.getinfinitary.kit.PhoneMessages
import com.getinfinitary.kit.get
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.ByteArrayOutputStream
import java.util.Base64
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/** A place with its number in the reply, as it is drawn on its picture; `lit` is the one being written. */
internal data class DrawnMark(val place: PhoneMarks.Place, val number: Int, val lit: Boolean = false)

internal enum class MarkTool { Box, Line }

/**
 * The Mac's one drawing of marks (`marksSvg`, src/shared/cardNoteMarks.ts) on an Android canvas whose units are the
 * picture's own pixels: each place in its ink over a ground halo, then its number in a filled badge, so a mark reads on
 * any picture and the picture the author is sent carries the same marks the person drew.
 */
internal object CardMarkDrawing {
    private const val INK = 0xFFE5484D.toInt()
    private const val GROUND = 0xFFFFFFFF.toInt()

    fun draw(canvas: Canvas, size: PhoneMarks.Size, marks: List<DrawnMark>) {
        val unit = PhoneMarks.unit(size).toFloat()
        val drawn = marks.filter { it.place.marked }
        fun stroke(width: Float, color: Int, fill: Boolean = false) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = if (fill) Paint.Style.FILL else Paint.Style.STROKE
            strokeWidth = width; this.color = color; strokeCap = Paint.Cap.ROUND; strokeJoin = Paint.Join.ROUND
        }
        for (mark in drawn) {
            mark.place.box?.let { box ->
                if (box.spot) {
                    canvas.drawCircle(box.x.toFloat(), box.y.toFloat(), 6 * unit, stroke(4 * unit, GROUND))
                    canvas.drawCircle(box.x.toFloat(), box.y.toFloat(), 6 * unit, stroke(2 * unit, INK))
                    canvas.drawCircle(box.x.toFloat(), box.y.toFloat(), 1.5f * unit, stroke(1f, INK, fill = true))
                } else {
                    val rect = RectF(box.x.toFloat(), box.y.toFloat(), (box.x + box.width).toFloat(), (box.y + box.height).toFloat())
                    if (mark.lit) canvas.drawRoundRect(rect, unit, unit, stroke(1f, (INK and 0x00FFFFFF) or 0x24000000, fill = true))
                    canvas.drawRoundRect(rect, unit, unit, stroke(4 * unit, GROUND))
                    canvas.drawRoundRect(rect, unit, unit, stroke(2 * unit, INK))
                }
            }
            for (line in mark.place.lines) {
                if (line.size == 1) {
                    val at = line.first()
                    canvas.drawCircle(at.x.toFloat(), at.y.toFloat(), 3 * unit, stroke(1f, GROUND, fill = true))
                    canvas.drawCircle(at.x.toFloat(), at.y.toFloat(), 2 * unit, stroke(1f, INK, fill = true))
                    continue
                }
                val path = Path().apply { moveTo(line[0].x.toFloat(), line[0].y.toFloat()); line.drop(1).forEach { lineTo(it.x.toFloat(), it.y.toFloat()) } }
                canvas.drawPath(path, stroke(4 * unit, GROUND))
                canvas.drawPath(path, stroke(2 * unit, INK))
            }
        }
        // Numbers last, so no later mark's ink crosses an earlier one's number.
        val radius = 8 * unit
        for (mark in drawn) {
            val start = mark.place.box?.let { it.x to it.y } ?: mark.place.lines.firstOrNull()?.firstOrNull()?.let { it.x to it.y } ?: (0 to 0)
            val spot = mark.place.box?.spot == true
            val away = (radius + if (spot) 6 * unit else 0f) / 1.4142135f
            val x = (start.first - away).coerceIn(radius, max(radius, size.width - radius))
            val y = (start.second - away).coerceIn(radius, max(radius, size.height - radius))
            canvas.drawCircle(x, y, radius, stroke(1f, INK, fill = true))
            canvas.drawCircle(x, y, radius, stroke(1.5f * unit, GROUND))
            val text = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = GROUND; textSize = 10 * unit; textAlign = Paint.Align.CENTER; isFakeBoldText = true }
            canvas.drawText(mark.number.toString(), x, y - (text.ascent() + text.descent()) / 2, text)
        }
    }
}

/**
 * The pictures a reply's marks were drawn on, kept in memory while the notes wait to be sent, and the marked picture the
 * reply carries for each: the source at its own size with every mark of the reply numbered in (docs/card-threads.md,
 * "Pointing at a place"). A note whose picture is no longer held goes without one, with its place in words alone.
 */
internal object MarkedSources {
    private const val KEPT = 12
    private val held = object : LinkedHashMap<String, Bitmap>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Bitmap>) = size > KEPT
    }

    /** What a note's place marks: the part of the body, which picture of it, and the moment of a recording. */
    fun sourceKey(note: JsonElement): String =
        "${note["key"].text.orEmpty()}|${note["start"]}|${note["place"]["picture"]}|${note["place"]["at"]}"

    @Synchronized fun keep(cardId: String, note: JsonElement, bitmap: Bitmap) { held["$cardId|${sourceKey(note)}"] = bitmap }

    /** One JPEG per picture that has marks among `notes`, in the order its first mark was queued. */
    @Synchronized fun render(cardId: String, notes: List<JsonElement>): List<JsonObject> {
        val numbers = PhoneMarks.numbers(notes)
        val groups = LinkedHashMap<String, MutableList<DrawnMark>>()
        notes.forEachIndexed { at, note ->
            val place = PhoneMarks.of(note) ?: return@forEachIndexed
            val number = numbers[at] ?: return@forEachIndexed
            if (!place.marked) return@forEachIndexed
            groups.getOrPut(sourceKey(note)) { mutableListOf() } += DrawnMark(place, number)
        }
        return groups.mapNotNull { (key, marks) ->
            val source = held["$cardId|$key"] ?: return@mapNotNull null
            val out = source.copy(Bitmap.Config.ARGB_8888, true) ?: return@mapNotNull null
            CardMarkDrawing.draw(Canvas(out), PhoneMarks.Size(out.width, out.height), marks)
            val bytes = ByteArrayOutputStream().also { out.compress(Bitmap.CompressFormat.JPEG, 88, it) }.toByteArray()
            out.recycle()
            JsonObject(mapOf(
                "mimeType" to JsonPrimitive("image/jpeg"),
                "data" to JsonPrimitive(Base64.getEncoder().encodeToString(bytes)),
                "name" to JsonPrimitive("Marked.jpg"),
            ))
        }
    }
}

/**
 * A picture fitted in its room with the marks on it, where a finger drags a box, presses a spot or draws a line, and a
 * hardware keyboard's arrows start a box in the middle, move it and size it with Shift; the note's editor opens under it. `pending`
 * is the mark being made, which the flow's editor holds.
 */
@Composable
internal fun MarkSurface(
    bitmap: Bitmap,
    marks: List<DrawnMark>,
    pending: PhoneMarks.Place?,
    pendingNumber: Int,
    tool: MarkTool,
    onPending: (PhoneMarks.Place?) -> Unit,
    modifier: Modifier = Modifier,
) {
    val size = PhoneMarks.Size(bitmap.width, bitmap.height)
    var room by remember { mutableStateOf(IntSize.Zero) }
    var drawing by remember { mutableStateOf<PhoneMarks.Place?>(null) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(bitmap) { focus.requestFocus() }
    val slop = LocalViewConfiguration.current.touchSlop
    fun fit(): Triple<Float, Float, Float> {
        val scale = min(room.width / size.width.toFloat(), room.height / size.height.toFloat())
        return Triple(scale, (room.width - size.width * scale) / 2f, (room.height - size.height * scale) / 2f)
    }
    Column(
        modifier.onSizeChanged { room = it }.focusRequester(focus).focusable().testTag("mark-surface")
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                val step = PhoneMarks.keyStep(size)
                val (dx, dy) = when (event.key) {
                    Key.DirectionLeft -> -step to 0
                    Key.DirectionRight -> step to 0
                    Key.DirectionUp -> 0 to -step
                    Key.DirectionDown -> 0 to step
                    else -> return@onPreviewKeyEvent false
                }
                // The first arrow shows a box in the picture's middle; then arrows move it and Shift sizes it.
                val held = pending?.takeIf { place -> place.box?.spot == false }
                onPending(when {
                    held == null -> PhoneMarks.middleBox(size)
                    event.isShiftPressed -> PhoneMarks.sized(held, dx, dy)
                    else -> PhoneMarks.moved(held, dx, dy)
                })
                true
            }
            .pointerInput(tool, size, room) {
                awaitEachGesture {
                    val (scale, left, top) = fit()
                    if (scale <= 0f) return@awaitEachGesture
                    fun natural(at: Offset) = (at.x - left) / scale.toDouble() to (at.y - top) / scale.toDouble()
                    val down = awaitFirstDown()
                    val start = natural(down.position)
                    val points = mutableListOf(start)
                    var moved = false
                    while (true) {
                        val event = awaitPointerEvent()
                        val change = event.changes.firstOrNull() ?: break
                        points += natural(change.position)
                        if ((change.position - down.position).getDistance() > slop) moved = true
                        if (moved) drawing = if (tool == MarkTool.Line) PhoneMarks.line(size, points) else PhoneMarks.box(size, start.first, start.second, points.last().first, points.last().second)
                        change.consume()
                        if (change.changedToUp() || event.type == PointerEventType.Release) break
                    }
                    val made = if (!moved) PhoneMarks.box(size, start.first, start.second, start.first, start.second) else drawing
                    drawing = null
                    if (made != null) onPending(made)
                }
            },
    ) {
        ComposeCanvas(Modifier.fillMaxSize()) {
            val (scale, left, top) = fit()
            drawIntoCanvas { composeCanvas ->
                val canvas = composeCanvas.nativeCanvas
                canvas.save()
                canvas.translate(left, top)
                canvas.scale(scale, scale)
                canvas.drawBitmap(bitmap, 0f, 0f, null)
                val shown = marks + ((drawing ?: pending)?.let { listOf(DrawnMark(it, pendingNumber, lit = true)) } ?: emptyList())
                CardMarkDrawing.draw(canvas, size, shown)
                canvas.restore()
            }
        }
    }
}

/**
 * Marking one picture, or one frame of a recording, and writing the note: the tools, the picture, and the note editor
 * under it once there is something to note. `atMs` makes a note of a moment of a recording, which a mark may sit on or
 * not; a picture needs a mark. Queue hands back the note with its place and comment, and the picture the mark is on.
 */
@Composable
internal fun CardMarkFlow(
    bitmap: Bitmap,
    base: JsonElement,
    picture: Int?,
    atMs: Long?,
    queued: List<JsonElement>,
    onQueue: (JsonElement, Bitmap) -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalPalette.current
    val size = PhoneMarks.Size(bitmap.width, bitmap.height)
    var tool by remember { mutableStateOf(MarkTool.Box) }
    var place by remember { mutableStateOf<PhoneMarks.Place?>(null) }
    var comment by remember { mutableStateOf("") }
    val numbers = PhoneMarks.numbers(queued)
    val note = remember(place, base) {
        val placed = place ?: if (atMs != null) PhoneMarks.Place(size) else null
        placed?.let { JsonObject((base as JsonObject) + ("place" to PhoneMarks.json(it, picture, atMs))) }
    }
    val own = note?.let { MarkedSources.sourceKey(it) }
    val existing = queued.mapIndexedNotNull { at, other ->
        val shown = PhoneMarks.of(other)
        val number = numbers[at]
        if (own != null && shown != null && number != null && MarkedSources.sourceKey(other) == own && other["place"] != note["place"]) DrawnMark(shown, number) else null
    }
    val pendingNumber = (numbers.count { it != null } + 1)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = PhoneTheme.space3), horizontalArrangement = Arrangement.spacedBy(PhoneTheme.space2)) {
            PhoneButton(PhoneMessages.`cardNoteToolBox`(), primary = tool == MarkTool.Box, tag = "mark-tool-box") { tool = MarkTool.Box }
            PhoneButton(PhoneMessages.`cardNoteToolLine`(), primary = tool == MarkTool.Line, tag = "mark-tool-line") { tool = MarkTool.Line }
        }
        Text(
            if (atMs != null) PhoneMessages.`cardNoteMomentHint`(`time` = PhoneMarks.clock(atMs)) else PhoneMessages.`cardNoteMarkHintBox`(),
            style = PhoneFonts.caption, color = palette.secondary, modifier = Modifier.padding(horizontal = PhoneTheme.space3).testTag("mark-hint"),
        )
        MarkSurface(
            bitmap, existing, place, pendingNumber, tool, onPending = { place = it },
            modifier = Modifier.weight(1f).fillMaxWidth(),
        )
        if (note != null) {
            NoteEditor(
                CardNotePick(note, CardBody.NoteBox(0f, 0f, 0f, 0f), comment), compact = false, enabled = true,
                onComment = { comment = it }, onCancel = onCancel,
                onQueue = { _ -> onQueue(PhoneCardNotes.written(note, comment), bitmap) },
                modifier = Modifier.padding(horizontal = PhoneTheme.space3),
            )
        }
    }
}

/** What a note points at, as a reader reads it: a mark on a picture and a moment of a recording are numbered. */
internal object CardNoteWords {
    fun label(note: JsonElement, mark: Int?): String {
        val kind = note["kind"].text.orEmpty()
        val excerpt = note["excerpt"].text.orEmpty()
        if (mark == null) return PhoneCardWords.noteLabel(kind, excerpt)
        val at = PhoneMarks.momentOf(note) ?: return PhoneMessages.`cardNoteMarkLabel`(`excerpt` = excerpt, `kind` = kind, `mark` = mark.toString())
        return PhoneMessages.`cardNoteMomentLabel`(`excerpt` = excerpt, `kind` = kind, `mark` = mark.toString(), `time` = PhoneMarks.clock(at))
    }
}
