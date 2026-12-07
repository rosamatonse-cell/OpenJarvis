const $=id=>document.getElementById(id),messagesEl=$("messages"),form=$("chatForm"),promptEl=$("prompt"),orb=$("jarvisOrb");
let history=[],voiceSession=false,busy=false,audioContext=null,pendingVoiceRestart=false;
let profileData={name:"",birthDate:"",age:"",neighborhood:"",city:"",country:""};
try{profileData={...profileData,...JSON.parse(localStorage.getItem("jarvis-profile-v1")||"{}")}}catch{}
function profileForAI(){return {name:String(profileData.name||"").slice(0,80),age:String(profileData.age||"").slice(0,3),city:String(profileData.city||"").slice(0,80),country:String(profileData.country||"").slice(0,80)}}
try{history=JSON.parse(localStorage.getItem("jarvis-history")||"[]");if(!Array.isArray(history))history=[]}catch{history=[]}
function saveHistory(){try{localStorage.setItem("jarvis-history",JSON.stringify(history.slice(-60)))}catch{}}
function setStatus(label,online=false){const el=$("status");el.innerHTML='<span class="state-light"></span><span>'+label+"</span>";el.classList.toggle("offline",!online)}
function setVoiceState(state,label){orb.classList.remove("connecting","listening","speaking");if(state)orb.classList.add(state);$("voiceLabel").textContent=label;$("voiceDot").classList.toggle("active",!!state);const captions={connecting:"A estabelecer ligação segura…",listening:"Estou a ouvir-te. Podes falar naturalmente.",speaking:"Estou a responder. Podes interromper-me.",idle:"Olá, Liedson. Toca no núcleo para falar comigo."};$("orbCaption").textContent=captions[state]||captions.idle}
function addBubble(role,content,persist=true){const value=String(content||"").trim();if(!value)return;const item=document.createElement("article");item.className="message "+role;const avatar=document.createElement("span");avatar.className="message-avatar";avatar.textContent=role==="assistant"?"J":"L";const body=document.createElement("div");body.className="message-content";const author=document.createElement("span");author.className="message-author";author.textContent=role==="assistant"?"JARVIS":"TU";const p=document.createElement("p");p.textContent=value;body.append(author,p);item.append(avatar,body);messagesEl.append(item);messagesEl.scrollTop=messagesEl.scrollHeight;if(persist){history.push({role,content:value});history=history.slice(-60);saveHistory()}}
function renderHistory(){messagesEl.innerHTML="";if(!history.length){addBubble("assistant","Olá, Liedson. Estou aqui. Podemos conversar sobre qualquer assunto.",false);return}history.forEach(x=>addBubble(x.role==="assistant"?"assistant":"user",x.content,false))}
async function speakText(text){
 const value=String(text||"").trim();if(!value)return;
 if(window.JarvisAndroid&&window.JarvisAndroid.isAvailable()&&voiceSession){
  try{window.JarvisAndroid.stopListening()}catch{}
 }
 setVoiceState("speaking","JARVIS A FALAR · ELEVENLABS");
 try{
  const response=await fetch("/api/tts",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:value})});
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||"ElevenLabs indisponível.");
  const audio=new Audio("data:audio/mpeg;base64,"+data.audio);
  audio.volume=1;
  const finished=new Promise((resolve,reject)=>{audio.onended=resolve;audio.onerror=()=>reject(new Error("Não foi possível reproduzir o áudio ElevenLabs."))});
  await audio.play();
  await finished;
  return;
 }catch(error){
  console.warn("JARVIS ElevenLabs voice:",error);
  if(window.JarvisAndroid&&window.JarvisAndroid.isAvailable()){
   setVoiceState("speaking","VOZ DE RESERVA · SHERPA ONNX");
   window.JarvisAndroid.speak(value);
  }else{
   setVoiceState("","ELEVENLABS INDISPONÍVEL");
   addBubble("assistant","A voz ElevenLabs não está disponível: "+(error.message||"erro de ligação")+".");
  }
 }
}
function resumeNativeListening(){
 if(!voiceSession||busy||!window.JarvisAndroid||!window.JarvisAndroid.isAvailable())return;
 setTimeout(()=>{if(voiceSession&&!busy)window.JarvisAndroid.startListening()},350);
}
function startVoice(){
 if(voiceSession){
  voiceSession=false;
  if(window.JarvisAndroid&&window.JarvisAndroid.isAvailable())window.JarvisAndroid.stopListening();
  setVoiceState("","TOCA PARA CONVERSAR");setStatus("SISTEMA PRONTO",true);return;
 }
 voiceSession=true;boostVoiceOutput();setVoiceState("connecting","A INICIAR VOZ…");setStatus("A INICIAR VOZ");
 if(window.JarvisAndroid&&window.JarvisAndroid.isAvailable()){
  window.JarvisAndroid.startListening();
 }else{
  voiceSession=false;setVoiceState("","ABRE A APLICAÇÃO ANDROID");setStatus("VOZ NATIVA NECESSÁRIA");
  addBubble("assistant","Estás a usar a versão web. Para ouvir e falar sem a voz Google, abre o APK JARVIS Companion.");
 }
}
window.onJarvisWakeCommand=function(spoken){
 const raw=String(spoken||"").trim();
 const command=raw.replace(/^jarvis[\\s,.:;!?-]*/i,"").trim();
 voiceSession=true;
 boostVoiceOutput();
 setVoiceState("connecting","JARVIS ATIVADO");
 if(command){sendText(command)}
 else if(window.JarvisAndroid&&window.JarvisAndroid.isAvailable()){speakText("Estou aqui. Diz o que precisas.")}
 else{voiceSession=false;addBubble("assistant","A ativação por voz própria exige a aplicação Android JARVIS Companion.")}
};
window.onJarvisNativeSpeechResult=function(spoken){
 const text=String(spoken||"").trim();if(!text||!voiceSession)return;
 setVoiceState("","A PROCESSAR…");sendText(text);
};
window.onJarvisNativeSpeechError=function(code){
 if(!voiceSession)return;
 console.warn("JARVIS Sherpa speech error",code);
 voiceSession=false;setVoiceState("","VOZ OFFLINE COM ERRO");setStatus("VOZ OFFLINE");
 addBubble("assistant","O motor de voz offline encontrou um erro. Verifica o microfone e tenta novamente.");
};
window.onJarvisNativeVoiceProgress=function(message){
 if(voiceSession){setVoiceState("connecting",String(message||"A PREPARAR VOZ").toUpperCase());setStatus("SHERPA ONNX",true)}
};
window.onJarvisNativeVoiceError=function(message){
 voiceSession=false;setVoiceState("","VOZ OFFLINE INDISPONÍVEL");setStatus("VOZ OFFLINE");
 addBubble("assistant",String(message||"Não foi possível iniciar a voz offline."));
};
window.onJarvisNativeSpeechStarted=function(){if(voiceSession){setVoiceState("listening","A OUVIR-TE");setStatus("VOZ LOCAL ATIVA",true)}};
window.onJarvisNativeSpeechEnded=function(){
 if(!voiceSession){setVoiceState("","TOCA PARA CONVERSAR");return}
 if(busy){pendingVoiceRestart=true;return}
 setVoiceState("","A PREPARAR…");resumeNativeListening();
};
window.onJarvisNativeSpeechReady=function(){if(voiceSession){setVoiceState("listening","A OUVIR-TE");setStatus("VOZ LOCAL ATIVA",true)}};
window.onJarvisNativeSpeechUnavailable=function(){voiceSession=false;setVoiceState("","VOZ INDISPONÍVEL");addBubble("assistant","O Android não encontrou um serviço de reconhecimento de voz. Podes instalar um serviço compatível nas definições de voz do telefone.")};

