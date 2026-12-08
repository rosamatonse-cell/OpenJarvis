package com.liedson.jarvis

import android.service.voice.VoiceInteractionService

/**
 * Makes JARVIS discoverable by Android as a selectable digital assistant.
 * Android invokes this service only after the user selects JARVIS as the
 * system assistant. This does not perform hidden or continuous microphone capture.
 */
class JarvisVoiceInteractionService : VoiceInteractionService()
