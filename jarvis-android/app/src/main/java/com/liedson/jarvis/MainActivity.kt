package com.liedson.jarvis

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.view.Gravity
import android.view.ViewGroup

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        handleCommand(intent)
        showHome()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleCommand(intent)
    }

    private fun showHome() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(32, 40, 32, 40)
        }
        root.addView(TextView(this).apply {
            text = "J.A.R.V.I.S.\nCOMPANION ANDROID"
            textSize = 24f
            gravity = Gravity.CENTER
        }, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        root.addView(TextView(this).apply {
            text = "Ativa o serviço de acessibilidade para permitir comandos autorizados de abertura de aplicações e menu de energia."
            textSize = 16f
            gravity = Gravity.CENTER
            setPadding(0, 24, 0, 24)
        })
        root.addView(Button(this).apply {
            text = "Ativar controlo autorizado"
            setOnClickListener { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
        })
        setContentView(root)
    }

    private fun handleCommand(intent: Intent?) {
        val uri: Uri = intent?.data ?: return
        if (uri.scheme != "jarvis" || uri.host != "command") return
        when (uri.getQueryParameter("action")?.lowercase()) {
            "open" -> openAllowedApp(uri.getQueryParameter("app").orEmpty())
            "power_off" -> JarvisAccessibilityService.requestPowerMenu(this)
        }
    }

    private fun openAllowedApp(raw: String) {
        val packages = mapOf(
            "whatsapp" to "com.whatsapp",
            "youtube" to "com.google.android.youtube",
            "gmail" to "com.google.android.gm",
            "maps" to "com.google.android.apps.maps",
            "chrome" to "com.android.chrome",
            "settings" to "com.android.settings"
        )
        val packageName = packages[raw.lowercase()] ?: return
        val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        runCatching { startActivity(launch) }
    }
}