let lastVoiceCommand="",lastVoiceCommandAt=0;
const appTargets={
 whatsapp:{url:"whatsapp://",fallback:"https://www.whatsapp.com/"},
 youtube:{url:"vnd.youtube://",fallback:"https://www.youtube.com/"},
 google:{url:"https://www.google.com/",fallback:"https://www.google.com/"},
 chrome:{url:"googlechrome://",fallback:"https://www.google.com/chrome/"},
 maps:{url:"geo:0,0?q=",fallback:"https://maps.google.com/"},
 mapa:{url:"geo:0,0?q=",fallback:"https://maps.google.com/"},
 gmail:{url:"googlegmail://",fallback:"https://mail.google.com/"},
 telefone:{url:"tel:",fallback:""},
 camera:{url:"intent:#Intent;action=android.media.action.IMAGE_CAPTURE;end",fallback:""}
};
function nativeCommand(action,params={}){
 const query=new URLSearchParams({action,...params});
 const uri="jarvis://command?"+query.toString();
 addBubble("assistant",action==="power_off"?"A abrir o menu de energia do Android. Confirma Desligar no telefone.":"A enviar o comando para o JARVIS Android.");
 let handedOff=false;
 const fallback=setTimeout(()=>{if(!handedOff){addBubble("assistant","O JARVIS Companion Android ainda não está instalado ou ativo. Por agora, só consigo abrir páginas web.");}},1400);
 try{location.href=uri;handedOff=true;setTimeout(()=>clearTimeout(fallback),1500)}catch(error){clearTimeout(fallback);addBubble("assistant","Não consegui comunicar com o JARVIS Companion Android.")}
}
function launchApp(name){
 const key=name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
 const nativeNames={whatsapp:"whatsapp",youtube:"youtube",gmail:"gmail",maps:"maps",mapa:"maps",chrome:"chrome"};
 if(nativeNames[key]){nativeCommand("open",{app:nativeNames[key]});return true}
 const target=appTargets[key];if(!target)return false;
 addBubble("assistant","A tentar abrir "+name+" no teu Android.");
 if(target.url.startsWith("http")){window.open(target.url,"_blank","noopener");return true}
 const fallback=target.fallback;
 let finished=false;
 const timer=setTimeout(()=>{if(!finished&&fallback)window.open(fallback,"_blank","noopener")},900);
 try{location.href=target.url;finished=true;clearTimeout(timer)}catch{clearTimeout(timer);if(fallback)window.open(fallback,"_blank","noopener")}
 return true;
}
function generateImage(prompt){
 const clean=prompt.replace(/^(cria|crie|gera|gere|faz|faca|faz-me|cria-me)\s+(uma\s+)?(imagem|foto|fotografia|desenho)\s*(de|do|da)?\s*/i,"").trim();
 if(!clean){addBubble("assistant","Diz: cria uma imagem de um carro futurista, por exemplo.");return}
 openTool("GERAÇÃO DE IMAGEM",'<div class="tool-results"><p id="imageStatus">A preparar a imagem…</p><img id="generatedImage" alt="Imagem gerada pelo JARVIS" style="display:none;width:100%;max-width:520px;border-radius:16px"><a id="imageOpen" class="result-link" target="_blank" rel="noopener" style="display:none">Abrir imagem</a></div>');
 const url="https://image.pollinations.ai/prompt/"+encodeURIComponent(clean)+"?width=1024&height=1024&nologo=true&safe=true";
 const img=$("generatedImage");img.onload=()=>{$("imageStatus").textContent="Imagem criada.";img.style.display="block";$("imageOpen").href=url;$("imageOpen").style.display="block";addBubble("assistant","A imagem está pronta. Já a mostrei no painel.")};
 img.onerror=()=>{$("imageStatus").textContent="O serviço gratuito de imagens não respondeu. Tenta novamente mais tarde.";addBubble("assistant","Não consegui gerar a imagem neste momento. O serviço gratuito de geração está indisponível.")};
 img.src=url;
}
function runVoiceCommand(raw){
 const text=String(raw).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim();
 if(!text)return;
 const now=Date.now();if(text===lastVoiceCommand&&now-lastVoiceCommandAt<2500)return;lastVoiceCommand=text;lastVoiceCommandAt=now;
 if(/\b(desligar|desliga|desligue|apagar|desative)\b/.test(text)&&/\b(celular|telefone|telemovel|aparelho|dispositivo)\b/.test(text)){
   nativeCommand("power_off");return;
 }
 const imageMatch=text.match(/(?:jarvis[, ]*)?(?:cria|crie|gera|gere|faz|faca|desenha|desenhe)(?:-me)?\s+(?:(?:uma|um)\s+)?(?:imagem|foto|fotografia|desenho)\s*(?:de|do|da)?\s*(.+)/);
 if(imageMatch){generateImage(imageMatch[1]);return}
 const channelMatch=text.match(/(?:jarvis[, ]*)?(?:abre|abrir|inicia|iniciar)\s+(?:(?:o|a|meu|minha)\s+)*(?:canal(?:\s+do\s+youtube)?|youtube\s+studio|studio\s+do\s+youtube)/);
 if(channelMatch){const studio=/studio/.test(channelMatch[0]);window.open(studio?"https://studio.youtube.com/":"https://www.youtube.com/channel/UCF6A7RLPwy2fk3NyNf_dyuA","_blank","noopener");return}
 const openMatch=text.match(/(?:jarvis[, ]*)?(?:abre|abrir|inicia|iniciar|abre-me)\s+(?:(?:a|o|aplicacao|app)\s+)?(whatsapp|youtube|google|chrome|gmail|mapas|mapa|camera|telefone)/);
 if(openMatch){launchApp(openMatch[1]);return}
}
function boostVoiceOutput(){
 const attach=el=>{
  if(el.dataset.jarvisAudioBoost)return;el.dataset.jarvisAudioBoost="1";
  try{if(!audioContext)audioContext=new (window.AudioContext||window.webkitAudioContext)();
   const source=audioContext.createMediaElementSource(el),gain=audioContext.createGain();gain.gain.value=1.8;source.connect(gain);gain.connect(audioContext.destination);audioContext.resume().catch(()=>{});
  }catch(error){console.warn("JARVIS audio boost unavailable:",error);el.volume=1}
 };
 document.querySelectorAll("audio").forEach(attach);
 new MutationObserver(()=>document.querySelectorAll("audio").forEach(attach)).observe(document.documentElement,{childList:true,subtree:true});
}
orb.addEventListener("click",()=>{boostVoiceOutput();startVoice()});

