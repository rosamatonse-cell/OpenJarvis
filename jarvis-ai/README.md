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

## OpenAI Responses API (primary brain)

The mobile app continues to call `POST /api/chat`. When `OPENAI_API_KEY` is present, the Node server routes chat and image questions to the OpenAI Responses API first. The key remains server-side and must never be placed in Android resources, BuildConfig, or the APK.

Configure these environment variables on the Render service that deploys the `jarvis-ai/` directory:

- `OPENAI_API_KEY` — required to enable the OpenAI primary brain.
- `OPENAI_MODEL` — optional; defaults to `gpt-6.3-astra`.
- `OPENAI_VECTOR_STORE_ID` — optional; enables Responses API File Search for documents already uploaded to that Vector Store.
- `JARVIS_REMOTE_MCP_URL` — optional; remote MCP server URL. MCP calls require approval.
- `JARVIS_REMOTE_MCP_LABEL` — optional label for the remote MCP server.
- `JARVIS_REMOTE_MCP_AUTHORIZATION` — optional server-side authorization value. Never expose it to the Android app.

Enabled Responses tools: Web Search and image generation. Image inputs use the Responses API vision input format. File Search is enabled only when a Vector Store ID is configured. The `jarvis_android_action` function is currently a proposal channel only: the server returns requested actions with `requiresUserApproval: true`; Android-side approval and execution still need to be implemented before any phone action can run.

The `GET /api/health` endpoint reports whether each capability is configured. API usage is billed separately by OpenAI; quotas and model availability depend on the OpenAI project.

If `OPENAI_API_KEY` is absent, the existing Groq implementation remains available for compatibility.
