package io.github.zagorsky17.englishgo

import android.content.Context
import androidx.core.database.sqlite.transaction
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

internal class Progress(context: Context, name: String = "englishgo.db") :
    SQLiteOpenHelper(context, name, null, 2) {
    private val sections = setOf("cards", "answers", "mistakes", "lessons", "dialogues", "stats",
        "meta", "games", "chats", "words", "grammar", "gtItems", "gtDays", "ivItems", "ivDays",
        "settings", "session")

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE records (seq INTEGER PRIMARY KEY, section TEXT NOT NULL, ident TEXT, body TEXT NOT NULL, UNIQUE(section,ident))")
        db.execSQL("CREATE TABLE undo AS SELECT * FROM records WHERE 0")
        createIndex(db)
    }

    private fun createIndex(db: SQLiteDatabase) {
        db.execSQL("CREATE INDEX sequence ON records(section,seq)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        check(oldVersion == 1 && newVersion == 2)
        // SQLiteOpenHelper откатит и снимок, и миграцию при любой ошибке.
        db.execSQL("CREATE TABLE before_upgrade AS SELECT * FROM records")
        createIndex(db)
    }

    private fun section(name: String) = name.also { require(it in sections) }

    fun read(name: String, recent: Boolean = false): String {
        val db = readableDatabase
        if (name == "hasUndo") return db.rawQuery("SELECT EXISTS(SELECT 1 FROM undo)", null).use {
            it.moveToFirst()
            (it.getInt(0) == 1).toString()
        }
        val tail = if (recent) "DESC LIMIT 60" else "ASC"
        return db.rawQuery("SELECT body FROM records WHERE section=? ORDER BY seq $tail",
            arrayOf(section(name))).use { cursor ->
            buildString {
                append('[')
                while (cursor.moveToNext()) {
                    if (cursor.position != 0) append(',')
                    append(cursor.getString(0))
                }
                append(']')
            }
        }
    }

    // К моменту выбора файла транзакция уже завершена. Поставщик документов не держит базу.
    fun snapshot(): String = readableDatabase.transaction(exclusive = false) {
        val settings = JSONArray(read("settings")).optJSONObject(0) ?: JSONObject()
        settings.put("onlineVoices", false)
        val result = StringBuilder()
        result.append("""{"app":"EnglishGo","schemaVersion":4,"exportedAt":"${Instant.now()}","settings":""")
        result.append(settings).append(""","stores":{""")
        for (name in sections - setOf("settings", "session")) {
            if (result.last() != '{') result.append(',')
            result.append(JSONObject.quote(name)).append(':').append(read(name))
            require(result.length <= BACKUP_LIMIT)
        }
        result.append("}}").toString().also {
            require(it.toByteArray().size <= BACKUP_LIMIT)
            checkBackup(it)
        }
    }

    fun commit(cmd: JSONObject) {
        val db = writableDatabase
        db.transaction {
            when (cmd.getString("op")) {
                "undo" -> {
                    check(read("hasUndo") == "true")
                    db.execSQL("DELETE FROM records")
                    db.execSQL("INSERT INTO records SELECT * FROM undo")
                    db.execSQL("DELETE FROM undo")
                }
                "replace", "batch" -> {
                    if (cmd.getString("op") == "replace") {
                        db.execSQL("DELETE FROM undo")
                        db.execSQL("INSERT INTO undo SELECT * FROM records")
                    }
                    val ops = cmd.getJSONArray("changes")
                    for (i in 0 until ops.length()) apply(db, ops.getJSONArray(i))
                }
                else -> error("Операция недоступна")
            }
        }
    }

    private fun apply(db: SQLiteDatabase, entry: JSONArray) {
        val name = section(entry.getString(1))
        when (entry.getString(0)) {
            "put" -> {
                val row = entry.getJSONObject(2)
                val key = when (name) {
                    "answers" -> null
                    "settings", "session" -> "current"
                    "meta" -> row.getString("key")
                    "mistakes" -> row.getString("itemId")
                    "stats", "gtDays", "ivDays" -> row.getString("date")
                    else -> row.getString("id")
                }
                val body = row.toString()
                require(body.toByteArray().size <= 1024 * 1024)
                db.execSQL("INSERT OR REPLACE INTO records(section,ident,body) VALUES(?,?,?)",
                    arrayOf(name, key, body))
            }
            "clear" -> db.delete("records", "section=?", arrayOf(name))
            "remove" -> db.delete("records", "section=? AND ident=?", arrayOf(name, entry.getString(2)))
            "prune" -> {
                require(name == "answers")
                val limit = entry.getInt(2)
                require(limit in 1000..5000)
                db.execSQL("DELETE FROM records WHERE seq IN (SELECT seq FROM records WHERE section='answers' ORDER BY seq DESC LIMIT -1 OFFSET ?)", arrayOf(limit))
            }
            else -> error("Неизвестная операция")
        }
    }
}
