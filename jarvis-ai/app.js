import { Conversation } from "https://cdn.jsdelivr.net/npm/@elevenlabs/client@0.6.2/+esm";

const $ = id => document.getElementById(id);
const messagesEl = $("messages");
const form = $("chatForm");
const promptEl = $("prompt");
const orb = $("jarvisOrb");
const AGENT_ID = "agent_5201m95k4hjeekxamg35ygxnhqzj";
let history = [];
let voiceSession = null;
let busy = false;

try { history = JSON.parse(localStorage.getItem("jarvis-history") || "[]"); } catch { history = []; }
function saveHistory() {
  try { localStorage.setItem("jarvis-history", JSON.stringify(history.slice(-60))); } catch {}
}
function setStatus(label, online = false) {
  const el = $("status");
  el.innerHTML = "<i></i> " + label;
  el.classList.toggle("online", online);
}
function setVoiceState(state, label) {
  orb.classList.remove("connecting", "listening", "speaking");
  if (state) orb.classList.add(state);
  $("voiceLabel").textContent = label;
  $("voiceDot").classList.toggle("active", Boolean(state));
  const captions = {
    connecting: "A preparar a ligação segura de voz…",
    listening: "Estou a ouvir. Podes falar naturalmente.",
    speaking: "Estou a responder. Podes interromper-me.",
    idle: "Toca no núcleo para iniciar uma conversa."
  };
  $("orbCaption").textContent = captions[state] || captions.idle;
}
function addBubble(role, content, persist = true) {
  const text = String(content || "").trim();
  if (!text) return;
  const item = document.createElement("article");
  item.className = "bubble " + role;
  const name = document.createElement("b");
  name.textContent = role === "assistant" ? "JARVIS" : "TU";
  const p = document.createElement("p");
  p.textContent = text;
  item.append(name, p);
  messagesEl.append(item);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  if (persist) {
    history.push({ role, content: text });
    history = history.slice(-60);
    saveHistory();
  }
}
function renderHistory() {
  messagesEl.innerHTML = "";
  if (!history.length) {
    addBubble("assistant", "Olá, Liedson. Estou pronto para conversar contigo. Toca no núcleo azul para começares a falar ou escreve uma mensagem abaixo.", false);
    return;
  }
  history.forEach(item => addBubble(item.role === "assistant" ? "assistant" : "user", item.content, false));
}
async function startVoice() {
  if (voiceSession) {
    const current = voiceSession;
    voiceSession = null;
    setVoiceState("", "A terminar conversa…");
    try { await current.endSession(); } catch {}
    setVoiceState("", "VOZ EM ESPERA");
    setStatus("Pronto", true);
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    addBubble("assistant", "Este navegador não disponibiliza acesso ao microfone. Abre o JARVIS num navegador atualizado e permite o acesso ao microfone.");
    return;
  }
  try {
    setVoiceState("connecting", "A LIGAR VOZ…");
    setStatus("A ligar voz");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    voiceSession = await Conversation.startSession({
      agentId: AGENT_ID,
      connectionType: "webrtc",
      onConnect: () => {
        setVoiceState("listening", "A OUVIR-TE");
        setStatus("Voz ligada", true);
      },
      onDisconnect: () => {
        voiceSession = null;
        setVoiceState("", "VOZ EM ESPERA");
        setStatus("Pronto", true);
      },
      onMessage: event => {
        const source = event?.source || event?.role || "ai";
        const message = event?.message || event?.text || event?.content || "";
        const role = source === "user" ? "user" : "assistant";
        if (typeof message === "string" && message.trim()) addBubble(role, message);
      },
      onModeChange: event => {
        const mode = event?.mode || "";
        if (mode === "speaking") setVoiceState("speaking", "JARVIS A FALAR");
        else if (mode === "listening") setVoiceState("listening", "A OUVIR-TE");
      },
      onError: error => {
        console.error("JARVIS voice error", error);
        setVoiceState("", "ERRO NA LIGAÇÃO DE VOZ");
        setStatus("Voz indisponível");
      }
    });
  } catch (error) {
    console.error(error);
    voiceSession = null;
    setVoiceState("", "VOZ EM ESPERA");
    setStatus("Verificar microfone");
    const message = error?.message || "Não foi possível iniciar a conversa por voz.";
    addBubble("assistant", "Não consegui iniciar a voz: " + message + ". Confirma a permissão do microfone e tenta novamente.");
  }
}
orb.addEventListener("click", startVoice);

async function sendText(message) {
  const prompt = message.trim();
  if (busy || !prompt) return;
  const prior = history.slice(-12);
  addBubble("user", prompt);
  promptEl.value = "";
  busy = true;
  const waiting = document.createElement("article");
  waiting.className = "bubble assistant";
  waiting.innerHTML = "<b>JARVIS</b><p>A pensar…</p>";
  messagesEl.append(waiting);
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: prompt, history: prior })
    });
    const data = await response.json();
    waiting.remove();
    if (!response.ok) throw new Error(data.error || "Não foi possível obter resposta.");
    addBubble("assistant", data.reply || "Não recebi uma resposta.");
  } catch (error) {
    waiting.remove();
    addBubble("assistant", "Não consegui concluir: " + (error.message || "erro de ligação."));
  } finally { busy = false; }
}
form.addEventListener("submit", event => {
  event.preventDefault();
  sendText(promptEl.value);
});
promptEl.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    form.requestSubmit();
  }
});
$("clearBtn").addEventListener("click", () => {
  if (!confirm("Queres apagar o histórico desta conversa neste dispositivo?")) return;
  history = [];
  saveHistory();
  renderHistory();
});
async function healthCheck() {
  try {
    const response = await fetch("/api/health");
    const data = await response.json();
    setStatus(data.groqConfigured ? "Sistema online" : "Cérebro por configurar", data.groqConfigured);
  } catch { setStatus("Servidor indisponível"); }
}
renderHistory();
healthCheck();
