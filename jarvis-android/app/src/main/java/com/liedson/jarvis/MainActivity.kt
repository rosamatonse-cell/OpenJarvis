package com.liedson.jarvis

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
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
    private var pendingNativeSpeech = false
    private lateinit var offlineVoice: SherpaOfflineVoice

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(5, 11, 22)
        window.navigationBarColor = Color.rgb(5, 11, 22)
        window.decorView.systemUiVisibility = 0
        offlineVoice = SherpaOfflineVoice(this, object : SherpaOfflineVoice.Listener {
            override fun onStatus(message: String) {
                evaluateJs("window.onJarvisNativeVoiceProgress && window.onJarvisNativeVoiceProgress(" + JSONObject.quote(message) + ")")
            }
            override fun onResult(text: String) {
                evaluateJs("window.onJarvisNativeSpeechResult && window.onJarvisNativeSpeechResult(" + JSONObject.quote(text) + ")")
            }
            override fun onError(message: String) {
                evaluateJs("window.onJarvisNativeVoiceError && window.onJarvisNativeVoiceError(" + JSONObject.quote(message) + ")")
            }
            override fun onListening() {
                evaluateJs("window.onJarvisNativeSpeechReady && window.onJarvisNativeSpeechReady()")
            }
            override fun onSpeechFinished() {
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
        @JavascriptInterface fun speak(text: String) { offlineVoice.speak(text) }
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
            if (pendingNativeSpeech) {
                pendingNativeSpeech = false
                if (granted) offlineVoice.startListening()
                else evaluateJs("window.onJarvisNativeVoiceError && window.onJarvisNativeVoiceError(" + JSONObject.quote("Permite o microfone para usar a voz offline.") + ")")
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent); setIntent(intent); handleCommand(intent)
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
