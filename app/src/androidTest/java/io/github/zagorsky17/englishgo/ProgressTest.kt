package io.github.zagorsky17.englishgo

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ProgressTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val file = "test-${java.util.UUID.randomUUID()}.db"
    private val initial = """[["put","answers",{"ts":1}],["put","settings",{"name":"Ира"}],["put","gtDays",{"date":"2026-12-19","correct":3}]]"""
    private fun command(changes: String, op: String = "batch") =
        JSONObject().put("op",op).put("changes", JSONArray(changes))

    @After fun cleanup() { context.deleteDatabase(file) }

    @Test fun importIsAtomicAndUndoSurvivesProcessRestart() {
        Progress(context,file).use { db ->
            db.commit(command(initial))
            val damaged = command("""[["clear","answers"],["put","cards",{}]]""", "replace")
            assertTrue(runCatching { db.commit(damaged) }.isFailure)
            assertEquals("""[{"ts":1}]""",db.read("answers"))
            assertEquals("false",db.read("hasUndo"))
            db.commit(command("""[["clear","answers"],["clear","settings"]]""","replace"))
        }
        Progress(context,file).use { db ->
            assertEquals("[]",db.read("answers"))
            assertEquals("true",db.read("hasUndo"))
            db.commit(command("[]","undo"))
            assertEquals("""[{"name":"Ира"}]""",db.read("settings"))
            assertEquals(1,JSONArray(db.read("gtDays")).length())
            db.commit(command("""[["put","answers",{"ts":2}]]"""))
            assertEquals(2,JSONArray(db.read("answers")).length())
            assertEquals("false",db.read("hasUndo"))
            assertTrue(runCatching { db.read("cards WHERE 1=1") }.isFailure)
        }
    }

    private fun oldSchema() {
        context.openOrCreateDatabase(file,Context.MODE_PRIVATE,null).use { db ->
            db.execSQL("CREATE TABLE records (seq INTEGER PRIMARY KEY,section TEXT NOT NULL,ident TEXT,body TEXT NOT NULL, UNIQUE(section,ident))")
            db.execSQL("CREATE TABLE undo AS SELECT * FROM records WHERE 0")
            db.execSQL("INSERT INTO records(section,body) VALUES ('answers','{\"ts\":123}')")
            db.version = 1
        }
    }

    @Test fun migrationKeepsRecordsAndCreatesSnapshot() {
        oldSchema()
        Progress(context,file).use { db ->
            assertEquals("""[{"ts":123}]""",db.read("answers"))
            assertEquals(2,db.readableDatabase.version)
            db.readableDatabase.rawQuery("SELECT body FROM before_upgrade",null).use {
                assertTrue(it.moveToFirst())
                assertEquals("""{"ts":123}""",it.getString(0))
            }
        }
    }

    @Test fun migrationFailureDoesNotResetOldDatabase() {
        oldSchema()
        context.openOrCreateDatabase(file,Context.MODE_PRIVATE,null).use {
            it.execSQL("CREATE INDEX sequence ON records(seq)")
        }
        Progress(context,file).use { db -> assertTrue(runCatching { db.read("answers") }.isFailure) }
        context.openOrCreateDatabase(file,Context.MODE_PRIVATE,null).use {
            assertEquals(1,it.version)
            it.rawQuery("SELECT body FROM records",null).use { c ->
                assertTrue(c.moveToFirst())
                assertEquals("""{"ts":123}""",c.getString(0))
            }
            it.rawQuery("SELECT 1 FROM sqlite_master WHERE name='before_upgrade'", null).use { c ->
                assertFalse(c.moveToFirst())
            }
        }
    }
}
