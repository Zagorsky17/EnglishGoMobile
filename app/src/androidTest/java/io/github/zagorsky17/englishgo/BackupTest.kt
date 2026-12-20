package io.github.zagorsky17.englishgo

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class BackupTest {
    @Test fun snapshotIsPortableAndHasNoSessionOrConsent() {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val file = "test-${java.util.UUID.randomUUID()}.db"
        try {
            Progress(ctx, file).use { db ->
                db.commit(JSONObject("""{"op":"batch","changes":[
                    ["put","settings",{"name":"Ира","onlineVoices":true}],
                    ["put","session",{"route":"#/today"}],
                    ["put","answers",{"ts":123}],
                    ["put","gtDays",{"date":"2026-12-19","correct":3}]
                ]}"""))
                val copy = db.snapshot()
                val json = JSONObject(readBackup(("\uFEFF" + copy).byteInputStream()))
                assertEquals(4, json.getInt("schemaVersion"))
                assertEquals("Ира", json.getJSONObject("settings").getString("name"))
                assertFalse(json.getJSONObject("settings").getBoolean("onlineVoices"))
                val stores = json.getJSONObject("stores")
                assertEquals(15, stores.length())
                assertEquals(123, stores.getJSONArray("answers").getJSONObject(0).getInt("ts"))
                assertEquals(3, stores.getJSONArray("gtDays").getJSONObject(0).getInt("correct"))
                assertFalse(stores.has("session"))
                assertFalse(stores.has("undo"))
            }
        } finally { ctx.deleteDatabase(file) }
    }

    @Test fun refusesAmbiguousOrDamagedCopies() {
        val invalid = listOf("", "null", "[]", "{}{}", """{"k":1,"k":2}""",
            """{"k":{"date":1,"date":2}}""", """{"k":""" + "[".repeat(11) + "]".repeat(11) + "}",
            """{"k":"""" + "а".repeat(16001) + "\"}")
        for (text in invalid) assertTrue(runCatching { readBackup(text.byteInputStream()) }.isFailure)
        assertTrue(runCatching { readBackup(byteArrayOf(123, -1, 125).inputStream()) }.isFailure)
    }
}
