package com.liedson.jarvis

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONObject

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private val homeUrl = "https://jarvis-ai-lfc.onrender.com/"
    private var pendingWebPermission: PermissionRequest? = null
    private val micRequestCode = 7102
    private val overlayRequestCode = 7103
    private var pendingNativeSpeech = false
    private var pendingWakeMode = false
    private var pendingWakeText: String? = null
    private var pageReady = false
    private lateinit var offlineVoice: SherpaOfflineVoice

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(5, 11, 22)
        window.navigationBarColor = Color.rgb(5, 11, 22)
        window.decorView.systemUiVisibility = 0
        pendingWakeText = intent?.getStringExtra(JarvisWakeService.EXTRA_WAKE_TEXT)
        offlineVoice = SherpaOfflineVoice(this, object : SherpaOfflineVoice.Listener {
            override fun onStatus(message: String) {
                evaluateJs("window.onJarvisNativeVoiceProgress && window.onJarvisNativeVoiceProgress(" + JSONObject.quote(message) + ")")
            }
            override fun onResult(text: String) {
                evaluateJs("window.onJarvisNativeSpeechResult && window.onJarvisNativeSpeechResult(" + JSONObject.quote(text) + ")")
            }
            override fun onError(message: String) {
                updateWakeOrbSpeaking(false)
                evaluateJs("window.onJarvisNativeVoiceError && window.onJarvisNativeVoiceError(" + JSONObject.quote(message) + ")")
            }
            override fun onListening() {
                evaluateJs("window.onJarvisNativeSpeechReady && window.onJarvisNativeSpeechReady()")
            }
            override fun onSpeechFinished() {
                updateWakeOrbSpeaking(false)
                evaluateJs("window.onJarvisNativeSpeechEnded && window.onJarvisNativeSpeechEnded()")
            }
        })
        buildWebApp()
        handleCommand(intent)
        webView.loadUrl(homeUrl)
    }

    private fun buildWebApp() {
        webView = WebView(this)
        webView.setBackgroundColor(Color.rgb(5, 11, 22))
        webView.layoutParams = android.view.ViewGroup.LayoutParams(
            android.view.ViewGroup.LayoutParams.MATCH_PARENT,
            android.view.ViewGroup.LayoutParams.MATCH_PARENT
        )
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        webView.settings.javaScriptCanOpenWindowsAutomatically = false
        webView.addJavascriptInterface(JarvisVoiceBridge(), "JarvisAndroid")
        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                pageReady = true
                flushPendingWakeText()
            }
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                if (uri.scheme == "jarvis" && uri.host == "command") { handleNativeUri(uri); return true }
                if (uri.scheme == "tel") { runCatching { startActivity(Intent(Intent.ACTION_DIAL, uri)) }; return true }
                return false
            }
            @Suppress("DEPRECATION")
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                val uri = runCatching { Uri.parse(url ?: return false) }.getOrNull() ?: return false
                if (uri.scheme == "jarvis" && uri.host == "command") { handleNativeUri(uri); return true }
                if (uri.scheme == "tel") { runCatching { startActivity(Intent(Intent.ACTION_DIAL, uri)) }; return true }
                return false
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                val trustedOrigin = request.origin.scheme == "https" && request.origin.host == "jarvis-ai-lfc.onrender.com"
                val wantsMic = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                if (!trustedOrigin || !wantsMic) { runOnUiThread { request.deny() }; return }
                runOnUiThread {
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        runCatching { request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) }
                    } else {
                        pendingWebPermission = request
                        if (Build.VERSION.SDK_INT >= 23) requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), micRequestCode)
                        else { pendingWebPermission = null; request.deny() }
                    }
                }
            }
            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (pendingWebPermission == request) pendingWebPermission = null
            }
        }
        setContentView(webView)
    }

    private inner class JarvisVoiceBridge {
        @JavascriptInterface fun isAvailable(): Boolean = true
        @JavascriptInterface fun startListening() { runOnUiThread { startOfflineListening() } }
        @JavascriptInterface fun stopListening() { runOnUiThread { offlineVoice.stopListening() } }
        @JavascriptInterface fun speak(text: String) { updateWakeOrbSpeaking(true); offlineVoice.speak(text) }
        @JavascriptInterface fun enableWakeWord() { runOnUiThread { enableWakeWordMode() } }
        @JavascriptInterface fun disableWakeWord() { runOnUiThread { disableWakeWordMode() } }
    }

    private fun enableWakeWordMode() {
        if (Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(this)) {
            Toast.makeText(this, "Autoriza “Mostrar sobre outras aplicações” para a esfera flutuante do JARVIS.", Toast.LENGTH_LONG).show()
            val overlayIntent = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))
            startActivityForResult(overlayIntent, overlayRequestCode)
            return
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingWakeMode = true
            if (Build.VERSION.SDK_INT >= 23) requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), micRequestCode)
            return
        }
        getSharedPreferences(JarvisWakeService.PREFS, MODE_PRIVATE).edit()
            .putBoolean(JarvisWakeService.KEY_ENABLED, true).apply()
        startWakeService()
        Toast.makeText(this, "Modo JARVIS ativado. Diz “Jarvis” para chamar o assistente.", Toast.LENGTH_LONG).show()
    }

    private fun updateWakeOrbSpeaking(speaking: Boolean) {
        val enabled = getSharedPreferences(JarvisWakeService.PREFS, MODE_PRIVATE)
            .getBoolean(JarvisWakeService.KEY_ENABLED, false)
        if (!enabled) return
        val action = if (speaking) JarvisWakeService.ACTION_SPEAK_START else JarvisWakeService.ACTION_SPEAK_END
        val serviceIntent = Intent(this, JarvisWakeService::class.java).setAction(action)
        if (Build.VERSION.SDK_INT >= 26) startForegroundService(serviceIntent) else startService(serviceIntent)
    }

    private fun startWakeService() {
        val serviceIntent = Intent(this, JarvisWakeService::class.java)
        if (Build.VERSION.SDK_INT >= 26) startForegroundService(serviceIntent) else startService(serviceIntent)
    }

    private fun disableWakeWordMode() {
        getSharedPreferences(JarvisWakeService.PREFS, MODE_PRIVATE).edit()
            .putBoolean(JarvisWakeService.KEY_ENABLED, false).apply()
        stopService(Intent(this, JarvisWakeService::class.java))
        Toast.makeText(this, "Ativação por voz desativada.", Toast.LENGTH_SHORT).show()
    }

    private fun flushPendingWakeText() {
        if (!pageReady) return
        val text = pendingWakeText ?: return
        pendingWakeText = null
        evaluateJs("window.onJarvisWakeCommand && window.onJarvisWakeCommand(" + JSONObject.quote(text) + ")")
    }

    private fun startOfflineListening() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingNativeSpeech = true
            if (Build.VERSION.SDK_INT >= 23) requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), micRequestCode)
            return
        }
        offlineVoice.startListening()
    }

    private fun evaluateJs(script: String) {
        if (::webView.isInitialized) runOnUiThread { webView.evaluateJavascript(script, null) }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == micRequestCode) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            val pending = pendingWebPermission
            pendingWebPermission = null
            if (granted && pending != null) runCatching { pending.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) }
            else if (pending != null) {
                pending.deny()
                Toast.makeText(this, "Permite o microfone nas definições para conversar por voz com o JARVIS.", Toast.LENGTH_LONG).show()
            }
            if (pendingWakeMode) {
                pendingWakeMode = false
                if (granted) enableWakeWordMode()
                else Toast.makeText(this, "É necessário permitir o microfone para ativar a palavra JARVIS.", Toast.LENGTH_LONG).show()
            }
            if (pendingNativeSpeech) {
                pendingNativeSpeech = false
                if (granted) offlineVoice.startListening()
                else evaluateJs("window.onJarvisNativeVoiceError && window.onJarvisNativeVoiceError(" + JSONObject.quote("Permite o microfone para usar a voz offline.") + ")")
            }
        }
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == overlayRequestCode) {
            if (Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(this)) enableWakeWordMode()
            else Toast.makeText(this, "Sem esta autorização, o Android não permite mostrar a esfera por cima de outras aplicações.", Toast.LENGTH_LONG).show()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleCommand(intent)
        pendingWakeText = intent.getStringExtra(JarvisWakeService.EXTRA_WAKE_TEXT)
        flushPendingWakeText()
    }

    override fun onStop() {
        super.onStop()
        val enabled = getSharedPreferences(JarvisWakeService.PREFS, MODE_PRIVATE)
            .getBoolean(JarvisWakeService.KEY_ENABLED, false)
        if (enabled) {
            val resumeIntent = Intent(this, JarvisWakeService::class.java).setAction("com.liedson.jarvis.RESUME_WAKE")
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(resumeIntent) else startService(resumeIntent)
        }
    }
    private fun handleCommand(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme == "jarvis" && uri.host == "command") handleNativeUri(uri)
    }
    private fun handleNativeUri(uri: Uri) {
        when (uri.getQueryParameter("action")?.lowercase()) {
            "open" -> openAllowedApp(uri.getQueryParameter("app").orEmpty())
            "power_off" -> Toast.makeText(this, "Por segurança, o Android exige que confirmes manualmente as ações de energia.", Toast.LENGTH_LONG).show()
            else -> Toast.makeText(this, "Comando JARVIS não reconhecido.", Toast.LENGTH_SHORT).show()
        }
    }
    private fun openAllowedApp(raw: String) {
        val apps = mapOf("whatsapp" to "com.whatsapp", "youtube" to "com.google.android.youtube", "gmail" to "com.google.android.gm", "maps" to "com.google.android.apps.maps", "chrome" to "com.android.chrome", "camera" to "com.android.camera")
        val packageName = apps[raw.lowercase()]
        if (packageName == null) { Toast.makeText(this, "Esta aplicação ainda não está na lista de atalhos seguros.", Toast.LENGTH_SHORT).show(); return }
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        if (launch == null) { Toast.makeText(this, "Não encontrei essa aplicação instalada.", Toast.LENGTH_SHORT).show(); return }
        runCatching { startActivity(launch) }.onFailure { Toast.makeText(this, "O Android não permitiu abrir a aplicação.", Toast.LENGTH_SHORT).show() }
    }
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }
    override fun onDestroy() {
        if (::offlineVoice.isInitialized) offlineVoice.shutdown()
        if (::webView.isInitialized) { webView.stopLoading(); webView.removeJavascriptInterface("JarvisAndroid"); webView.destroy() }
        super.onDestroy()
    }
}
