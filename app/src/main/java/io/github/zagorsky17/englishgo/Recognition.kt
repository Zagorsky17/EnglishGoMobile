package io.github.zagorsky17.englishgo

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.speech.ModelDownloadListener
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import org.json.JSONArray

internal fun speechAlternatives(results: Bundle?, previous: List<String>): List<String> =
    results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
        .orEmpty().take(3).map { it.trim().take(500) }.filter { it.isNotBlank() }
        .distinctBy { it.lowercase() }.ifEmpty { previous }

internal class Recognition(private val context: Context) {
    private var installing = false
    private var current: SpeechRecognizer? = null
    private var pending: ((String?, String?) -> Unit)? = null

    fun start(install: Boolean, askPermission: () -> Unit, reply: (String?, String?) -> Unit) {
        cancel()
        if (Build.VERSION.SDK_INT < 31 || !SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) {
            return reply(null, "На устройстве нет локального распознавания. Ответьте вслух и сверьтесь с образцом.")
        }
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            askPermission()
            return reply(null, "Разрешите доступ к микрофону и нажмите «Говорить» ещё раз. Если запроса нет, проверьте настройки приложения.")
        }
        val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        current = recognizer
        installing = install
        pending = reply
        try {
            val request = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            }
            if (install) {
                if (Build.VERSION.SDK_INT < 34) return finish(null, "Установите английский язык в настройках устройства.")
                recognizer.triggerModelDownload(request, context.mainExecutor, object : ModelDownloadListener {
                    override fun onProgress(completedPercent: Int) {}
                    override fun onSuccess() {
                        if (current === recognizer) finish("true", null)
                    }
                    override fun onScheduled() {
                        if (current === recognizer) finish(null, "Загрузка запланирована. Повторите попытку позже.")
                    }
                    override fun onError(error: Int) {
                        if (current === recognizer) finish(null, "Установите английский язык (США) в настройках распознавания речи.")
                    }
                })
                return
            }
            recognizer.setRecognitionListener(object : RecognitionListener {
                private var draft = emptyList<String>()
                override fun onPartialResults(partialResults: Bundle?) {
                    // Служба может прислать пустой пакет после текста перед ERROR_NO_MATCH.
                    draft = speechAlternatives(partialResults, draft)
                }
                override fun onResults(results: Bundle?) {
                    if (current !== recognizer) return
                    // Любую расшифровку ученик видит и подтверждает до проверки.
                    val texts = speechAlternatives(results, draft)
                    if (texts.isEmpty()) onError(SpeechRecognizer.ERROR_NO_MATCH)
                    else finish(JSONArray(texts).toString(), null)
                }
                override fun onError(error: Int) {
                    if (current !== recognizer) return
                    if (error == SpeechRecognizer.ERROR_NO_MATCH && draft.isNotEmpty()) {
                        return finish(JSONArray(draft).toString(), null)
                    }
                    if (Build.VERSION.SDK_INT >= 34 && error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE) {
                        return finish("""{"install":true}""", null)
                    }
                    finish(null, when (error) {
                        SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                            "Не удалось расслышать. Попробуйте ещё раз."
                        SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ->
                            "Установите английский язык (США) для офлайн-распознавания в настройках устройства."
                        SpeechRecognizer.ERROR_AUDIO, SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                            "Проверьте доступ к микрофону и закройте другие программы записи."
                        else -> "Распознавание недоступно. Повторите попытку или сверьтесь с образцом."
                    })
                }
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onEvent(eventType: Int, params: Bundle?) {}
            })
            recognizer.startListening(request)
        } catch (_: Exception) {
            finish(null, "Не удалось включить распознавание.")
        }
    }

    // Подтверждение загрузки открывает системное окно и временно приостанавливает Activity.
    fun pause() { if (!installing) cancel() }
    fun stop() { current?.stopListening() }
    fun cancel() = finish(null, null)
    private fun finish(result: String?, error: String?) {
        val recognizer = current ?: return
        current = null
        installing = false
        val reply = pending
        pending = null
        if (result == null && error == null) runCatching { recognizer.cancel() }
        runCatching { recognizer.destroy() }
        reply?.invoke(result, error)
    }
}
