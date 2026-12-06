const $ = id => document.getElementById(id);
const messagesEl = $("messages");
const form = $("chatForm");
const promptEl = $("prompt");
const imageInput = $("imageInput");
const attachment = $("attachment");
const orb = $("jarvisOrb");
let history = [];
let imageData = "";
let speakEnabled = false;
let busy = false;

try { history = JSON.parse(localStorage.getItem("jarvis-history") || "[]"); } catch {}
function save() { localStorage.setItem("jarvis-history", JSON.stringify(history.slice(-40))); }
function setOrbState(state) {
  orb.classList.remove("thinking","listening","speaking","happy");
  if (state) orb.classList.add(state);
  const captions = {thinking:"Estou a pensar...",listening:"Estou a ouvir-te...",speaking:"Estou a falar contigo.",happy:"Gosto de conversar contigo."};
  $("orbCaption").textContent = captions[state] || "Estou aqui. Fala comigo e vamos descobrir coisas novas.";
}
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
  if (!history.length) addBubble("assistant", "Olá, Liedson! Posso ajudar com perguntas, explicações, matemática, tecnologia, programação e muito mais. Para falares comigo por voz, abre a conversa ElevenLabs no canto inferior.");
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
  utterance.onstart = () => setOrbState("speaking");
  utterance.onend = () => setOrbState("happy");
  speechSynthesis.speak(utterance);
}
function setBusy(value) {
  busy = value;
  $("mic").disabled = value;
  document.querySelector(".send").disabled = value;
  document.querySelector(".send").textContent = value ? "…" : "➤";
  if (value) setOrbState("thinking");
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
    if (!speakEnabled) setOrbState("happy");
  } catch (error) {
    waiting.remove();
    addBubble("assistant", "Não consegui concluir: " + error.message);
    setOrbState("");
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
  if (!SpeechRecognition) { addBubble("assistant", "Para conversa por voz natural, usa o botão ElevenLabs no canto inferior. O ditado deste navegador não está disponível."); return; }
  const recognition = new SpeechRecognition();
  recognition.lang = "pt-PT";
  recognition.interimResults = false;
  recognition.onstart = () => setOrbState("listening");
  recognition.onresult = e => { promptEl.value = e.results[0][0].transcript; setOrbState(""); form.requestSubmit(); };
  recognition.onerror = () => { addBubble("assistant", "Não consegui ouvir. Verifica a permissão do microfone."); setOrbState(""); };
  recognition.onend = () => { if (!busy) setOrbState(""); };
  recognition.start();
});
$("speakToggle").addEventListener("click", () => {
  speakEnabled = !speakEnabled;
  $("voiceState").textContent = speakEnabled ? "Ativada neste dispositivo" : "Usa ElevenLabs para voz natural";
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
  setOrbState("thinking");
  try {
    const r = await fetch("/api/search", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({query}) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Pesquisa indisponível.");
    const summary = [d.answer, ...(d.results || []).map(x => x.title + "\n" + x.url + "\n" + x.content)].filter(Boolean).join("\n\n");
    addBubble("assistant", summary || "Não encontrei resultados.");
    setOrbState("happy");
  } catch (e) { addBubble("assistant", e.message); setOrbState(""); }
});
let blinkTimer;
function blink() {
  orb.classList.add("blink");
  setTimeout(() => orb.classList.remove("blink"), 150);
  blinkTimer = setTimeout(blink, 2600 + Math.random() * 3200);
}
blinkTimer = setTimeout(blink, 1800);
document.addEventListener("pointermove", event => {
  const rect = orb.getBoundingClientRect();
  const x = Math.max(-4, Math.min(4, (event.clientX - (rect.left + rect.width/2)) / 18));
  const y = Math.max(-3, Math.min(3, (event.clientY - (rect.top + rect.height/2)) / 22));
  orb.style.setProperty("--look-x", x + "px");
  orb.style.setProperty("--look-y", y + "px");
});
orb.addEventListener("click", () => {
  orb.classList.add("happy");
  setTimeout(() => orb.classList.remove("happy"), 900);
});
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
renderHistory();
checkHealth();
