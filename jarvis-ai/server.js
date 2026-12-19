const http = require("node:http");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml"
};

function send(res, status, data, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "microphone=(self), camera=(self)"
  });
  res.end(type.startsWith("application/json") ? JSON.stringify(data) : data);
}

const elevenLabsAudioCache = new Map();
let elevenLabsInFlight = null;
let elevenLabsUsage = { day: new Date().toISOString().slice(0, 10), characters: 0, requests: 0 };

const apiRateBuckets = new Map();
function allowApiRequest(req) {
  const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const key = forwarded || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  let bucket = apiRateBuckets.get(key);
  if (!bucket || now - bucket.startedAt >= 60000) {
    bucket = { startedAt: now, count: 0 };
    apiRateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (apiRateBuckets.size > 2000) {
    for (const [address, value] of apiRateBuckets) {
      if (now - value.startedAt >= 120000) apiRateBuckets.delete(address);
    }
  }
  return bucket.count <= 90;
}

function readBody(req, limit = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > limit) {
        reject(new Error("Pedido demasiado grande."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); }
      catch { reject(new Error("JSON inválido.")); }
    });
    req.on("error", reject);
  });
}


function needsFreshInfo(text) {
  const normalized = String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return /\b(hoje|agora|atual|atualidade|actualidade|noticia|noticias|ultima hora|ultimas|recentemente|esta semana|este mes|ontem|amanha|quem e o atual|preco atual|resultado de hoje|tempo real|o que acontece|aconteceu|acontecimentos|mundo|presidente|primeiro ministro|governo|economia)\b/i.test(normalized);
}

async function getCurrentContext(query) {
  if (!process.env.TAVILY_API_KEY || !needsFreshInfo(query)) return "";
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: process.env.TAVILY_API_KEY,
      query,
      search_depth: "advanced",
      topic: "general",
      max_results: 6,
      include_answer: true
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || "A pesquisa de atualidade falhou.");
  const sources = (data.results || []).map((item, index) =>
    (index + 1) + ". " + String(item.title || "Fonte") + " | " + String(item.url || "") + "\n" + String(item.content || "").slice(0, 1200)
  ).join("\n\n");
  return "INFORMAÇÃO RECENTE CONSULTADA NA WEB. Usa-a para responder à pergunta, distingue factos confirmados de incertezas e indica os links das fontes no fim. Não inventes datas nem acontecimentos.\n" +
    String(data.answer || "") + "\n" + sources;
}



function openAiTools() {
  const tools = [
    { type: "web_search" },
    { type: "image_generation" },
    {
      type: "function",
      name: "jarvis_android_action",
      description: "Solicita uma ação local no Android. Nunca executa por si só; a aplicação tem de validar permissões e pedir confirmação ao utilizador.",
      strict: true,
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["open_app", "flashlight_on", "flashlight_off", "volume_up", "volume_down", "get_device_status"]
          },
          app_name: { type: ["string", "null"] }
        },
        required: ["action", "app_name"],
        additionalProperties: false
      }
    }
  ];
  if (process.env.OPENAI_VECTOR_STORE_ID) {
    tools.push({ type: "file_search", vector_store_ids: [process.env.OPENAI_VECTOR_STORE_ID] });
  }
  if (process.env.JARVIS_REMOTE_MCP_URL) {
    const mcp = {
      type: "mcp",
      server_label: String(process.env.JARVIS_REMOTE_MCP_LABEL || "jarvis_tools").slice(0, 64),
      server_url: process.env.JARVIS_REMOTE_MCP_URL,
      require_approval: "always"
    };
    if (process.env.JARVIS_REMOTE_MCP_AUTHORIZATION) {
      mcp.authorization = process.env.JARVIS_REMOTE_MCP_AUTHORIZATION;
    }
    tools.push(mcp);
  }
  return tools;
}

function extractOpenAiOutput(data) {
  const textParts = [];
  const images = [];
  const actions = [];
  for (const item of data.output || []) {
    if (item.type === "message") {
      for (const part of item.content || []) {
        if (part.type === "output_text" && part.text) textParts.push(part.text);
      }
    }
    if (item.type === "image_generation_call" && item.result) {
      images.push({ mimeType: "image/png", base64: item.result });
    }
    if (item.type === "function_call" && item.name === "jarvis_android_action") {
      try {
        actions.push({ callId: item.call_id, ...JSON.parse(item.arguments || "{}"), requiresUserApproval: true });
      } catch {
        console.warn("JARVIS received an invalid Android function-call payload.");
      }
    }
  }
  return { reply: textParts.join("\n").trim(), images, actions };
}

