package io.github.zagorsky17.englishgo

import android.util.JsonReader
import android.util.JsonToken
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.StringReader

internal const val BACKUP_LIMIT = 24 * 1024 * 1024

// Проверяем форму JSON до передачи в WebView. Состав и связи записей проверяет database.js.
internal fun readBackup(input: InputStream): String {
    val bytes = object : ByteArrayOutputStream(16384) {
        fun decode() = buf.decodeToString(0, count, throwOnInvalidSequence = true).removePrefix("\uFEFF")
    }
    val buffer = ByteArray(16384)
    while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        require(n > 0 && bytes.size() + n <= BACKUP_LIMIT)
        bytes.write(buffer, 0, n)
    }
    return bytes.decode().also(::checkBackup)
}

internal fun checkBackup(text: String) {
    JsonReader(StringReader(text)).use { reader ->
        var budget = 500000
        fun value(depth: Int) {
            require(depth <= 10 && --budget >= 0)
            when (reader.peek()) {
                JsonToken.BEGIN_OBJECT -> {
                    reader.beginObject()
                    val keys = HashSet<String>()
                    while (reader.hasNext()) {
                        val key = reader.nextName()
                        require(key.length <= 500 && keys.size < 2000 && keys.add(key))
                        value(depth + 1)
                    }
                    reader.endObject()
                }
                JsonToken.BEGIN_ARRAY -> {
                    reader.beginArray()
                    var size = 0
                    while (reader.hasNext()) {
                        require(++size <= 20000)
                        value(depth + 1)
                    }
                    reader.endArray()
                }
                JsonToken.STRING -> require(reader.nextString().length <= 16000)
                JsonToken.NUMBER -> require(reader.nextDouble().isFinite())
                JsonToken.BOOLEAN -> reader.nextBoolean()
                JsonToken.NULL -> reader.nextNull()
                else -> error("Некорректный JSON")
            }
        }
        require(reader.peek() == JsonToken.BEGIN_OBJECT)
        value(0)
        require(reader.peek() == JsonToken.END_DOCUMENT)
    }
}
