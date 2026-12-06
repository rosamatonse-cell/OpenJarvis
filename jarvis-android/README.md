# JARVIS Android Companion

Native Android bridge for the existing JARVIS web assistant. It does not replace the existing Node/Groq/ElevenLabs app.

## Included
- Custom deep link: `jarvis://command?action=open&app=whatsapp`
- Allowlisted app launch: WhatsApp, YouTube, Gmail, Maps, Chrome and Android Settings.
- Power command: `jarvis://command?action=power_off` opens the Android system power menu through an enabled Accessibility Service. The user must confirm the shutdown on the device.

## Android permission and shutdown limits
The user must explicitly enable **JARVIS — Controlo autorizado do telefone** in Android Accessibility settings. Android does not allow an ordinary third-party app to silently power off the device; the companion only opens the system power dialog so the user can confirm.

## Build
GitHub Actions builds a debug APK when files in this directory change. Download it from the workflow run's Artifacts section.

This companion is a small native bridge based on the Android integration approach studied in [judejulius/jarvis](https://github.com/judejulius/jarvis). It is not a copy of that project's full application.


The repository workflow at `.github/workflows/jarvis-android.yml` builds this module on GitHub Actions whenever this directory changes.

Build verification trigger: 2026-12-06T13:03:03.829Z
