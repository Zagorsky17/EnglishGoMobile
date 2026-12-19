package io.github.zagorsky17.englishgo

import android.content.Context
import androidx.core.content.edit
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import org.json.JSONArray
import org.json.JSONObject

internal fun selectVoices(voices: List<Voice>, online: Boolean, preferred: String, reserve: String): Pair<Voice, Voice?>? {
    val local = voices.filterNot { it.isNetworkConnectionRequired }
    val allowed = if (online) voices else local
    val primary = allowed.find { it.name == preferred } ?: local.firstOrNull() ?: allowed.firstOrNull() ?: return null
    val backup = local.find { it != primary && it.name == reserve } ?: local.find { it != primary }
    return primary to backup
}

internal class Speech(private val context: Context) {
    private val handler = Handler(Looper.getMainLooper())
    private val prefs = context.getSharedPreferences("speech", Context.MODE_PRIVATE)
    private var tts: TextToSpeech? = null
    private var ready = false
    private var generation = 0
    private var serial = 0
    private var pending: ((Boolean?) -> Unit)? = null
    private var watchdog: Runnable? = null
    private var listener: ((JSONObject) -> Unit)? = null
    private var voices = emptyList<Voice>()
    private var engine = ""
    var online: Boolean
        get() = prefs.getBoolean("online", false)
        set(value) {
            stop()
            prefs.edit { putBoolean("online", value) }
        }

    fun list(requested: String?, result: (JSONObject) -> Unit) {
        val initializing = listener != null
        listener?.invoke(JSONObject())
        listener = result
        val selected = requested ?: prefs.getString("engine", "").orEmpty()
        if (tts != null && engine == selected && ready) return publish()
        if (tts != null && engine == selected && initializing) return
        if (requested != null && requested.isNotEmpty() && tts?.engines?.none { it.name == requested } != false) {
            publish()
            return
        }
        stop()
        tts?.shutdown()
        voices = emptyList()
        ready = false
        engine = selected
        val token = ++generation
        tts = TextToSpeech(context, { status ->
            handler.post {
                if (token != generation) return@post
                ready = status == TextToSpeech.SUCCESS
                if (ready) prefs.edit { putString("engine", engine) }
                publish()
            }
        }, selected.ifEmpty { null })
        handler.postDelayed({ if (token == generation && !ready) publish() }, 5000)
    }

    private fun publish() {
        val out = JSONArray()
        val engines = JSONArray()
        val service = tts
        if (ready && service != null) {
            service.engines.forEach {
                engines.put(JSONObject().put("name", it.name).put("label", it.label))
            }
            voices = service.voices.orEmpty().filter {
                it.locale.language == "en" && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty()
            }.sortedWith(compareBy<Voice>({ it.isNetworkConnectionRequired },
                { when (it.locale.country) { "US" -> 0; "GB" -> 1; else -> 2 } }, { -it.quality }, { it.name }))
            voices.forEach {
                out.put(JSONObject().put("name", it.name).put("lang", it.locale.toLanguageTag())
                    .put("localService", !it.isNetworkConnectionRequired))
            }
        }
        listener?.invoke(JSONObject().put("voices", out).put("engines", engines)
            .put("engine", engine).put("online", online))
        listener = null
    }

    fun speak(data: JSONObject, result: (String) -> Unit) {
        stop()
        val service = tts
        val text = data.getString("text")
        if (!ready || service == null || text.isBlank() || text.length > 50000) return result("failed")
        val (primary, backup) = selectVoices(voices, online, data.optString("voice"), data.optString("backup"))
            ?: return result("failed")
        val chunks = text.chunked(minOf(TextToSpeech.getMaxSpeechInputLength(), 3000))
        service.setSpeechRate(data.optDouble("rate", 1.0).toFloat().coerceIn(0.5f, 1.5f))
        fun play(voice: Voice, index: Int) {
            val token = (++serial).toString()
            fun complete(id: String?, success: Boolean) {
                handler.post { if (id == serial.toString()) pending?.invoke(success) }
            }
            pending = { success ->
                pending = null
                watchdog?.let(handler::removeCallbacks)
                ++serial
                when {
                    success == null -> result("cancel")
                    !success && voice == primary && backup != null -> play(backup, index)
                    !success -> { service.stop(); result("failed") }
                    index < chunks.lastIndex -> play(voice, index + 1)
                    else -> result(if (voice == primary) "ok" else "backup")
                }
            }
            service.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(id: String?) {
                    handler.post {
                        if (id == serial.toString()) watchdog?.let {
                            handler.removeCallbacks(it)
                            handler.postDelayed(it, 10000L + chunks[index].length * 220L)
                        }
                    }
                }
                override fun onDone(id: String?) = complete(id, true)
                @Deprecated("Android TTS")
                override fun onError(id: String?) = complete(id, false)
            })
            val started = try {
                service.setVoice(voice) == TextToSpeech.SUCCESS &&
                    service.speak(chunks[index], TextToSpeech.QUEUE_FLUSH, null, token) == TextToSpeech.SUCCESS
            } catch (_: RuntimeException) { false }
            if (!started) {
                complete(token, false)
            } else {
                watchdog = Runnable { complete(token, false) }
                handler.postDelayed(checkNotNull(watchdog), 10000L)
            }
        }
        play(primary, 0)
    }

    fun stop() {
        serial++
        pending?.invoke(null)
        tts?.stop()
    }

    fun close() {
        generation++
        stop()
        handler.removeCallbacksAndMessages(null)
        listener = null
        tts?.shutdown()
        tts = null
    }
}
