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
import com.k2fsa.sherpa.onnx.*
import java.text.Normalizer

class JarvisWakeService : Service() {
    private val channelId = "jarvis_wake_listener"
    private val notificationId = 3201
    private val handler = Handler(Looper.getMainLooper())
    private var offlineVoice: SherpaOfflineVoice? = null
    @Volatile private var waitingForWake = false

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
                        val launch = Intent(this@JarvisWakeService, MainActivity::class.java).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                            putExtra(EXTRA_WAKE_TEXT, text)
                        }
                        startActivity(launch)
                    } else {
                        handler.postDelayed({ resumeListening() }, 250)
                    }
                }
            })
        }
        if (!waitingForWake) resumeListening()
        return START_STICKY
    }

    private fun resumeListening() {
        if (offlineVoice == null || waitingForWake) return
        waitingForWake = true
        offlineVoice?.startListening()
    }

    private fun buildNotification(): Notification {
        val stopIntent = Intent(this, JarvisWakeService::class.java).setAction(ACTION_STOP)
        val stopPending = PendingIntent.getService(
            this, 3202, stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, channelId)
            else @Suppress("DEPRECATION") Notification.Builder(this)
        return builder
            .setContentTitle("JARVIS está em modo de ativação")
            .setContentText("Diz “Jarvis” para chamar o assistente. O microfone está ativo.")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .addAction(android.R.drawable.ic_media_pause, "Desativar", stopPending)
            .build()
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
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val ACTION_STOP = "com.liedson.jarvis.STOP_WAKE"
        const val EXTRA_WAKE_TEXT = "jarvis_wake_text"
        const val PREFS = "jarvis_settings"
        const val KEY_ENABLED = "wake_word_enabled"
    }
}