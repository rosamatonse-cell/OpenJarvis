package com.liedson.jarvis

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.TextView
import android.widget.Toast

class MainActivity : Activity() {
    private lateinit var webView: WebView
    private val homeUrl = "https://jarvis-ai-lfc.onrender.com/"
    private var pendingWebPermission: PermissionRequest? = null
    private val micRequestCode = 7102

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.rgb(5, 11, 22)
        window.navigationBarColor = Color.rgb(5, 11, 22)
        window.decorView.systemUiVisibility = 0
        buildWebApp()
        handleCommand(intent)
        // Do not request microphone permission during startup.
        // WebView requests it only when the user starts a voice session.
        webView.loadUrl(homeUrl)
    }

    private fun buildWebApp() {
        webView = WebView(this)
        webView.setBackgroundColor(Color.rgb(5, 11, 22))
        webView.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.settings.allowFileAccess = false
        webView.settings.allowContentAccess = false
        webView.settings.javaScriptCanOpenWindowsAutomatically = false
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                if (uri.scheme == "jarvis" && uri.host == "command") {
                    handleNativeUri(uri)
                    return true
                }
                if (uri.scheme == "tel") {
                    runCatching { startActivity(Intent(Intent.ACTION_DIAL, uri)) }
                    return true
                }
                return false
            }

            @Suppress("DEPRECATION")
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                val uri = runCatching { Uri.parse(url ?: return false) }.getOrNull() ?: return false
                if (uri.scheme == "jarvis" && uri.host == "command") {
                    handleNativeUri(uri)
                    return true
                }
                if (uri.scheme == "tel") {
                    runCatching { startActivity(Intent(Intent.ACTION_DIAL, uri)) }
                    return true
                }
                return false
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                val origin = request.origin
                val trustedOrigin = origin.scheme == "https" && origin.host == "jarvis-ai-lfc.onrender.com"
                val wantsMic = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                if (!trustedOrigin || !wantsMic) {
                    runOnUiThread { request.deny() }
                    return
                }
                runOnUiThread {
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        runCatching { request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) }
                    } else {
                        pendingWebPermission = request
                        if (Build.VERSION.SDK_INT >= 23) {
                            requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), micRequestCode)
                        } else {
                            pendingWebPermission = null
                            request.deny()
                        }
                    }
                }
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (pendingWebPermission == request) pendingWebPermission = null
            }
        }
        setContentView(webView)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == micRequestCode) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            val pending = pendingWebPermission
            pendingWebPermission = null
            if (granted && pending != null) {
                runCatching { pending.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) }
            } else {
                pending?.deny()
                Toast.makeText(this, "Permite o microfone nas definições para conversar por voz com o JARVIS.", Toast.LENGTH_LONG).show()
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleCommand(intent)
    }

    private fun handleCommand(intent: Intent?) {
        val uri = intent?.data ?: return
        if (uri.scheme == "jarvis" && uri.host == "command") handleNativeUri(uri)
    }

    private fun handleNativeUri(uri: Uri) {
        when (uri.getQueryParameter("action")?.lowercase()) {
            "open" -> openAllowedApp(uri.getQueryParameter("app").orEmpty())
            "power_off" -> Toast.makeText(
                this,
                "Por segurança, o Android exige que confirmes manualmente as ações de energia.",
                Toast.LENGTH_LONG
            ).show()
            else -> Toast.makeText(this, "Comando JARVIS não reconhecido.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun openAllowedApp(raw: String) {
        val apps = mapOf(
            "whatsapp" to "com.whatsapp",
            "youtube" to "com.google.android.youtube",
            "gmail" to "com.google.android.gm",
            "maps" to "com.google.android.apps.maps",
            "chrome" to "com.android.chrome",
            "camera" to "com.android.camera"
        )
        val packageName = apps[raw.lowercase()]
        if (packageName == null) {
            Toast.makeText(this, "Esta aplicação ainda não está na lista de atalhos seguros.", Toast.LENGTH_SHORT).show()
            return
        }
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        if (launch == null) {
            Toast.makeText(this, "Não encontrei essa aplicação instalada.", Toast.LENGTH_SHORT).show()
            return
        }
        runCatching { startActivity(launch) }.onFailure {
            Toast.makeText(this, "O Android não permitiu abrir a aplicação.", Toast.LENGTH_SHORT).show()
        }
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (::webView.isInitialized && webView.canGoBack()) webView.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        if (::webView.isInitialized) {
            webView.stopLoading()
            webView.destroy()
        }
        super.onDestroy()
    }
}
