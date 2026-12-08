package com.liedson.jarvis

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.media.AudioAttributes
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONObject
import java.util.Locale

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private var speechRecognizer: SpeechRecognizer? = null
    private var textToSpeech: TextToSpeech? = null
    private var ttsReady = false
    private var ttsInitializing = true
    private var pendingTtsText: String? = null
    private var pendingSpeech = false
    private var pendingAssistStart = false
    private var pageLoaded = false
    private val micRequestCode = 7102
    private var pendingWebPermission: PermissionRequest? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(5, 11, 22)
        window.navigationBarColor = Color.rgb(5, 11, 22)
        pendingAssistStart = intent?.action == Intent.ACTION_ASSIST
        buildWebApp()
        textToSpeech = TextToSpeech(this) { status ->
            runOnUiThread {
                val engine = textToSpeech
                ttsInitializing = false
                if (status != TextToSpeech.SUCCESS || engine == null) {
                    ttsReady = false
                    notifyTtsError("O Android não conseguiu iniciar o mecanismo de voz. Verifica a opção Texto para voz nas definições.")
                    return@runOnUiThread
                }
                runCatching {
                    engine.setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                }
                val pt = Locale("pt", "PT")
                val br = Locale("pt", "BR")
                val ptStatus = engine.isLanguageAvailable(pt)
                val brStatus = engine.isLanguageAvailable(br)
                val selected = when {
                    ptStatus >= TextToSpeech.LANG_AVAILABLE -> pt
                    brStatus >= TextToSpeech.LANG_AVAILABLE -> br
                    engine.isLanguageAvailable(Locale.getDefault()) >= TextToSpeech.LANG_AVAILABLE -> Locale.getDefault()
                    else -> null
                }
                if (selected == null) {
                    ttsReady = false
                    notifyTtsError("Não existe voz instalada compatível. Nas definições Android, abre Texto para voz e instala Português.")
                    return@runOnUiThread
                }
                val languageResult = engine.setLanguage(selected)
                ttsReady = languageResult >= TextToSpeech.LANG_AVAILABLE
                engine.setSpeechRate(0.96f)
                engine.setPitch(0.98f)
                engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {
                        runOnUiThread { evaluateJs("window.onJarvisNativeTtsStarted && window.onJarvisNativeTtsStarted()") }
                    }
                    override fun onDone(utteranceId: String?) {
                        runOnUiThread { evaluateJs("window.onJarvisNativeTtsDone && window.onJarvisNativeTtsDone()") }
                    }
                    override fun onError(utteranceId: String?) {
                        notifyTtsError("O motor de voz Android não conseguiu falar. Confirma os dados de voz instalados.")
                    }
                    override fun onError(utteranceId: String?, errorCode: Int) {
                        notifyTtsError("Falha no motor de voz Android (código " + errorCode + "). Confirma os dados de voz.")
                    }
                })
                val queued = pendingTtsText
                pendingTtsText = null
                if (queued != null) speakNow(queued)
                else if (!ttsReady) notifyTtsError("A voz portuguesa não está instalada. Abre Texto para voz nas definições Android e instala Português.")
            }
        }
        webView.loadUrl("https://jarvis-ai-lfc.onrender.com/")
        handleJarvisCommand(intent?.data)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleJarvisCommand(intent.data)
        if (intent.action == Intent.ACTION_ASSIST) {
            pendingAssistStart = true
            if (pageLoaded) startAssistCapture()
        }
    }

    private fun handleJarvisCommand(uri: Uri?) {
        if (uri == null || uri.scheme != "jarvis" || uri.host != "command") return
        when (uri.getQueryParameter("action")) {
            "open" -> {
                val app = uri.getQueryParameter("app").orEmpty().lowercase(Locale.ROOT)
                if (app == "camera") {
                    runCatching { startActivity(Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE)) }
                        .onFailure { Toast.makeText(this, "Não foi possível abrir a câmara.", Toast.LENGTH_SHORT).show() }
                    return
                }
                val packages = mapOf(
                    "whatsapp" to "com.whatsapp",
                    "youtube" to "com.google.android.youtube",
                    "gmail" to "com.google.android.gm",
                    "maps" to "com.google.android.apps.maps",
                    "chrome" to "com.android.chrome"
                )
                val packageName = packages[app]
                val launch = packageName?.let { packageManager.getLaunchIntentForPackage(it) }
                if (launch != null) {
                    runCatching { startActivity(launch) }.onFailure {
                        Toast.makeText(this, "Não foi possível abrir " + app, Toast.LENGTH_SHORT).show()
                    }
                } else {
                    val fallback = when (app) {
                        "whatsapp" -> "https://www.whatsapp.com/"
                        "youtube" -> "https://www.youtube.com/"
                        "gmail" -> "https://mail.google.com/"
                        "maps" -> "https://maps.google.com/"
                        "chrome" -> "https://www.google.com/"
                        else -> null
                    }
                    if (fallback != null) runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(fallback))) }
                    else Toast.makeText(this, "Aplicação não encontrada: " + app, Toast.LENGTH_SHORT).show()
                }
            }
            "camera" -> runCatching {
                startActivity(Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE))
            }.onFailure {
                Toast.makeText(this, "Não foi possível abrir a câmara.", Toast.LENGTH_SHORT).show()
            }
            "set_alarm" -> {
                val hour = uri.getQueryParameter("hour")?.toIntOrNull()
                val minute = uri.getQueryParameter("minute")?.toIntOrNull() ?: 0
                if (hour == null || hour !in 0..23 || minute !in 0..59) {
                    Toast.makeText(this, "Hora do alarme inválida.", Toast.LENGTH_SHORT).show()
                } else {
                    val alarm = Intent(android.provider.AlarmClock.ACTION_SET_ALARM).apply {
                        putExtra(android.provider.AlarmClock.EXTRA_HOUR, hour)
                        putExtra(android.provider.AlarmClock.EXTRA_MINUTES, minute)
                        putExtra(android.provider.AlarmClock.EXTRA_MESSAGE, uri.getQueryParameter("message") ?: "Alarme JARVIS")
                        putExtra(android.provider.AlarmClock.EXTRA_SKIP_UI, false)
                    }
                    if (alarm.resolveActivity(packageManager) != null) {
                        runCatching { startActivity(alarm) }.onFailure {
                            Toast.makeText(this, "Não foi possível abrir a aplicação de relógio.", Toast.LENGTH_SHORT).show()
                        }
                    } else {
                        Toast.makeText(this, "Não encontrei uma aplicação de relógio compatível.", Toast.LENGTH_LONG).show()
                    }
                }
            }
            "power_off" -> Toast.makeText(this, "Por segurança, o Android exige que desligues o telefone pelo menu físico de energia.", Toast.LENGTH_LONG).show()
            else -> Toast.makeText(this, "Comando JARVIS não reconhecido.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun buildWebApp() {
        webView = WebView(this)
        webView.setBackgroundColor(Color.rgb(5, 11, 22))
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        webView.addJavascriptInterface(JarvisVoiceBridge(), "JarvisAndroid")
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pageLoaded = true
                if (pendingAssistStart) startAssistCapture()
            }
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                if (uri.scheme == "tel") {
                    runCatching { startActivity(Intent(Intent.ACTION_DIAL, uri)) }
                    return true
                }
                if (uri.scheme == "jarvis" && uri.host == "command") {
                    handleJarvisCommand(uri)
                    return true
                }
                return false
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                val trusted = request.origin.scheme == "https" && request.origin.host == "jarvis-ai-lfc.onrender.com"
                val wantsMic = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                if (trusted && wantsMic) runOnUiThread {
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        pendingWebPermission = request
                        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), micRequestCode)
                    }
                } else runOnUiThread { request.deny() }
            }
        }
        setContentView(webView)
    }

    private fun startAssistCapture() {
        if (!pendingAssistStart || !pageLoaded) return
        pendingAssistStart = false
        evaluateJs("window.onJarvisStartAssist && window.onJarvisStartAssist()")
    }

    private inner class JarvisVoiceBridge {
        @JavascriptInterface fun isAvailable(): Boolean = true
        @JavascriptInterface fun startListening() {
            runOnUiThread { evaluateJs("window.onJarvisStartAssist && window.onJarvisStartAssist()") }
        }
        @JavascriptInterface fun stopListening() { runOnUiThread { finishOnlineSpeech() } }
        @JavascriptInterface fun speak(text: String) {
            runOnUiThread {
                val safeText = text.trim().take(2500)
                if (safeText.isEmpty()) {
                    notifyTtsError("A resposta chegou vazia ao motor de voz.")
                } else if (ttsInitializing) {
                    pendingTtsText = safeText
                } else {
                    speakNow(safeText)
                }
            }
        }
        @JavascriptInterface fun enableWakeWord() {
            runOnUiThread {
                evaluateJs("window.onJarvisWakeUnavailable && window.onJarvisWakeUnavailable()")
                Toast.makeText(this@MainActivity, "A ativação contínua por “Jarvis” fica desativada na versão online leve.", Toast.LENGTH_LONG).show()
            }
        }
        @JavascriptInterface fun disableWakeWord() { }
    }

    private fun notifyTtsError(message: String) {
        evaluateJs("window.onJarvisNativeTtsError && window.onJarvisNativeTtsError(" + JSONObject.quote(message) + ")")
    }

    private fun speakNow(text: String) {
        val engine = textToSpeech
        if (!ttsReady || engine == null) {
            notifyTtsError("A voz não está pronta ou não há dados de voz instalados. Abre Definições > Texto para voz e instala Português.")
            return
        }
        engine.setSpeechRate(0.96f)
        engine.setPitch(0.98f)
        val result = engine.speak(text, TextToSpeech.QUEUE_FLUSH, Bundle(), "jarvis_reply_" + System.currentTimeMillis())
        if (result == TextToSpeech.ERROR) notifyTtsError("O Android recusou iniciar a reprodução de voz.")
    }

    private fun beginOnlineSpeech() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingSpeech = true
            if (Build.VERSION.SDK_INT >= 23) requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), micRequestCode)
            return
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            evaluateJs("window.onJarvisNativeSpeechUnavailable && window.onJarvisNativeSpeechUnavailable()")
            return
        }
        stopOnlineSpeech()
        val recognizer = SpeechRecognizer.createSpeechRecognizer(this)
        speechRecognizer = recognizer
        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                evaluateJs("window.onJarvisNativeSpeechReady && window.onJarvisNativeSpeechReady()")
            }
            override fun onBeginningOfSpeech() {
                evaluateJs("window.onJarvisNativeSpeechReady && window.onJarvisNativeSpeechReady()")
            }
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onError(error: Int) {
                evaluateJs("window.onJarvisNativeSpeechError && window.onJarvisNativeSpeechError(" + error + ")")
                stopOnlineSpeech()
            }
            override fun onResults(results: Bundle?) {
                val spoken = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()
                if (spoken.isNotBlank()) evaluateJs("window.onJarvisNativeSpeechResult && window.onJarvisNativeSpeechResult(" + JSONObject.quote(spoken) + ")")
                else evaluateJs("window.onJarvisNativeSpeechError && window.onJarvisNativeSpeechError( " + JSONObject.quote("Não consegui reconhecer a fala. Tenta novamente.") + ")")
                stopOnlineSpeech()
            }
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-PT")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "pt-PT")
            putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, false)
            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, false)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
        }
        runCatching { recognizer.startListening(intent) }.onFailure {
            evaluateJs("window.onJarvisNativeSpeechError && window.onJarvisNativeSpeechError(" + JSONObject.quote(it.message ?: "Não foi possível iniciar o microfone") + ")")
            stopOnlineSpeech()
        }
    }

    private fun finishOnlineSpeech() {
        val recognizer = speechRecognizer
        if (recognizer == null) {
            pendingSpeech = false
            return
        }
        runCatching { recognizer.stopListening() }.onFailure {
            stopOnlineSpeech()
            evaluateJs("window.onJarvisNativeSpeechError && window.onJarvisNativeSpeechError(" + JSONObject.quote("Não foi possível terminar a gravação de voz.") + ")")
        }
    }

    private fun stopOnlineSpeech() {
        runCatching { speechRecognizer?.cancel() }
        runCatching { speechRecognizer?.destroy() }
        speechRecognizer = null
    }

    private fun evaluateJs(script: String) {
        if (::webView.isInitialized) runOnUiThread { webView.evaluateJavascript(script, null) }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == micRequestCode) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            pendingWebPermission?.let { request ->
                if (granted) request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else request.deny()
                pendingWebPermission = null
            }
            if (pendingSpeech) {
                pendingSpeech = false
                if (granted) beginOnlineSpeech()
                else evaluateJs("window.onJarvisNativeVoiceError && window.onJarvisNativeVoiceError(" + JSONObject.quote("Permite o microfone nas definições do JARVIS.") + ")")
            }
        }
    }

    override fun onDestroy() {
        stopOnlineSpeech()
        runCatching { textToSpeech?.stop(); textToSpeech?.shutdown() }
        textToSpeech = null
        if (::webView.isInitialized) {
            webView.stopLoading()
            webView.removeJavascriptInterface("JarvisAndroid")
            webView.destroy()
        }
        super.onDestroy()
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }
}
