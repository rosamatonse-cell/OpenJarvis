package com.liedson.jarvis

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.graphics.PixelFormat
import android.provider.Settings
import android.view.Gravity
import android.view.WindowManager
import java.text.Normalizer

class JarvisWakeService : Service() {
    private val channelId = "jarvis_wake_listener"
    private val notificationId = 3201
    private val handler = Handler(Looper.getMainLooper())
    private var offlineVoice: SherpaOfflineVoice? = null
    @Volatile private var waitingForWake = false
    private var windowManager: WindowManager? = null
    private var floatingOrb: JarvisFloatingOrb? = null
    @Volatile private var lastWakeText: String = ""

    override fun onCreate() {
        super.onCreate()
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, false).apply()
            stopSelf()
            return START_NOT_STICKY
        }
        startForeground(notificationId, buildNotification())
        if (intent?.action == ACTION_SPEAK_START) { floatingOrb?.speaking = true; floatingOrb?.invalidate(); return START_STICKY }
        if (intent?.action == ACTION_SPEAK_END) { floatingOrb?.speaking = false; floatingOrb?.invalidate(); return START_STICKY }
        if (offlineVoice == null) {
            offlineVoice = SherpaOfflineVoice(this, object : SherpaOfflineVoice.Listener {
                override fun onStatus(message: String) {}
                override fun onListening() { waitingForWake = true }
                override fun onSpeechFinished() {}
                override fun onError(message: String) {
                    waitingForWake = false
                    handler.postDelayed({ resumeListening() }, 2500)
                }
                override fun onResult(text: String) {
                    waitingForWake = false
                    val normalized = Normalizer.normalize(text, Normalizer.Form.NFD)
                        .replace("\\p{Mn}+".toRegex(), "").lowercase()
                    if (Regex("\\bjarvis\\b").containsMatchIn(normalized)) {
                        lastWakeText = text
                        showFloatingOrb()
                        offlineVoice?.shutdown()
                        offlineVoice = null
                        val launch = Intent(this@JarvisWakeService, MainActivity::class.java).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                            putExtra(EXTRA_WAKE_TEXT, text)
                        }
                        startActivity(launch)
                    } else {
                        handler.postDelayed({ resumeListening() }, 250)
                    }
                }
            }, loadTtsForListening = false)
        }
        if (!waitingForWake) resumeListening()
        return START_STICKY
    }

    private fun resumeListening() {
        if (offlineVoice == null || waitingForWake) return
        waitingForWake = true
        offlineVoice?.startListening()
    }

    @Suppress("DEPRECATION")
    private fun buildNotification(): Notification {
        val stopIntent = Intent(this, JarvisWakeService::class.java).setAction(ACTION_STOP)
        val stopPending = PendingIntent.getService(
            this, 3202, stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, channelId)
            else Notification.Builder(this)
        val openIntent = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val openPending = PendingIntent.getActivity(this, 3203, openIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return builder
            .setContentIntent(openPending)
            .setContentTitle("JARVIS está em modo de ativação")
            .setContentText("Diz “Jarvis” para chamar o assistente. O microfone está ativo.")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .addAction(android.R.drawable.ic_media_pause, "Desativar", stopPending)
            .build()
    }

    private fun showFloatingOrb() {
        if (Build.VERSION.SDK_INT < 26 || !Settings.canDrawOverlays(this) || floatingOrb != null) return
        val manager = getSystemService(WINDOW_SERVICE) as WindowManager
        val orb = JarvisFloatingOrb(this)
        val params = WindowManager.LayoutParams(
            (76 * resources.displayMetrics.density).toInt(),
            (76 * resources.displayMetrics.density).toInt(),
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.END
            x = (12 * resources.displayMetrics.density).toInt()
            y = (160 * resources.displayMetrics.density).toInt()
        }
        orb.setOnClickListener {
            val open = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            open.putExtra(EXTRA_WAKE_TEXT, lastWakeText)
            startActivity(open)
        }
        runCatching { manager.addView(orb, params); windowManager = manager; floatingOrb = orb }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            val manager = getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(
                NotificationChannel(channelId, "Ativação por voz do JARVIS", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    override fun onDestroy() {
        waitingForWake = false
        handler.removeCallbacksAndMessages(null)
        offlineVoice?.shutdown()
        offlineVoice = null
        val orbToRemove = floatingOrb
        if (orbToRemove != null) {
            try { windowManager?.removeView(orbToRemove) } catch (_: Exception) { }
        }
        floatingOrb = null
        windowManager = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_SPEAK_START = "com.liedson.jarvis.SPEAK_START"
        const val ACTION_SPEAK_END = "com.liedson.jarvis.SPEAK_END"
        const val ACTION_STOP = "com.liedson.jarvis.STOP_WAKE"
        const val EXTRA_WAKE_TEXT = "jarvis_wake_text"
        const val PREFS = "jarvis_settings"
        const val KEY_ENABLED = "wake_word_enabled"
    }
}