package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Condition
import androidx.test.uiautomator.UiDevice
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-marks` part (scripts/android-test-plan.ts), Android's own: the captain, "I want to be able to make notes
 * at certain points of the video to have the AI understand what I have not understood and explain it better". A finger
 * marks a box on a card's picture and a note at a moment of its recording, each queued with a comment and sent with the
 * marked picture.
 *
 * Data: the disposable test home's cards fixture, whose chart card holds a picture and a five-second recording.
 * Completion: the send empties the queue, which only a reply the computer accepted does, and the sent line names the
 * picture's mark and the recording's moment.
 */
@RunWith(AndroidJUnit4::class)
class CardsMarksJourney : RevealingJourney() {
    @Test fun cardMarks() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val chart = home("cards-fixture").getString("conversation")
        showCard(chart)

        markThePicture()
        noteTheMoment()

        reveal("the send", By.res("card-send")).let { tap(By.res("card-send").enabled(true)) }
        requireVisible(By.res("card-back"), "the card's back, which the send turned to")
        if (!waitForGone(By.res("queued-notes-count"), 15_000L)) fail("The sent notes still show as not sent\n${dump()}")
        // The computer took the reply (the queue emptied), and the back's sent line names each note by its mark. The thread
        // rests at its foot, which on a small screen shows neither name: they stand above the marked picture and the answer.
        reveal("the sent line's picture note", By.textContains("Pointed at mark 1"), timeout = 15_000L)
        reveal("the sent line's moment note", By.textContains("Pointed at moment 2"), timeout = 15_000L)
        picture("5-notes-in-the-thread")
    }

    private fun waitForCondition(timeout: Long, held: () -> Boolean): Boolean = device.wait(Condition<UiDevice, Boolean> { if (held()) true else null }, timeout) == true

    private fun markThePicture() {
        reveal("the body's picture", By.text("Blue harbour survey"), By.desc("Blue harbour survey")).tapWhenStill()
        requireVisible(By.text("Card picture"), "the picture viewer")
        tap(By.res("picture-point"))
        val surface = requireVisible(By.res("mark-surface"), "the marking view").visibleBounds
        picture("1-marking-the-picture")
        device.swipe(surface.left + surface.width() / 4, surface.top + surface.height() / 3, surface.left + surface.width() / 2, surface.top + surface.height() / 2, 12)
        val editor = requireVisible(By.res("note-comment"), "the note's editor under the marked box")
        editor.text = "Look here."
        if (!waitForCondition(WAIT_MS) { device.findObject(By.res("note-comment"))?.text == "Look here." }) fail("The comment never held its words\n${dump()}")
        picture("2-box-and-note")
        tap(By.res("note-queue"))
        requireVisible(By.res("queued-note"), "the queued note")
    }

    private fun noteTheMoment() {
        reveal("the player's Play", By.text("Play")).tapWhenStill()
        requireVisible(By.text("Pause"), "the recording plays in the card", 20_000L)
        reveal("the player's Note", By.text("Note this moment")).tapWhenStill()
        requireVisible(By.res("mark-surface"), "the recording's frame, to mark", 20_000L)
        picture("3-marking-the-frame")
        val editor = requireVisible(By.res("note-comment"), "the note's editor for the moment")
        editor.text = "Why does it stop here?"
        if (!waitForCondition(WAIT_MS) { device.findObject(By.res("note-comment"))?.text == "Why does it stop here?" }) fail("The comment never held its words\n${dump()}")
        tap(By.res("note-queue"))
        requireVisible(By.res("queued-notes-count"), "both notes queued")
        picture("4-two-notes-queued")
    }
}
