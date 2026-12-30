package com.getinfinitary.app.journeys

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * The `cards-video` part (scripts/android-test-plan.ts), Android's own: the captain, "I want the video and the
 * interaction to be in the card itself... I want to be able to play the video". A card's recording plays in the card by
 * the shared bridge player, which the phone feeds by byte range from the computer, and its Full screen opens the
 * recording's sheet.
 *
 * Data: the disposable test home's cards fixture, whose chart card holds a five-second recording. Completion: the player
 * drawn in the card plays it to its end (Replay shows) and Full screen opens the recording sheet, which Done closes.
 */
@RunWith(AndroidJUnit4::class)
class CardsVideoJourney : RevealingJourney() {
    @Test fun cardVideo() {
        launchFresh()
        join()
        cardTitle("Your phone is reading your Mac")
        val chart = home("cards-fixture").getString("conversation")
        showCard(chart)

        reveal("the player the card draws for its recording", By.text("Demo player"))
        picture("1-player-in-the-card")
        reveal("the player's Play", By.text("Play")).tapWhenStill()
        requireVisible(By.text("Pause"), "The player plays in the card, which asks for the recording by byte range", PLAYER_MS)
        picture("2-playing-in-the-card")
        requireVisible(By.text("Replay"), "The recording played to its end in the card", PLAYER_MS)

        reveal("the player's Full screen", By.text("Full screen")).tapWhenStill()
        requireVisible(By.text("Card recording"), "Full screen opened the recording's sheet")
        picture("3-recording-sheet")
        tap(By.text("Done"))
        assertTrue("Done closes the recording sheet\n${dump()}", waitForGone(By.text("Card recording")))
    }

    private companion object {
        const val PLAYER_MS = 20_000L
    }
}