async function callOpenAiResponses({ prompt, history, image }) {
  const input = (history || []).map(item => ({
    role: item.role === "assistant" ? "assistant" : "user",
    content: [{ type: "input_text", text: String(item.content || "").slice(0, 12000) }]
  }));
  const userContent = [];
  if (prompt) userContent.push({ type: "input_text", text: prompt });
  if (image) userContent.push({ type: "input_image", image_url: image });
  input.push({ role: "user", content: userContent });
  const payload = {
    model: String(process.env.OPENAI_MODEL || "gpt-6.3-astra"),
    instructions: "És JARVIS, o assistente pessoal Android de Liedson Frank Cuna. O OpenAI é o cérebro principal. Responde em português quando o utilizador falar português. Sê rigoroso, não inventes resultados nem afirmes que executaste ações. Podes usar pesquisa web, pesquisa nos ficheiros configurados, geração de imagens e ferramentas MCP quando disponíveis. Para ações Android, emite apenas pedidos através de jarvis_android_action; a aplicação deve pedir confirmação e executar localmente. Nunca afirmes que uma ação no telefone foi concluída sem confirmação da aplicação.",
    input,
    tools: openAiTools(),
    store: false
  };
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Authorization": "Bearer " + process.env.OPENAI_API_KEY,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data.error?.message || "A OpenAI Responses API não respondeu.";
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  const parsed = extractOpenAiOutput(data);
  return {
    ...parsed,
    provider: "openai",
    model: payload.model,
    responseId: data.id || null,
    capabilities: {
      responsesApi: true,
      vision: Boolean(image),
      webSearch: true,
      fileSearch: Boolean(process.env.OPENAI_VECTOR_STORE_ID),
      imageGeneration: true,
      functionCalling: true,
      mcp: Boolean(process.env.JARVIS_REMOTE_MCP_URL)
    }
  };
}


