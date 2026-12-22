package com.getinfinitary.app.journeys

import android.graphics.Rect
import android.os.SystemClock
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiObject2
import java.util.regex.Pattern

/**
 * What the journeys that read a card's body share: finding a part of the body by scrolling the shown card down and then
 * up until it is on the screen (a card's web view is as tall as its page, so the page reports parts the card has
 * scrolled away), and the card's own column.
 */
abstract class RevealingJourney : Journey() {
    protected fun dp(value: Int): Int = (value * instrumentation.targetContext.resources.displayMetrics.density).toInt()

    /**
     * Finds what matches on the shown card, scrolling the card down and then up until it shows, and fails with the
     * screen's contents. Something arriving later, such as an answer, is looked for again until `timeout`.
     */
    protected fun reveal(why: String, vararg selectors: BySelector, timeout: Long = WAIT_MS): UiObject2 {
        val deadline = SystemClock.uptimeMillis() + timeout
        while (true) {
            revealOrNull(selectors.toList())?.let { return it }
            if (SystemClock.uptimeMillis() >= deadline) break
            SystemClock.sleep(POLL_MS)
        }
        throw AssertionError("Never showed on the card: $why\n${dump()}")
    }

    /** A vertical scroll never pages the row, so the card is scrolled only up and down. */
    protected fun revealOrNull(selectors: List<BySelector>): UiObject2? {
        onTheCard(selectors)?.let { return it }
        for (direction in listOf(Direction.DOWN, Direction.UP)) {
            for (step in 0 until MOST_SCROLLS) {
                if (!scrollCard(direction)) break
                onTheCard(selectors)?.let { return it }
            }
        }
        return null
    }

    /**
     * Scrolls the shown card half its height, true when the words on it moved. The drag runs slowly down the card's own
     * edge, outside its body: Chromium sets a range input to wherever a touch lands, and a quick drag would fling.
     */
    protected fun scrollCard(direction: Direction): Boolean {
        val column = shownColumn() ?: return false
        val bounds = column.visibleBounds
        val before = shownWords(column)
        val x = bounds.left + dp(6)
        val low = bounds.top + bounds.height() * 3 / 4
        val high = bounds.top + bounds.height() / 4
        if (direction == Direction.DOWN) device.swipe(x, low, x, high, SCROLL_STEPS) else device.swipe(x, high, x, low, SCROLL_STEPS)
        device.waitForIdle()
        // A swipe that moved nothing sends no accessibility event, so waitForIdle returns at the lift, while the row's pager
        // still settles the swipe's leftover fling (34 to 51 ms measured): a press in that window goes to the pager, which
        // drags it along its own axis and leaves the card where it was. The next swipe starts after that settle.
        SystemClock.sleep(SETTLE_MS)
        return shownWords(shownColumn() ?: return false) != before
    }

    protected fun shownWords(column: UiObject2): List<String> = runCatching {
        column.findObjects(By.text(ANY_WORDS)).map { "${it.text}@${it.visibleBounds.top}" }
    }.getOrDefault(emptyList())

    /**
     * The first match whose middle is inside the shown card. The body's web view is as tall as its page, so the page
     * reports every part of the body on screen even when the card has scrolled it away; a tap there would miss.
     */
    protected fun onTheCard(selectors: List<BySelector>): UiObject2? = runCatching {
        val room = shownColumn()?.visibleBounds ?: Rect(0, 0, device.displayWidth, device.displayHeight)
        selectors.asSequence().flatMap { device.findObjects(it).asSequence() }.firstOrNull { node ->
            val bounds = node.visibleBounds
            !bounds.isEmpty && room.contains(bounds.centerX(), bounds.centerY())
        }
    }.getOrNull()

    /**
     * The shown card's own column: the widest scroll view on the row. It is read by its class, since a column whose
     * content still fits, such as one whose body has not drawn, reads as not scrollable.
     */
    protected fun shownColumn(): UiObject2? = runCatching {
        device.findObject(By.res("card-row"))?.findObjects(By.clazz("android.widget.ScrollView"))
            ?.filter { it.resourceName != "card-row" }
            ?.maxByOrNull { it.visibleBounds.width() }
    }.getOrNull()

    protected fun toTop() {
        for (step in 0 until MOST_SCROLLS) if (!scrollCard(Direction.UP)) break
    }


    protected companion object {
        const val POLL_MS = 250L
        const val SCROLL_STEPS = 60
        const val SETTLE_MS = 200L
        const val MOST_SCROLLS = 16
        val ANY_WORDS: Pattern = Pattern.compile("(?s).+")
    }
}