async function sendText(message){
 const prompt=message.trim();if(busy||!prompt)return;
 const normalized=prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
 if(/\b(cria|crie|gera|gere|faz|faca|desenha|desenhe)\b.*\b(imagem|foto|fotografia|desenho)\b/.test(normalized)){addBubble("user",prompt);generateImage(prompt);return}
 if(/\b(desligar|desliga|desligue|abre|abrir|inicia|iniciar)\b/.test(normalized)&&/\b(celular|telefone|telemovel|whatsapp|youtube|gmail|chrome|mapas|mapa|canal|studio)\b/.test(normalized)){addBubble("user",prompt);runVoiceCommand(prompt);return}
 const prior=history.slice(-12);addBubble("user",prompt);promptEl.value="";promptEl.style.height="auto";busy=true;
 const waiting=document.createElement("article");waiting.className="message assistant";waiting.innerHTML='<span class="message-avatar">J</span><div class="message-content"><span class="message-author">JARVIS</span><p>A pensar…</p></div>';messagesEl.append(waiting);messagesEl.scrollTop=messagesEl.scrollHeight;
 try{const response=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:prompt,history:prior,profile:profileForAI()})});const data=await response.json();waiting.remove();if(!response.ok)throw new Error(data.error||"Não foi possível obter resposta.");addBubble("assistant",data.reply||"Não recebi uma resposta.");if(voiceSession)await speakText(data.reply||"Não recebi uma resposta.")}
 catch(error){waiting.remove();addBubble("assistant","Não consegui concluir: "+(error.message||"erro de ligação")+".");if(voiceSession)await speakText("Não consegui concluir o pedido. Verifica a ligação à internet.")}
 finally{busy=false;if(pendingVoiceRestart){pendingVoiceRestart=false;resumeNativeListening()}}
}
form.addEventListener("submit",e=>{e.preventDefault();sendText(promptEl.value)});promptEl.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();form.requestSubmit()}});promptEl.addEventListener("input",()=>{promptEl.style.height="auto";promptEl.style.height=Math.min(promptEl.scrollHeight,100)+"px"});
$("clearBtn").addEventListener("click",()=>{if(!confirm("Queres apagar o histórico desta conversa neste dispositivo?"))return;history=[];saveHistory();renderHistory()});
const panel=$("toolPanel"),content=$("toolContent");
function escapeAttr(value){return String(value||"").replace(/[&"<>']/g,c=>({"&":"&amp;",'"':"&quot;","<":"&lt;",">":"&gt;","'":"&#39;"}[c]))}
function openTool(name,markup){$("toolTitle").textContent=name.toUpperCase();content.innerHTML=markup;panel.hidden=false;panel.scrollIntoView({behavior:"smooth",block:"nearest"})}
$("closeTools").addEventListener("click",()=>panel.hidden=true);
document.querySelectorAll("[data-action]").forEach(btn=>btn.addEventListener("click",()=>{const action=btn.dataset.action;
if(action==="wake"){
 if(window.JarvisAndroid&&window.JarvisAndroid.isAvailable()){
  openTool("Ativação por voz",'<p class="tool-note">A pedir ao Android para manter o JARVIS pronto para ouvir a palavra “Jarvis”. O sistema mostra uma notificação permanente enquanto o microfone estiver ativo. Podes desligar pela notificação.</p>');
  window.JarvisAndroid.enableWakeWord();
 }else{openTool("Ativação por voz",'<p class="tool-note">O modo de ativação fora da aplicação só funciona na aplicação Android JARVIS Companion.</p>')}
}
if(action==="profile")openTool("Meu perfil pessoal",'<form id="profileForm" class="tool-form profile-form"><label>Nome completo<input id="profileName" maxlength="80" value="'+escapeAttr(profileData.name)+'" placeholder="O teu nome"></label><label>Data de nascimento<input id="profileBirth" type="date" value="'+escapeAttr(profileData.birthDate)+'"></label><label>Idade<input id="profileAge" type="number" min="1" max="120" value="'+escapeAttr(profileData.age)+'" placeholder="Idade"></label><label>Bairro (guardado apenas neste dispositivo)<input id="profileNeighborhood" maxlength="100" value="'+escapeAttr(profileData.neighborhood)+'" placeholder="Bairro"></label><label>Cidade<input id="profileCity" maxlength="80" value="'+escapeAttr(profileData.city)+'" placeholder="Cidade"></label><label>País<input id="profileCountry" maxlength="80" value="'+escapeAttr(profileData.country)+'" placeholder="País"></label><button class="tool-submit" type="submit">Guardar perfil neste telemóvel</button></form><p class="tool-note">A data de nascimento e o bairro ficam guardados localmente. O JARVIS só partilha com o serviço de IA o nome, idade, cidade e país para personalizar respostas.</p>');
if(action==="search")openTool("Pesquisa na Internet",'<form id="searchForm" class="tool-form"><input id="searchQuery" placeholder="O que queres pesquisar?" required><button class="tool-submit">Pesquisar</button></form><div id="searchResults" class="tool-results"></div>');
if(action==="reminder")openTool("Criar lembrete",'<form id="reminderForm" class="tool-form"><input id="reminderText" placeholder="O que devo lembrar?" required><input id="reminderTime" type="datetime-local" required><button class="tool-submit">Guardar lembrete</button></form><div id="reminderList" class="tool-results"></div>');
if(action==="tasks")renderTasks();
if(action==="apps")openTool("Abrir aplicações",'<div class="app-grid"><button data-open="https://www.google.com">Google</button><button data-open="https://www.youtube.com">YouTube</button><button data-open="https://www.youtube.com/channel/UCF6A7RLPwy2fk3NyNf_dyuA">Meu canal DRAEVK</button><button data-open="https://studio.youtube.com/">YouTube Studio</button><button data-open="https://www.google.com/maps">Mapas</button><button data-open="https://web.whatsapp.com">WhatsApp Web</button><button data-open="https://mail.google.com">Gmail</button></div><p class="tool-note">Os atalhos do YouTube abrem o canal público DRAEVK e o painel oficial do YouTube Studio. A gestão depende da sessão Google iniciada no telefone.</p>');
}));
content.addEventListener("click",e=>{const b=e.target.closest("[data-open]");if(b)window.open(b.dataset.open,"_blank","noopener")});
content.addEventListener("submit",async e=>{e.preventDefault();if(e.target.id==="profileForm"){
 profileData={name:$("profileName").value.trim(),birthDate:$("profileBirth").value,age:$("profileAge").value,neighborhood:$("profileNeighborhood").value.trim(),city:$("profileCity").value.trim(),country:$("profileCountry").value.trim()};
 try{localStorage.setItem("jarvis-profile-v1",JSON.stringify(profileData));addBubble("assistant","Perfil guardado neste telemóvel. Vou usar o teu nome e contexto geral para personalizar as respostas.");$("toolTitle").textContent="PERFIL GUARDADO";}catch{addBubble("assistant","Não consegui guardar o perfil neste dispositivo.");}
 return;
}if(e.target.id==="searchForm"){const q=$("searchQuery").value.trim(),out=$("searchResults");out.textContent="A pesquisar…";try{const r=await fetch("/api/search",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({query:q})});const d=await r.json();if(!r.ok)throw Error(d.error||"Pesquisa indisponível");out.innerHTML="";if(d.answer){const p=document.createElement("p");p.textContent=d.answer;out.append(p)}(d.results||[]).forEach(item=>{const a=document.createElement("a");a.href=item.url;a.target="_blank";a.rel="noopener";a.textContent=item.title+" — "+item.content;a.className="result-link";out.append(a)});if(!d.results?.length&&!d.answer)out.textContent="Sem resultados."}catch(err){out.textContent=err.message}}
if(e.target.id==="reminderForm"){const text=$("reminderText").value.trim(),when=new Date($("reminderTime").value);if(!text||Number.isNaN(when.getTime())||when<=new Date()){alert("Escolhe uma data e hora futuras.");return}const list=JSON.parse(localStorage.getItem("jarvis-reminders")||"[]");list.push({id:Date.now(),text,when:when.toISOString(),done:false});localStorage.setItem("jarvis-reminders",JSON.stringify(list));if("Notification"in window&&Notification.permission==="default")await Notification.requestPermission();scheduleReminder(list[list.length-1]);$("reminderForm").reset();showReminders() }});
function scheduleReminder(item){const delay=new Date(item.when).getTime()-Date.now();if(delay>0&&delay<2147483647&&"Notification"in window&&Notification.permission==="granted")setTimeout(()=>new Notification("JARVIS — Lembrete",{body:item.text,icon:"/icon-192.png"}),delay)}
function showReminders(){const out=$("reminderList");if(!out)return;const list=JSON.parse(localStorage.getItem("jarvis-reminders")||"[]");out.innerHTML="";list.filter(x=>!x.done).sort((a,b)=>a.when.localeCompare(b.when)).forEach(x=>{const p=document.createElement("p");p.textContent=new Date(x.when).toLocaleString()+" — "+x.text;out.append(p)});if(!list.some(x=>!x.done))out.textContent="Ainda não tens lembretes."}
function renderTasks(){const tasks=JSON.parse(localStorage.getItem("jarvis-tasks")||"[]");openTool("Lista de tarefas",'<form id="taskForm" class="tool-form"><input id="taskText" placeholder="Adicionar uma tarefa…" required><button class="tool-submit">Adicionar</button></form><div id="taskList" class="tool-results"></div>');const draw=()=>{const box=$("taskList");box.innerHTML="";const current=JSON.parse(localStorage.getItem("jarvis-tasks")||"[]");current.forEach(t=>{const row=document.createElement("label");row.className="task-row";const cb=document.createElement("input");cb.type="checkbox";cb.checked=t.done;cb.addEventListener("change",()=>{t.done=cb.checked;localStorage.setItem("jarvis-tasks",JSON.stringify(current));draw()});const span=document.createElement("span");span.textContent=t.text;span.style.textDecoration=t.done?"line-through":"none";row.append(cb,span);box.append(row)})};$("taskForm").addEventListener("submit",e=>{e.preventDefault();const current=JSON.parse(localStorage.getItem("jarvis-tasks")||"[]");current.push({text:$("taskText").value.trim(),done:false});localStorage.setItem("jarvis-tasks",JSON.stringify(current));$("taskText").value="";draw()});draw()}
function healthCheck(){fetch("/api/health").then(r=>r.json()).then(data=>setStatus(data.groqConfigured?"SISTEMA ONLINE":"CÉREBRO POR CONFIGURAR",!!data.groqConfigured)).catch(()=>setStatus("SERVIDOR INDISPONÍVEL"))}
renderHistory();healthCheck();JSON.parse(localStorage.getItem("jarvis-reminders")||"[]").filter(x=>!x.done).forEach(scheduleReminder);

if("serviceWorker"in navigator&&location.protocol==="https:"){navigator.serviceWorker.register("/sw.js").catch(error=>console.warn("JARVIS offline shell:",error))}
