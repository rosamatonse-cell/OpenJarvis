package com.liedson.jarvis

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineStream
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsVitsModelConfig
import com.k2fsa.sherpa.onnx.OfflineWhisperModelConfig
import java.io.File
import java.io.FileOutputStream
import java.io.FileInputStream
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.sqrt

/**
 * Local Sherpa-ONNX voice pipeline.
 * Whisper, Piper and eSpeak assets are bundled in the APK and copied to app storage
 * on first launch. No model download or Google speech service is required.
 */
class SherpaOfflineVoice(
    context: Context,
    private val listener: Listener,
    private val loadTtsForListening: Boolean = false
) {
    interface Listener {
        fun onStatus(message: String)
        fun onResult(text: String)
        fun onError(message: String)
        fun onListening()
        fun onSpeechFinished()
    }

    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val setupExecutor = Executors.newSingleThreadExecutor()
    private val ttsExecutor = Executors.newSingleThreadExecutor()
    private val running = AtomicBoolean(false)
    @Volatile private var recognizer: OfflineRecognizer? = null
    @Volatile private var tts: OfflineTts? = null
    @Volatile private var recorder: AudioRecord? = null
    @Volatile private var captureThread: Thread? = null
    @Volatile private var isClosed = false

    private val modelRoot = File(appContext.filesDir, "sherpa-voice")
    private val asrDir = File(modelRoot, "whisper-tiny-pt")
    private val ttsDir = File(modelRoot, "piper-pt-pt")

    fun startListening() {
        if (isClosed || running.get()) return
        running.set(true)
        setupExecutor.execute {
            try {
                notifyStatus("A preparar voz offline…")
                ensureModels(includeTts = loadTtsForListening)
                if (!running.get() || isClosed) return@execute
                initializeRecognizer()
                if (loadTtsForListening) initializeTts()
                beginCapture()
            } catch (e: Exception) {
                running.set(false)
                notifyError("Não consegui preparar a voz offline: ${e.message ?: "erro desconhecido"}. Verifica se instalaste a versão completa do JARVIS.")
            }
        }
    }

    fun stopListening() {
        running.set(false)
        stopCapture()
    }

    fun speak(text: String) {
        val clean = text.trim().take(1800)
        if (clean.isEmpty() || isClosed) {
            notifySpeechFinished()
            return
        }
        ttsExecutor.execute {
            try {
                synchronized(this) {
                    runCatching { recognizer?.release() }
                    recognizer = null
                }
                if (tts == null) {
                    notifyStatus("A preparar a voz portuguesa offline…")
                    ensureModels(includeTts = true)
                    initializeTts()
                }
                val engine = tts ?: throw IllegalStateException("Motor de voz ainda não está pronto")
                val rate = engine.sampleRate()
                val minBuffer = AudioTrack.getMinBufferSize(
                    rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT
                ).coerceAtLeast(rate / 2)
                val track = AudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setSampleRate(rate)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
                            .build()
                    )
                    .setBufferSizeInBytes(minBuffer)
                    .setTransferMode(AudioTrack.MODE_STREAM)
                    .build()
                try {
                    track.setVolume(1.0f)
                    track.play()
                    engine.generateWithCallback(clean, 0, 1.0f) { samples ->
                        val boosted = FloatArray(samples.size) { (samples[it] * 1.45f).coerceIn(-1.0f, 1.0f) }
                        track.write(boosted, 0, boosted.size, AudioTrack.WRITE_BLOCKING)
                        1
                    }
                    runCatching { track.stop() }
                } finally {
                    track.release()
                }
            } catch (e: Exception) {
                notifyError("A voz offline não conseguiu falar: ${e.message ?: "erro"}")
            } finally {
                notifySpeechFinished()
            }
        }
    }

    private fun ensureModels(includeTts: Boolean = true) {
        modelRoot.mkdirs()
        asrDir.mkdirs()
        ttsDir.mkdirs()
        val required = mutableListOf(
            Triple("models/whisper-tiny-pt/tiny-encoder.int8.onnx", File(asrDir, "tiny-encoder.int8.onnx"), 10L * 1024 * 1024),
            Triple("models/whisper-tiny-pt/tiny-decoder.int8.onnx", File(asrDir, "tiny-decoder.int8.onnx"), 50L * 1024 * 1024),
            Triple("models/whisper-tiny-pt/tiny-tokens.txt", File(asrDir, "tiny-tokens.txt"), 100L * 1024)
        )
        if (includeTts) {
            required.add(Triple("models/piper-pt-pt/pt_PT-tugao-medium.onnx", File(ttsDir, "pt_PT-tugao-medium.onnx"), 30L * 1024 * 1024))
            required.add(Triple("models/piper-pt-pt/tokens.txt", File(ttsDir, "tokens.txt"), 1024L))
        }
        required.forEachIndexed { index, item ->
            if (!item.second.exists() || item.second.length() < item.third) {
                notifyStatus("A instalar voz offline incluída no APK (${index + 1}/${required.size})…")
                copyBundledAsset(item.first, item.second)
            }
            if (!item.second.exists() || item.second.length() < item.third) {
                throw IllegalStateException("O ficheiro de voz incluído no APK está incompleto: ${item.second.name}")
            }
        }
        if (includeTts) ensureEspeakData()
    }

    private fun copyBundledAsset(assetPath: String, destination: File) {
        destination.parentFile?.mkdirs()
        appContext.assets.open(assetPath).use { input ->
            FileOutputStream(destination).use { output ->
                input.copyTo(output, 128 * 1024)
                output.fd.sync()
            }
        }
    }

    private fun copyBundledAssetTree(assetPath: String, destination: File) {
        val children = appContext.assets.list(assetPath) ?: emptyArray()
        if (children.isEmpty()) {
            copyBundledAsset(assetPath, destination)
            return
        }
        destination.mkdirs()
        children.forEach { child ->
            copyBundledAssetTree("$assetPath/$child", File(destination, child))
        }
    }

    private fun ensureEspeakData() {
        val dataDir = File(ttsDir, "espeak-ng-data")
        if (File(dataDir, "lang").exists() && File(dataDir, "voices").exists()) return
        notifyStatus("A instalar dados de pronúncia portuguesa…")
        copyBundledAssetTree("models/piper-pt-pt/espeak-ng-data", dataDir)
        if (!File(dataDir, "lang").exists() || !File(dataDir, "voices").exists()) {
            throw IllegalStateException("Os dados de pronúncia não estão completos no APK")
        }
    }

    @Synchronized
    private fun initializeRecognizer() {
        if (recognizer == null) {
            notifyStatus("A carregar reconhecimento de voz offline…")
            val asr = OfflineModelConfig(
                whisper = OfflineWhisperModelConfig(
                    encoder = File(asrDir, "tiny-encoder.int8.onnx").absolutePath,
                    decoder = File(asrDir, "tiny-decoder.int8.onnx").absolutePath,
                    language = "pt",
                    task = "transcribe"
                ),
                tokens = File(asrDir, "tiny-tokens.txt").absolutePath,
                modelType = "whisper",
                numThreads = 2,
                debug = false,
                provider = "cpu"
            )
            recognizer = OfflineRecognizer(
                config = OfflineRecognizerConfig(
                    featConfig = FeatureConfig(sampleRate = 16000, featureDim = 80),
                    modelConfig = asr
                )
            )
        }
    }

    @Synchronized
    private fun initializeTts() {
        if (tts != null) return
        val ttsModel = OfflineTtsVitsModelConfig(
            model = File(ttsDir, "pt_PT-tugao-medium.onnx").absolutePath,
            tokens = File(ttsDir, "tokens.txt").absolutePath,
            dataDir = File(ttsDir, "espeak-ng-data").absolutePath
        )
        tts = OfflineTts(
            config = OfflineTtsConfig(
                model = OfflineTtsModelConfig(
                    vits = ttsModel,
                    numThreads = 2,
                    debug = false,
                    provider = "cpu"
                ),
                maxNumSentences = 1
            )
        )
    }

    @Suppress("MissingPermission")
    private fun beginCapture() {
        val sampleRate = 16000
        val minBytes = AudioRecord.getMinBufferSize(
            sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBytes <= 0) throw IllegalStateException("Microfone indisponível")
        val audio = AudioRecord(
            MediaRecorder.AudioSource.MIC,
            sampleRate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            maxOf(minBytes * 2, sampleRate * 2)
        )
        if (audio.state != AudioRecord.STATE_INITIALIZED) {
            audio.release()
            throw IllegalStateException("O Android não inicializou o microfone")
        }
        recorder = audio
        audio.startRecording()
        notifyListening()
        captureThread = Thread({
            val frame = ShortArray(3200) // 200 ms at 16 kHz
            val utterance = ArrayList<Float>(sampleRate * 8)
            var speechStarted = false
            var silenceFrames = 0
            try {
                while (running.get() && !isClosed) {
                    val count = audio.read(frame, 0, frame.size)
                    if (count < 0) {
                        throw IllegalStateException("Falha ao ler o microfone (AudioRecord: $count)")
                    }
                    if (count == 0) continue
                    var energy = 0.0
                    for (i in 0 until count) {
                        val value = frame[i].toDouble()
                        energy += value * value
                    }
                    val rms = sqrt(energy / count).toInt()
                    if (rms > 180) {
                        speechStarted = true
                        silenceFrames = 0
                    } else if (speechStarted) {
                        silenceFrames++
                    }
                    if (speechStarted) {
                        for (i in 0 until count) utterance.add(frame[i] / 32768.0f)
                    }
                    val durationLimit = utterance.size >= sampleRate * 12
                    val endOfSpeech = speechStarted && silenceFrames >= 4 && utterance.size >= sampleRate / 2
                    if (durationLimit || endOfSpeech) {
                        val captured = FloatArray(utterance.size) { utterance[it] }
                        val text = runCatching { transcribe(captured) }.getOrElse {
                            notifyError("Falha no reconhecimento offline: ${it.message ?: "erro"}")
                            ""
                        }.trim()
                        if (text.isNotBlank()) {
                            running.set(false)
                            notifyResult(text)
                            break
                        }
                        utterance.clear()
                        speechStarted = false
                        silenceFrames = 0
                        notifyListening()
                    }
                }
            } catch (e: Exception) {
                if (running.get() && !isClosed) {
                    running.set(false)
                    notifyError("O microfone iniciou, mas não conseguiu captar áudio: ${e.message ?: "erro de leitura"}. Verifica a permissão do microfone e tenta novamente.")
                }
            } finally {
                runCatching { audio.stop() }
                runCatching { audio.release() }
                if (recorder === audio) recorder = null
                captureThread = null
            }
        }, "JarvisSherpaMic").apply { start() }
    }

    private fun transcribe(samples: FloatArray): String {
        val engine = recognizer ?: throw IllegalStateException("Reconhecedor ainda não foi carregado")
        val stream: OfflineStream = engine.createStream()
        return try {
            stream.acceptWaveform(samples, 16000)
            engine.decode(stream)
            engine.getResult(stream).text
        } finally {
            stream.release()
        }
    }

    private fun stopCapture() {
        val audio = recorder
        runCatching { audio?.stop() }
        if (captureThread !== Thread.currentThread()) {
            runCatching { captureThread?.join(350) }
        }
        runCatching { audio?.release() }
        if (recorder === audio) recorder = null
    }

    fun shutdown() {
        isClosed = true
        running.set(false)
        stopCapture()
        setupExecutor.shutdownNow()
        ttsExecutor.shutdownNow()
        runCatching { recognizer?.release() }
        recognizer = null
        runCatching { tts?.release() }
        tts = null
    }

    private fun notifyStatus(message: String) = main.post { listener.onStatus(message) }
    private fun notifyResult(text: String) = main.post { listener.onResult(text) }
    private fun notifyError(message: String) = main.post { listener.onError(message) }
    private fun notifyListening() = main.post { listener.onListening() }
    private fun notifySpeechFinished() = main.post { listener.onSpeechFinished() }
}