const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "POST" && url.pathname.startsWith("/api/") && !allowApiRequest(req)) {
    return send(res, 429, { error: "Muitos pedidos em pouco tempo. Aguarda um minuto e tenta novamente." });
  }

  if (req.method === "GET" && url.pathname === "/api/health") {
    return send(res, 200, {
      ok: true,
      assistant: "JARVIS AI",
      openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
      openaiModel: process.env.OPENAI_MODEL || "gpt-6.3-astra",
      openaiCapabilities: {
        responsesApi: Boolean(process.env.OPENAI_API_KEY),
        webSearch: Boolean(process.env.OPENAI_API_KEY),
        vision: Boolean(process.env.OPENAI_API_KEY),
        imageGeneration: Boolean(process.env.OPENAI_API_KEY),
        functionCalling: Boolean(process.env.OPENAI_API_KEY),
        fileSearch: Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_VECTOR_STORE_ID),
        mcp: Boolean(process.env.OPENAI_API_KEY && process.env.JARVIS_REMOTE_MCP_URL)
      },
      groqConfigured: Boolean(process.env.GROQ_API_KEY),
      elevenLabsConfigured: Boolean(process.env.ELEVENLABS_API_KEY),
      searchConfigured: Boolean(process.env.TAVILY_API_KEY),
      visionConfigured: Boolean(process.env.GROQ_API_KEY && process.env.GROQ_VISION_MODEL)
    });
  }

  if (req.method === "POST" && url.pathname === "/api/chat") {
    if (!process.env.OPENAI_API_KEY && !process.env.GROQ_API_KEY) {
      return send(res, 503, { error: "Configure OPENAI_API_KEY (cérebro principal) ou GROQ_API_KEY (compatibilidade) no servidor." });
    }
    try {
      const body = await readBody(req, 8 * 1024 * 1024);
      const prompt = String(body.message || "").trim().slice(0, 12000);
      if (!prompt && !body.image) return send(res, 400, { error: "Escreva uma mensagem ou anexe uma imagem." });
      if (body.image && (typeof body.image !== "string" || !body.image.startsWith("data:image/"))) {
        return send(res, 400, { error: "Formato de imagem inválido." });
      }

      // OpenAI Responses is the primary brain whenever OPENAI_API_KEY is configured.
      // Groq remains a compatibility fallback only when no OpenAI key is configured.
      if (process.env.OPENAI_API_KEY) {
        try {
          const result = await callOpenAiResponses({
            prompt,
            history: Array.isArray(body.history) ? body.history.slice(-12) : [],
            image: body.image || null
          });
          if (!result.reply && result.actions.length) {
            result.reply = "Tenho uma ação para solicitar no telemóvel. A aplicação precisa de confirmar a permissão antes de a executar.";
          } else if (!result.reply && result.images.length) {
            result.reply = "A imagem foi gerada. A aplicação recebeu o resultado.";
          } else if (!result.reply) {
            result.reply = "Não recebi texto de resposta da OpenAI.";
          }
          return send(res, 200, result);
        } catch (openAiError) {
          console.warn("JARVIS OpenAI Responses:", openAiError.message);
          return send(res, openAiError.status || 502, {
            error: "O cérebro OpenAI não conseguiu concluir o pedido.",
            detail: String(openAiError.message || "").slice(0, 500),
            provider: "openai"
          });
        }
      }

      const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
      let systemPrompt = "És JARVIS, um assistente pessoal de IA útil, rigoroso e cordial. O teu criador é Liedson Frank Cuna. Responde em português quando o utilizador falar português. Sê claro, não inventes capacidades nem afirmes ter executado ações que não executaste. Quando a pergunta depender de informação recente, usa as fontes web fornecidas e indica os respetivos links. Se não houver pesquisa recente disponível, declara essa limitação.";
      const profile = body.profile && typeof body.profile === "object" ? body.profile : {};
      const safeProfile = {
        name: String(profile.name || "").trim().slice(0, 80),
        age: String(profile.age || "").trim().slice(0, 3),
        city: String(profile.city || "").trim().slice(0, 80),
        country: String(profile.country || "").trim().slice(0, 80)
      };
      if (safeProfile.name || safeProfile.age || safeProfile.city || safeProfile.country) {
        systemPrompt += "\n\nPERFIL PESSOAL PARTILHADO PELO UTILIZADOR: " +
          [safeProfile.name && "Nome: " + safeProfile.name, safeProfile.age && "Idade: " + safeProfile.age,
           safeProfile.city && "Cidade: " + safeProfile.city, safeProfile.country && "País: " + safeProfile.country]
          .filter(Boolean).join("; ") +
          ". Usa estes dados apenas quando forem relevantes. Não peças nem reveles dados pessoais sem necessidade. Não inventes outros detalhes.";
      }
      let currentContext = "";
      try { currentContext = await getCurrentContext(prompt); } catch (searchError) { console.warn("JARVIS current affairs search:", searchError.message); }
      if (currentContext) systemPrompt += "\n\n" + currentContext;
      const messages = [{
        role: "system",
        content: systemPrompt
      }, ...history.map(item => ({
        role: item.role === "assistant" ? "assistant" : "user",
        content: String(item.content || "").slice(0, 12000)
      }))];

      if (body.image) {
        if (typeof body.image !== "string" || !body.image.startsWith("data:image/")) {
          return send(res, 400, { error: "Formato de imagem inválido." });
        }
        const model = process.env.GROQ_VISION_MODEL;
        if (!model) return send(res, 400, { error: "Configure GROQ_VISION_MODEL no servidor para ativar análise de imagens." });
        messages.push({ role: "user", content: [
          { type: "text", text: prompt || "Analisa esta imagem e descreve o que consegues observar." },
          { type: "image_url", image_url: { url: body.image } }
        ]});
        const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { "Authorization": "Bearer " + process.env.GROQ_API_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ model, messages, temperature: 0.5, max_tokens: 900 })
        });
        const data = await response.json();
        if (!response.ok) return send(res, response.status, { error: data.error?.message || "Falha na análise da imagem." });
        return send(res, 200, { reply: data.choices?.[0]?.message?.content || "Não consegui analisar a imagem." });
      }

      messages.push({ role: "user", content: prompt });
      if (!process.env.GROQ_API_KEY) return send(res, 503, { error: "O cérebro JARVIS precisa da variável GROQ_API_KEY no Render." });
      // Se a variável GROQ_MODEL estiver antiga/desativada, tenta automaticamente o modelo atual.
      const configuredModel = String(process.env.GROQ_MODEL || "qwen/qwen3.8-27b").trim();
      const modelCandidates = [...new Set([configuredModel, "qwen/qwen3.8-27b", "openai/gpt-oss-120b"])];
      let lastGroqError = null;
      for (const model of modelCandidates) {
        const groqResponse = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { "Authorization": "Bearer " + process.env.GROQ_API_KEY, "Content-Type": "application/json" },
          body: JSON.stringify({ model, messages, temperature: 0.6, max_tokens: 700 })
        });
        const groqData = await groqResponse.json().catch(() => ({}));
        if (groqResponse.ok) {
          const reply = groqData.choices?.[0]?.message?.content || "Não recebi uma resposta.";
          console.log("JARVIS chat provider: Groq / " + model);
          return send(res, 200, { reply, provider: "groq", model });
        }
        lastGroqError = groqData.error?.message || "Falha na ligação ao Groq.";
        console.warn("JARVIS Groq model " + model + ": " + lastGroqError);
        if (![400, 404].includes(groqResponse.status)) {
          return send(res, groqResponse.status, { error: lastGroqError });
        }
      }
      return send(res, 502, { error: "Nenhum modelo Groq configurado respondeu. Último erro: " + String(lastGroqError || "desconhecido").slice(0, 300) });
    } catch (error) {
      return send(res, 500, { error: error.message || "Erro interno do JARVIS." });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/transcribe") {
    if (!process.env.GROQ_API_KEY) return send(res, 503, { error: "A transcrição online precisa de GROQ_API_KEY no servidor." });
    try {
      const body = await readBody(req, 8 * 1024 * 1024);
      const audioData = String(body.audio || "");
      const match = audioData.match(/^data:(audio\/[a-zA-Z0-9.+-]+)(?:;[^;,]+)*;base64,([A-Za-z0-9+/=]+)$/);
      if (!match) return send(res, 400, { error: "Formato de áudio inválido." });
      const buffer = Buffer.from(match[2], "base64");
      if (!buffer.length || buffer.length > 5 * 1024 * 1024) return send(res, 413, { error: "O áudio está vazio ou excede 5 MB." });
      const ext = match[1].includes("mp4") ? "mp4" : match[1].includes("ogg") ? "ogg" : "webm";
      const form = new FormData();
      form.append("file", new Blob([buffer], { type: match[1] }), "jarvis-audio." + ext);
      form.append("model", process.env.GROQ_STT_MODEL || "whisper-large-v3-turbo");
      form.append("language", "pt");
      form.append("prompt", "Português de Moçambique. Nomes e comandos: Liedson, JARVIS, YouTube, WhatsApp, Gmail.");
      form.append("response_format", "json");
      const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: { "Authorization": "Bearer " + process.env.GROQ_API_KEY },
        body: form
      });
      const data = await response.json();
      if (!response.ok) return send(res, response.status, { error: data.error?.message || "O serviço Groq não conseguiu transcrever o áudio." });
      return send(res, 200, { text: data.text || "", provider: "groq-whisper" });
    } catch (error) {
      console.warn("JARVIS audio transcription:", error.message);
      return send(res, 502, { error: "Falha ao contactar a transcrição online. Verifica a Internet." });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/tts") {
    if (!process.env.ELEVENLABS_API_KEY) {
      return send(res, 503, { error: "ElevenLabs ainda não está configurado no servidor." });
    }
    try {
      const body = await readBody(req, 12000);
      const text = String(body.text || "").trim();
      if (!text) return send(res, 400, { error: "Texto vazio para sintetizar." });
      if (text.length > 700) return send(res, 413, { error: "Resposta demasiado longa para a voz. O limite é 700 caracteres." });

      const voiceId = process.env.ELEVENLABS_VOICE_ID || "aLFUti4k8YKvtQGXv0UO";
      const modelId = process.env.ELEVENLABS_MODEL_ID || "eleven_multilingual_v2";
      const cacheKey = createHash("sha256").update(voiceId + "|" + modelId + "|" + text).digest("hex");
      const cached = elevenLabsAudioCache.get(cacheKey);
      if (cached) {
        console.log("JARVIS ElevenLabs: áudio reutilizado da cache (" + text.length + " caracteres).");
        return send(res, 200, { audio: cached, format: "audio/mpeg", provider: "elevenlabs", cached: true });
      }

      // Pedidos iguais em simultâneo partilham a mesma geração, evitando créditos duplicados.
      if (elevenLabsInFlight) {
        if (elevenLabsInFlight.key === cacheKey) {
          const audio = await elevenLabsInFlight.promise;
          return send(res, 200, { audio, format: "audio/mpeg", provider: "elevenlabs", cached: true });
        }
        res.setHeader("Retry-After", "3");
        return send(res, 429, { error: "O JARVIS já está a gerar outra resposta de voz. Aguarda alguns segundos." });
      }

      const today = new Date().toISOString().slice(0, 10);
      if (elevenLabsUsage.day !== today) elevenLabsUsage = { day: today, characters: 0, requests: 0 };
      const dailyLimit = Math.max(1, Number(process.env.ELEVENLABS_DAILY_CHAR_LIMIT || 500));
      if (elevenLabsUsage.characters + text.length > dailyLimit) {
        return send(res, 429, { error: "O limite diário de voz do JARVIS foi atingido (" + elevenLabsUsage.characters + "/" + dailyLimit + " caracteres). A utilização volta a estar disponível amanhã." });
      }

      const generation = (async () => {
        const response = await fetch("https://api.elevenlabs.io/v1/text-to-speech/" + encodeURIComponent(voiceId) + "?output_format=mp3_44100_128", {
          method: "POST",
          headers: {
            "xi-api-key": process.env.ELEVENLABS_API_KEY,
            "Content-Type": "application/json",
            "Accept": "audio/mpeg"
          },
          body: JSON.stringify({
            text,
            model_id: modelId,
            voice_settings: { stability: 0.48, similarity_boost: 0.78, style: 0.25, use_speaker_boost: true }
          })
        });
        if (!response.ok) {
          const detail = (await response.text()).slice(0, 1000);
          console.warn("JARVIS ElevenLabs TTS:", response.status, detail);
          const error = new Error(response.status === 429
            ? "O ElevenLabs recusou o pedido por limite da conta ou de velocidade."
            : response.status === 401 || response.status === 403
              ? "A chave ou a permissão ElevenLabs não é válida."
              : "ElevenLabs não conseguiu gerar a voz neste momento.");
          error.status = response.status;
          throw error;
        }
        const audio = Buffer.from(await response.arrayBuffer()).toString("base64");
        elevenLabsAudioCache.set(cacheKey, audio);
        if (elevenLabsAudioCache.size > 300) elevenLabsAudioCache.delete(elevenLabsAudioCache.keys().next().value);
        elevenLabsUsage.characters += text.length;
        elevenLabsUsage.requests += 1;
        console.log("JARVIS ElevenLabs usage today: " + elevenLabsUsage.characters + "/" + dailyLimit + " characters; requests=" + elevenLabsUsage.requests);
        return audio;
      })();
      elevenLabsInFlight = { key: cacheKey, promise: generation };
      try {
        const audio = await generation;
        return send(res, 200, { audio, format: "audio/mpeg", provider: "elevenlabs", cached: false });
      } catch (error) {
        return send(res, error.status || 502, { error: error.message || "Falha ao gerar voz." });
      } finally {
        elevenLabsInFlight = null;
      }
    } catch (error) {
      console.warn("JARVIS ElevenLabs TTS:", error.message);
      return send(res, 502, { error: "Falha ao contactar o serviço de voz ElevenLabs." });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/voice-search") {
    if (!process.env.TAVILY_API_KEY) return send(res, 503, { result: "A pesquisa atual está indisponível neste momento." });
    try {
      const body = await readBody(req, 100000);
      const query = String(body.query || body.parameters?.query || "").trim().slice(0, 500);
      if (!query) return send(res, 400, { result: "Não recebi a pergunta para pesquisar." });
      const response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          api_key: process.env.TAVILY_API_KEY,
          query,
          search_depth: "advanced",
          topic: "news",
          max_results: 6,
          include_answer: true,
          days: 7
        })
      });
      const data = await response.json();
      if (!response.ok) return send(res, 502, { result: "O serviço de pesquisa não respondeu corretamente." });
      const sources = (data.results || []).map((item, index) =>
        (index + 1) + ". " + String(item.title || "Fonte") + " — " + String(item.url || "") + ". " + String(item.content || "").slice(0, 700)
      ).join("\n\n");
      return send(res, 200, { result: [data.answer || "Encontrei fontes recentes.", sources].filter(Boolean).join("\n\nFontes:\n") });
    } catch (error) {
      console.warn("JARVIS voice search:", error.message);
      return send(res, 500, { result: "Não consegui consultar as notícias agora. Tenta novamente." });
    }
  }

  if (req.method === "POST" && url.pathname === "/api/search") {
    if (!process.env.TAVILY_API_KEY) return send(res, 503, { error: "Pesquisa web não configurada. Adicione TAVILY_API_KEY ao servidor." });
    try {
      const body = await readBody(req, 100000);
      const query = String(body.query || "").trim().slice(0, 500);
      if (!query) return send(res, 400, { error: "Escreva o que pretende pesquisar." });
      const response = await fetch("https://api.tavily.com/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: process.env.TAVILY_API_KEY, query, search_depth: "basic", max_results: 5, include_answer: true })
      });
      const data = await response.json();
      if (!response.ok) return send(res, response.status, { error: data.message || "Falha na pesquisa." });
      return send(res, 200, {
        answer: data.answer || "",
        results: (data.results || []).map(item => ({ title: item.title, url: item.url, content: item.content }))
      });
    } catch (error) {
      return send(res, 500, { error: error.message || "Erro na pesquisa." });
    }
  }



  if (req.method === "POST" && url.pathname === "/api/files/ingest") {
    if (!process.env.OPENAI_API_KEY) return send(res, 503, { error: "OpenAI não está configurada no servidor." });
    if (!process.env.OPENAI_VECTOR_STORE_ID) return send(res, 503, { error: "Configure OPENAI_VECTOR_STORE_ID para ativar a pesquisa de documentos." });
    try {
      const body = await readBody(req, 22 * 1024 * 1024);
      const filename = String(body.filename || "documento.pdf").replace(/[\\/\r\n]/g, "_").slice(0, 120);
      const match = filename.toLowerCase().match(/\.(pdf|txt|md|docx|csv)$/);
      if (!match) return send(res, 400, { error: "Formato não suportado. Usa PDF, TXT, MD, DOCX ou CSV." });
      const encoded = String(body.fileBase64 || "").replace(/^data:[^;]+;base64,/, "");
      if (!encoded || encoded.length > 20 * 1024 * 1024 || !/^[A-Za-z0-9+/=]+$/.test(encoded)) {
        return send(res, 413, { error: "Ficheiro vazio, inválido ou demasiado grande." });
      }
      const bytes = Buffer.from(encoded, "base64");
      if (!bytes.length || bytes.length > 15 * 1024 * 1024) return send(res, 413, { error: "O limite por documento é 15 MB." });
      const mime = match[1] === "pdf" ? "application/pdf" :
        match[1] === "docx" ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" :
        match[1] === "csv" ? "text/csv" : "text/plain";
      const form = new FormData();
      form.append("purpose", "assistants");
      form.append("file", new Blob([bytes], { type: mime }), filename);
      const upload = await fetch("https://api.openai.com/v1/files", {
        method: "POST",
        headers: { "Authorization": "Bearer " + process.env.OPENAI_API_KEY },
        body: form
      });
      const uploaded = await upload.json().catch(() => ({}));
      if (!upload.ok) return send(res, upload.status, { error: uploaded.error?.message || "Falha ao enviar o documento para OpenAI." });
      const attach = await fetch("https://api.openai.com/v1/vector_stores/" +
        encodeURIComponent(process.env.OPENAI_VECTOR_STORE_ID) + "/files", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + process.env.OPENAI_API_KEY,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ file_id: uploaded.id })
      });
      const attached = await attach.json().catch(() => ({}));
      if (!attach.ok) return send(res, attach.status, {
        error: attached.error?.message || "O ficheiro foi carregado, mas não foi possível adicioná-lo ao índice de pesquisa.",
        fileId: uploaded.id
      });
      return send(res, 202, {
        accepted: true,
        filename,
        fileId: uploaded.id,
        vectorStoreFileId: attached.id,
        status: attached.status || "in_progress",
        message: "Documento enviado. A indexação pode demorar alguns instantes."
      });
    } catch (error) {
      return send(res, 500, { error: error.message || "Falha ao processar o documento." });
    }
  }

  if (req.method === "GET") {
    const requested = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    const file = path.resolve(ROOT, requested);
    if (!file.startsWith(ROOT + path.sep)) return send(res, 403, { error: "Acesso negado." });
    fs.readFile(file, (error, content) => {
      if (error) return send(res, 404, "Página não encontrada.", "text/plain; charset=utf-8");
      send(res, 200, content, MIME[path.extname(file)] || "application/octet-stream");
    });
    return;
  }

  return send(res, 404, { error: "Rota não encontrada." });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("JARVIS AI online na porta " + PORT);
});