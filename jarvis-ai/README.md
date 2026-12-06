# JARVIS AI — Liedson Frank Cuna

Lightweight Android-first personal assistant (PWA) kept separate from the OpenJarvis framework.

## Features
- AI chat through the Groq-compatible API (server-side key only)
- Voice input with browser Speech Recognition when supported
- Spoken replies with Speech Synthesis
- Animated assistant orb and responsive mobile interface
- Local conversation history with a clear-history control
- Optional image analysis using a Groq vision model
- Optional web search through Tavily
- PWA manifest and service worker for installable app shell
- Health endpoint for connection status

## Run locally
1. Install Node.js 18 or newer.
2. Set `GROQ_API_KEY` in the server environment.
3. Optional: set `GROQ_MODEL`, `GROQ_VISION_MODEL`, and `TAVILY_API_KEY`.
4. Run `npm start`.
5. Open `http://localhost:3000`.

Never put API keys in browser code or commit them to GitHub.

## Render
- Runtime: Node
- Build command: `npm install`
- Start command: `npm start`
- Add `GROQ_API_KEY` as a secret environment variable.
- Optional secrets: `GROQ_MODEL`, `GROQ_VISION_MODEL`, `TAVILY_API_KEY`.

Free hosting and API quotas can change. Voice features depend on browser support and permissions.