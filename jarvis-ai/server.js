const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
// OpenAI usage guard: conservative per-process daily cap. Set account hard limits in OpenAI billing too.
const OPENAI_MAX_OUTPUT_TOKENS = 300;
const OPENAI_DAILY_REQUEST_LIMIT = Math.min(20, Math.max(1, Number(process.env.OPENAI_DAILY_REQUEST_LIMIT || 8)));
let openaiUsageDay = new Date().toISOString().slice(0, 10);
let openaiRequestsToday = 0;

function canUseOpenAI() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== openaiUsageDay) { openaiUsageDay = today; openaiRequestsToday = 0; }
  return Boolean(process.env.OPENAI_API_KEY) && openaiRequestsToday < OPENAI_DAILY_REQUEST_LIMIT;
}

async function callOpenAI(messages) {
  if (!canUseOpenAI()) throw new Error("Limite diário económico do OpenAI atingido ou chave não configurada.");
  openaiRequestsToday += 1;
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Authorization": "Bearer " + process.env.OPENAI_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      messages,
      temperature: 0.5,
      max_tokens: OPENAI_MAX_OUTPUT_TOKENS
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "Falha na ligação ao OpenAI.");
  return data.choices?.[0]?.message?.content || "Não recebi uma resposta.";
}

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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");

  if (req.method === "POST" && url.pathname.startsWith("/api/") && !allowApiRequest(req)) {
    return send(res, 429, { error: "Muitos pedidos em pouco tempo. Aguarda um minuto e tenta novamente." });
  }

  if (req.method === "GET" && url.pathname === "/api/health") {
    return send(res, 200, {
      ok: true,
      assistant: "JARVIS AI",
      groqConfigured: Boolean(process.env.GROQ_API_KEY),
      elevenLabsConfigured: Boolean(process.env.ELEVENLABS_API_KEY),
      searchConfigured: Boolean(process.env.TAVILY_API_KEY),
      openaiConfigured: Boolean(process.env.OPENAI_API_KEY),
      openaiRequestsRemaining: Math.max(0, OPENAI_DAILY_REQUEST_LIMIT - openaiRequestsToday),
      openaiMaxOutputTokens: OPENAI_MAX_OUTPUT_TOKENS,
      visionConfigured: Boolean(process.env.GROQ_API_KEY && process.env.GROQ_VISION_MODEL)
    });
  }

  if (req.method === "POST" && url.pathname === "/api/chat") {
    if (!process.env.GROQ_API_KEY) {
      return send(res, 503, { error: "O cérebro IA ainda não está ligado. Configure GROQ_API_KEY no servidor." });
    }
    try {
      const body = await readBody(req, 8 * 1024 * 1024);
      const prompt = String(body.message || "").trim().slice(0, 12000);
      if (!prompt && !body.image) return send(res, 400, { error: "Escreva uma mensagem ou anexe uma imagem." });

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
      // Prefer OpenAI only while its conservative daily cap permits; otherwise use existing Groq.
      if (canUseOpenAI()) {
        try {
          const reply = await callOpenAI(messages);
          return send(res, 200, { reply, provider: "openai", usage: { maxOutputTokens: OPENAI_MAX_OUTPUT_TOKENS, requestsRemaining: Math.max(0, OPENAI_DAILY_REQUEST_LIMIT - openaiRequestsToday) } });
        } catch (openaiError) {
          console.warn("JARVIS OpenAI fallback:", openaiError.message);
        }
      }
      if (!process.env.GROQ_API_KEY) return send(res, 503, { error: "OpenAI indisponível ou limite diário atingido e Groq não configurado." });
      const groqResponse = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Authorization": "Bearer " + process.env.GROQ_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: process.env.GROQ_MODEL || "qwen/qwen3.8-27b",
          messages,
          temperature: 0.6,
          max_tokens: 700
        })
      });
      const groqData = await groqResponse.json();
      if (!groqResponse.ok) return send(res, groqResponse.status, { error: groqData.error?.message || "Falha na ligação ao Groq." });
      return send(res, 200, { reply: groqData.choices?.[0]?.message?.content || "Não recebi uma resposta.", provider: "groq" });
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
      const body = await readBody(req, 20000);
      const text = String(body.text || "").trim().slice(0, 2500);
      if (!text) return send(res, 400, { error: "Texto vazio para sintetizar." });
      const voiceId = process.env.ELEVENLABS_VOICE_ID || "aLFUti4k8YKvtQGXv0UO";
      const modelId = process.env.ELEVENLABS_MODEL_ID || "eleven_multilingual_v2";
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
        return send(res, response.status, { error: response.status === 401 || response.status === 403
          ? "A chave ou a permissão ElevenLabs não é válida."
          : response.status === 429
            ? "O limite de utilização do ElevenLabs foi atingido."
            : "ElevenLabs não conseguiu gerar a voz neste momento." });
      }
      const audio = Buffer.from(await response.arrayBuffer()).toString("base64");
      return send(res, 200, { audio, format: "audio/mpeg", provider: "elevenlabs" });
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