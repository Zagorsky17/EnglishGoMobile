package io.github.zagorsky17.englishgo

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import androidx.core.graphics.toColorInt
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.provider.Settings
import android.webkit.*
import android.widget.TextView
import android.widget.FrameLayout
import androidx.core.view.WindowCompat
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.concurrent.Executors

private const val ORIGIN = "https://appassets.androidplatform.net"
private const val PAGE = "$ORIGIN/assets/index.html"
private const val PART = 48000

class MainActivity : ComponentActivity() {
    private var page: WebView? = null
    private val worker = Executors.newSingleThreadExecutor()
    private val documents = Executors.newSingleThreadExecutor()
    private var transfer: CancellationSignal? = null
    private val store by lazy { Progress(applicationContext) }
    private val speech by lazy { Speech(applicationContext) }
    private val recognition by lazy { Recognition(this) }
    private val microphone = registerForActivityResult(ActivityResultContracts.RequestPermission()) { }
    private var fileReply: ((String?, String?) -> Unit)? = null
    private var exportText: String? = null
    private val save = registerForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { file(it) }
    private val open = registerForActivityResult(ActivityResultContracts.OpenDocument()) { file(it) }
    private var consentDialog: AlertDialog? = null
    private var darkTheme: Boolean? = null
    private var foreground = false
    private var pauseCount = 0
    private var restarted = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // AndroidX повторно выбирает цвет значков при каждом повороте.
        val bars = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT) {
            darkTheme ?: it.configuration.isNightModeActive
        }
        enableEdgeToEdge(bars, bars)
        if (android.os.Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
        onBackPressedDispatcher.addCallback(this) {
            val view = page
            if (view == null) finish() else view.evaluateJavascript("window.EG?.mobile?.back()") {
                if (it != "true") moveTaskToBack(true)
            }
        }
        showPage()
    }

    private fun errorScreen() {
        setContentView(TextView(this).apply {
            setText(R.string.webview_error)
            gravity = android.view.Gravity.CENTER
            setPadding(48, 96, 48, 96)
        })
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun showPage() {
        val debug = applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0
        val web = try {
            if (WebView.getCurrentWebViewPackage() == null ||
                !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return errorScreen()
            WebView.setWebContentsDebuggingEnabled(debug)
            WebView(this)
        } catch (_: RuntimeException) { return errorScreen() }
        val assets = WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        page = web
        web.isSaveEnabled = false
        web.importantForAutofill = android.view.View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
        web.settings.apply {
            javaScriptEnabled = true
            blockNetworkLoads = true
            allowFileAccess = false
            allowContentAccess = false
            domStorageEnabled = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
            textZoom = zoom()
        }
        CookieManager.getInstance().setAcceptCookie(false)
        if (!debug) web.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage) = true
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                !request.isForMainFrame || request.url.toString().substringBefore('#') != PAGE

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse {
                val url = request.url
                if (request.method == "GET" && url.scheme == "https" && url.authority == WebViewAssetLoader.DEFAULT_DOMAIN &&
                    url.query == null && url.path?.startsWith("/assets/") == true && ".." !in url.path.orEmpty() &&
                    (!request.isForMainFrame || url.path == "/assets/index.html")) {
                    assets.shouldInterceptRequest(url)?.let { return it }
                }
                return WebResourceResponse("text/plain", "UTF-8", 403, "Denied", emptyMap(), ByteArrayInputStream(byteArrayOf()))
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                page = null
                consentDialog?.cancel()
                cancelFile()
                recognition.cancel()
                speech.stop()
                (view.parent as? FrameLayout)?.removeView(view)
                view.destroy()
                if (restarted) errorScreen() else {
                    restarted = true
                    showPage()
                }
                return true
            }
        }
        var builder = StringBuilder()
        WebViewCompat.addWebMessageListener(web, "EnglishGo", setOf(ORIGIN)) { view, msg, source, main, proxy ->
            if (!main || view !== page || source.toString() != ORIGIN) return@addWebMessageListener
            val part = msg.data ?: return@addWebMessageListener
            if (part.length !in 2..PART+1 || builder.length + part.length > 2 * BACKUP_LIMIT + 1) {
                builder = StringBuilder()
                return@addWebMessageListener
            }
            builder.append(part, 1, part.length)
            if (part[0] == '+') return@addWebMessageListener
            val raw = builder.toString()
            builder = if (builder.capacity() > PART) StringBuilder() else builder.clear()
            val epoch = if (foreground) pauseCount else -1
            fun active() = foreground && epoch == pauseCount
            worker.execute {
                var id = 0
                fun reply(value: String? = null, error: String? = null) {
                    val header = id.toString() + if (error == null) "=" else "!"
                    val body = error ?: value ?: "null"
                    runOnUiThread {
                        if (page === view && !isDestroyed) send(proxy, header, body)
                    }
                }
                try {
                    val cmd = JSONObject(raw)
                    id = cmd.getInt("id")
                    when (cmd.getString("op")) {
                        "appVersion" -> reply(JSONObject.quote(BuildConfig.VERSION_NAME))
                        "read" -> reply(store.read(cmd.getString("section"), cmd.optBoolean("recent")))
                        "batch", "replace", "undo" -> {
                            if (cmd.getString("op") != "batch") {
                                runOnUiThread { consentDialog?.cancel(); speech.stop() }
                                speech.revokeBeforeRestore()
                            }
                            store.commit(cmd)
                            reply()
                        }
                        "save" -> {
                            val snapshot = store.snapshot()
                            runOnUiThread {
                                if (page === view && !isDestroyed) {
                                    if (active()) chooseFile(snapshot, ::reply)
                                    else reply()
                                }
                            }
                        }
                        else -> runOnUiThread {
                            if (page === view && !isDestroyed) {
                                val op = cmd.getString("op")
                                if (!active() && (op == "recognize" || op == "speak" || op == "open" || op == "voiceSettings" ||
                                    (op == "online" && cmd.optBoolean("enable")))) {
                                    reply(if (op == "speak") JSONObject.quote("cancel") else null)
                                } else try { system(cmd, ::reply) }
                                catch (_: Exception) { reply(null, "Системная функция недоступна.") }
                            }
                        }
                    }
                } catch (_: Exception) {
                    reply(null, "Не удалось обработать данные. Проверьте свободное место и повторите попытку.")
                }
            }
        }
        val frame = FrameLayout(this)
        frame.addView(web)
        ViewCompat.setOnApplyWindowInsetsListener(frame) { view, insets ->
            val gap = insets.getInsets(WindowInsetsCompat.Type.systemBars() or
                WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.displayCutout())
            view.setPadding(gap.left, gap.top, gap.right, gap.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(frame)
        web.loadUrl(PAGE)
    }

    private fun send(proxy: JavaScriptReplyProxy, header: String, data: String) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        var offset = 0
        while (data.length - offset > PART) {
            var end = offset + PART
            if (data[end - 1].isHighSurrogate()) end--
            proxy.postMessage("+" + data.substring(offset, end))
            offset = end
        }
        proxy.postMessage(header + data.substring(offset))
    }

    private fun system(cmd: JSONObject, reply: (String?, String?) -> Unit) {
        when (cmd.getString("op")) {
            "recognize" -> {
                speech.stop()
                recognition.start(cmd.optBoolean("install"), { microphone.launch(android.Manifest.permission.RECORD_AUDIO) }, reply)
            }
            "stopRecognition" -> { recognition.stop(); reply(null, null) }
            "cancelRecognition" -> { recognition.cancel(); reply(null, null) }
            "voices" -> speech.list(if (cmd.has("engine")) cmd.getString("engine") else null) { reply(it.toString(), null) }
            "speak" -> speech.speak(cmd) { reply(JSONObject.quote(it), null) }
            "stop" -> { speech.stop(); reply(null, null) }
            "online" -> {
                val target = speech.consentTarget
                if (!cmd.getBoolean("enable")) {
                    consentDialog?.cancel()
                    speech.consent(null)
                    reply("false", null)
                } else if (target == null || consentDialog != null) {
                    reply(null, "Сначала выберите доступный синтезатор речи.")
                } else {
                    consentDialog = AlertDialog.Builder(this).setTitle("Разрешить онлайн-голоса?")
                        .setMessage("Синтезатор $target может отправлять текст для озвучки своему сервису. Возможен расход мобильного трафика.")
                        .setPositiveButton("Разрешить") { dialog, _ ->
                            reply((dialog === consentDialog && foreground && speech.consent(target)).toString(), null)
                        }
                        .setNegativeButton("Отмена") { _, _ -> reply("false", null) }
                        .setOnCancelListener { reply("false", null) }
                        .setOnDismissListener { if (it === consentDialog) consentDialog = null }.show()
                }
            }
            "voiceSettings" -> {
                runCatching { startActivity(Intent("com.android.settings.TTS_SETTINGS")) }
                    .getOrElse { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
                reply(null, null)
            }
            "theme" -> {
                val light = cmd.getBoolean("light")
                darkTheme = !light
                val bars = WindowCompat.getInsetsController(window, requireNotNull(page))
                bars.isAppearanceLightStatusBars = light
                bars.isAppearanceLightNavigationBars = light
                window.decorView.setBackgroundColor((if (light) "#f6f7fb" else "#0f1117").toColorInt())
                reply(null, null)
            }
            "open" -> chooseFile(null, reply)
            else -> reply(null, "Неизвестная команда.")
        }
    }

    private fun chooseFile(snapshot: String?, reply: (String?, String?) -> Unit) {
        if (fileReply != null || transfer != null) return reply(null, "Завершите предыдущую операцию с файлом.")
        fileReply = reply
        exportText = snapshot
        try {
            if (snapshot != null) save.launch("EnglishGo-${java.time.LocalDate.now()}.json")
            else open.launch(arrayOf("application/json", "text/plain", "application/octet-stream"))
        } catch (_: Exception) {
            fileReply = null
            exportText = null
            reply(null, "Системное окно выбора файла недоступно.")
        }
    }

    private fun file(uri: Uri?) {
        val respond = fileReply ?: return
        val body = exportText
        fileReply = null
        exportText = null
        if (uri == null) return respond(null, null)
        val signal = CancellationSignal()
        transfer = signal
        val resolver = applicationContext.contentResolver
        documents.execute {
            fun finish(data: String?, error: String?) {
                runOnUiThread {
                    if (transfer === signal) {
                        transfer = null
                        respond(data, error)
                    }
                }
            }
            try {
                require(uri.scheme == "content")
                val mode = if (body == null) "r" else "wt"
                val result = checkNotNull(resolver.openAssetFileDescriptor(uri, mode, signal)).use { descriptor ->
                    if (body == null) {
                        require(descriptor.length <= BACKUP_LIMIT)
                        descriptor.createInputStream().use(::readBackup)
                    } else {
                        descriptor.createOutputStream().bufferedWriter(Charsets.UTF_8).use { it.write(body) }
                        "true"
                    }
                }
                finish(result, null)
            } catch (_: Exception) {
                finish(null, if (body == null) "Не удалось открыть копию. Проверьте формат JSON, кодировку UTF-8 и размер до 24 МиБ."
                    else "Запись не завершена. Проверьте доступ и свободное место. Сохраните копию заново.")
            }
        }
    }

    private fun zoom() = (resources.configuration.fontScale * 100).toInt()
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        page?.settings?.textZoom = zoom()
    }
    override fun onStart() {
        super.onStart()
        page?.resumeTimers()
    }
    override fun onStop() {
        page?.pauseTimers()
        super.onStop()
    }
    override fun onPause() {
        foreground = false
        pauseCount++
        consentDialog?.cancel()
        page?.evaluateJavascript("window.EG?.mobile?.pause()", null)
        recognition.pause()
        speech.stop()
        page?.onPause()
        super.onPause()
    }
    override fun onResume() {
        super.onResume()
        foreground = true
        page?.onResume()
        page?.evaluateJavascript("window.EG?.mobile?.resume()", null)
    }
    private fun cancelFile() {
        fileReply = null
        exportText = null
        transfer?.cancel()
        transfer = null
    }
    override fun onDestroy() {
        cancelFile()
        consentDialog?.dismiss()
        documents.shutdownNow()
        recognition.cancel()
        speech.close()
        (page?.parent as? FrameLayout)?.removeAllViews()
        page?.destroy()
        page = null
        worker.execute { store.close() }
        worker.shutdown()
        super.onDestroy()
    }
}
