package io.github.zagorsky17.englishgo

import android.os.Bundle
import android.speech.SpeechRecognizer
import android.speech.tts.Voice
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.Locale

@RunWith(AndroidJUnit4::class)
class SpeechTest {
    @Test fun emptySpeechUpdateKeepsLastDraftForConfirmation() {
        fun result(vararg texts: String) = Bundle().apply {
            putStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION, arrayListOf(*texts))
        }
        val draft = speechAlternatives(result(" Can I get a latte ", "can I get a latte", "Can I get a tea"), emptyList())
        assertEquals(listOf("Can I get a latte", "Can I get a tea"), draft)
        assertEquals(draft, speechAlternatives(result(" "), draft))
        assertEquals(draft, speechAlternatives(null, draft))
        assertEquals(listOf("A medium latte"), speechAlternatives(result("A medium latte"), draft))
        assertTrue(speechAlternatives(null, emptyList()).isEmpty())
    }

    private fun voice(name: String, network: Boolean = false) =
        Voice(name, Locale.US, Voice.QUALITY_NORMAL, Voice.LATENCY_NORMAL, network, emptySet())

    @Test fun consentAppliesOnlyToTheSelectedProvider() {
        assertFalse(consentMatches(null, "tts.a", "tts.a"))
        assertFalse(consentMatches("", "", ""))
        assertFalse(consentMatches("tts.a", "tts.b", "tts.b"))
        assertFalse(consentMatches("tts.a", "tts.a", "tts.b"))
        assertTrue(consentMatches("tts.a", "tts.a", "tts.a"))
    }

    @Test fun neverUsesNetworkWithoutConsent() {
        val remote = voice("online", true)
        val local = voice("local")
        assertNull(selectVoices(listOf(remote), false, "online", ""))
        assertEquals(local to null, selectVoices(listOf(remote,local), false, "online", "online"))
    }

    @Test fun prefersLocalAutomaticallyAndReservesOnlyOfflineVoices() {
        val remote = voice("online", true)
        val first = voice("first")
        val second = voice("second")
        val voices = listOf(remote, first, second)
        assertEquals(first to second, selectVoices(voices, true, "", "online"))
        assertEquals(remote to second, selectVoices(voices, true, "online", "second"))
        assertEquals(remote to first, selectVoices(voices, true, "online", "uninstalled"))
    }
}
