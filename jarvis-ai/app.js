const $ = id => document.getElementById(id);
const messagesEl = $("messages");
const form = $("chatForm");
const promptEl = $("prompt");
const imageInput = $("imageInput");
const attachment = $("attachment");
let history = [];
let imageData = "";
let speakEnabled = true;
let busy = false;

try { history = JSON.parse(localStorage.getItem("jarvis-history") || "[]"); } catch {}
function save() { localStorage.setItem("jarvis-history", JSON.stringify(history.slice(-40))); }
function addBubble(role, content) {
  const item = document.createElement("article");
  item.className = "bubble " + role;
  const name = document.createElement("b");
  name.textContent = role === "assistant" ? "JARVIS" : "TU";
  const p = document.createElement("p");
  p.textContent = content;
  item.append(name, p);
  messagesEl.append(item);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}
function renderHistory() {
  messagesEl.innerHTML = "";
  if (!history.length) addBubble("assistant", "Olá, Liedson. Sou o teu assistente. Podes escrever ou usar o microfone para falar comigo.");
  history.forEach(m => addBubble(m.role, m.content));
}
function setStatus(text, online) {
  const el = $("status");
  el.textContent = text;
  el.classList.toggle("online", Boolean(online));
}
async function checkHealth() {
  try {
    const r = await fetch("/api/health");
    const d = await r.json();
    setStatus(d.groqConfigured ? "Cérebro ligado" : "Configurar Groq", d.groqConfigured);
  } catch { setStatus("Servidor indisponível", false); }
}
function speak(text) {
  if (!speakEnabled || !("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "pt-PT";
  utterance.rate = 1;
  speechSynthesis.speak(utterance);
}
function setBusy(value) {
  busy = value;
  $("mic").disabled = value;
  document.querySelector(".send").disabled = value;
  document.querySelector(".send").textContent = value ? "…" : "➤";
}
async function sendMessage(message) {
  if (busy || (!message.trim() && !imageData)) return;
  const attachedImage = imageData;
  const visible = message.trim() || (attachedImage ? "Analisa a imagem que anexei." : "");
  addBubble("user", visible + (attachedImage ? " [imagem anexada]" : ""));
  promptEl.value = "";
  imageData = "";
  attachment.hidden = true;
  const prior = history.slice(-12);
  setBusy(true);
  const waiting = document.createElement("article");
  waiting.className = "bubble assistant";
  waiting.textContent = "JARVIS está a pensar…";
  messagesEl.append(waiting);
  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, history: prior, image: attachedImage || undefined })
    });
    const data = await response.json();
    waiting.remove();
    if (!response.ok) throw new Error(data.error || "Não foi possível obter resposta.");
    const reply = String(data.reply || "Sem resposta.");
    history.push({ role: "user", content: visible });
    history.push({ role: "assistant", content: reply });
    history = history.slice(-40);
    save();
    addBubble("assistant", reply);
    speak(reply);
  } catch (error) {
    waiting.remove();
    addBubble("assistant", "Não consegui concluir: " + error.message);
  } finally { setBusy(false); }
}
form.addEventListener("submit", e => { e.preventDefault(); sendMessage(promptEl.value); });
promptEl.addEventListener("keydown", e => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
});
imageInput.addEventListener("change", () => {
  const file = imageInput.files?.[0];
  if (!file) return;
  if (file.size > 3 * 1024 * 1024) { alert("Escolhe uma imagem com menos de 3 MB."); imageInput.value = ""; return; }
  const reader = new FileReader();
  reader.onload = () => {
    imageData = String(reader.result);
    attachment.hidden = false;
    attachment.textContent = "Imagem pronta: " + file.name;
    const remove = document.createElement("button");
    remove.textContent = "Remover";
    remove.type = "button";
    remove.onclick = () => { imageData = ""; attachment.hidden = true; imageInput.value = ""; };
    attachment.append(remove);
  };
  reader.readAsDataURL(file);
});
$("mic").addEventListener("click", () => {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) { addBubble("assistant", "O reconhecimento de voz não está disponível neste navegador. Experimenta o Chrome no Android."); return; }
  const recognition = new SpeechRecognition();
  recognition.lang = "pt-PT";
  recognition.interimResults = false;
  recognition.onresult = e => { promptEl.value = e.results[0][0].transcript; form.requestSubmit(); };
  recognition.onerror = () => addBubble("assistant", "Não consegui ouvir. Verifica a permissão do microfone.");
  recognition.start();
});
$("speakToggle").addEventListener("click", () => {
  speakEnabled = !speakEnabled;
  $("voiceState").textContent = speakEnabled ? "Voz ativada" : "Voz desativada";
  if (!speakEnabled && "speechSynthesis" in window) speechSynthesis.cancel();
});
$("clearBtn").addEventListener("click", () => {
  if (!confirm("Queres apagar o histórico desta conversa neste dispositivo?")) return;
  history = [];
  save();
  renderHistory();
});
$("searchBtn").addEventListener("click", async () => {
  const query = prompt("O que queres pesquisar na Internet?");
  if (!query?.trim()) return;
  addBubble("user", "Pesquisar: " + query);
  try {
    const r = await fetch("/api/search", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({query}) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Pesquisa indisponível.");
    const summary = [d.answer, ...(d.results || []).map(x => x.title + "\n" + x.url + "\n" + x.content)].filter(Boolean).join("\n\n");
    addBubble("assistant", summary || "Não encontrei resultados.");
  } catch (e) { addBubble("assistant", e.message); }
});
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
renderHistory();
checkHealth();