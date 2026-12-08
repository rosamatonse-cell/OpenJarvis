const $=id=>document.getElementById(id),messagesEl=$("messages"),form=$("chatForm"),promptEl=$("prompt"),orb=$("jarvisOrb");
let history=[],voiceSession=false,busy=false,audioContext=null,pendingVoiceRestart=false,voiceStarting=false,voiceStopRequested=false;
let profileData={name:"",birthDate:"",age:"",neighborhood:"",city:"",country:""};
try{profileData={...profileData,...JSON.parse(localStorage.getItem("jarvis-profile-v1")||"{}")}}catch{}
function profileForAI(){return {name:String(profileData.name||"").slice(0,80),age:String(profileData.age||"").slice(0,3),city:String(profileData.city||"").slice(0,80),country:String(profileData.country||"").slice(0,80)}}
try{history=JSON.parse(localStorage.getItem("jarvis-history")||"[]");if(!Array.isArray(history))history=[]}catch{history=[]}
function saveHistory(){try{localStorage.setItem("jarvis-history",JSON.stringify(history.slice(-60)))}catch{}}
function setStatus(label,online=false){const el=$("status");const text=el.querySelector("span:last-child");if(text)text.textContent=String(label||"");el.classList.toggle("offline",!online)}
function setVoiceState(state,label){orb.classList.remove("connecting","listening","speaking");if(state)orb.classList.add(state);$("voiceLabel").textContent=label;$("voiceDot").classList.toggle("active",!!state);const captions={connecting:"A estabelecer ligação segura…",listening:"Estou a ouvir-te. Podes falar naturalmente.",speaking:"Estou a responder. Podes interromper-me.",idle:"Olá, Liedson. Toca no núcleo para falar comigo."};$("orbCaption").textContent=captions[state]||captions.idle}
function addBubble(role,content,persist=true){const value=String(content||"").trim();if(!value)return;const item=document.createElement("article");item.className="message "+role;const avatar=document.createElement("span");avatar.className="message-avatar";avatar.textContent=role==="assistant"?"J":"L";const body=document.createElement("div");body.className="message-content";const author=document.createElement("span");author.className="message-author";author.textContent=role==="assistant"?"JARVIS":"TU";const p=document.createElement("p");p.textContent=value;body.append(author,p);item.append(avatar,body);messagesEl.append(item);messagesEl.scrollTop=messagesEl.scrollHeight;if(persist){history.push({role,content:value});history=history.slice(-60);saveHistory()}}
function renderHistory(){messagesEl.innerHTML="";if(!history.length){addBubble("assistant","Olá, Liedson. Estou aqui. Podemos conversar sobre qualquer assunto.",false);return}history.forEach(x=>addBubble(x.role==="assistant"?"assistant":"user",x.content,false))}
function speakWithAndroidVoice(value){
 return new Promise((resolve,reject)=>{
  if(!window.JarvisAndroid||typeof window.JarvisAndroid.speak!=="function"){reject(new Error("Ponte de voz Android indisponível."));return}
  let settled=false;
  const finish=(error)=>{if(settled)return;settled=true;clearTimeout(timeout);window.onJarvisNativeTtsDone=null;window.onJarvisNativeTtsError=null;error?reject(error):resolve()};
  const timeout=setTimeout(()=>finish(new Error("O motor de voz Android não confirmou a reprodução.")),90000);
  window.onJarvisNativeTtsDone=()=>finish();
  window.onJarvisNativeTtsError=message=>finish(new Error(String(message||"A voz Android falhou.")));
  try{window.JarvisAndroid.speak(value)}catch(error){finish(error)}
 });
}
function speakWithDeviceVoice(value){
 return new Promise((resolve,reject)=>{
  if(!("speechSynthesis"in window)||!("SpeechSynthesisUtterance"in window)){reject(new Error("Não existe uma voz alternativa disponível neste navegador."));return}
  try{
   window.speechSynthesis.cancel();
   const utterance=new SpeechSynthesisUtterance(value);
   utterance.lang="pt-PT";utterance.rate=1;utterance.pitch=0.96;utterance.volume=1;
   const voices=window.speechSynthesis.getVoices();
   const portuguese=voices.find(v=>/^pt(-|_)/i.test(v.lang||""));
   if(portuguese)utterance.voice=portuguese;
   utterance.onend=()=>resolve();
   utterance.onerror=event=>reject(new Error("A voz alternativa falhou: "+(event.error||"erro de áudio")));
   window.speechSynthesis.speak(utterance);
  }catch(error){reject(error)}
 });
}
async function speakText(text){
 const value=String(text||"").trim();if(!value)return;
 setVoiceState("speaking","JARVIS A FALAR · ELEVENLABS");
 try{
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),45000);
  let response;
  try{
   response=await fetch("/api/tts",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:value}),signal:controller.signal});
  }finally{clearTimeout(timeout)}
  const data=await response.json().catch(()=>({}));
  if(!response.ok){
   const detail=String(data.error||"O ElevenLabs não conseguiu gerar a voz.");
   throw new Error(response.status===429?"ElevenLabs respondeu 429: limite de utilização ou pedidos atingido. "+detail:detail);
  }
  if(!data.audio)throw new Error("O ElevenLabs respondeu sem devolver áudio.");
  if(!audioContext)audioContext=new (window.AudioContext||window.webkitAudioContext)();
  if(audioContext.state==="suspended")await audioContext.resume();
  const binary=atob(data.audio),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  const buffer=await audioContext.decodeAudioData(bytes.buffer);
  const source=audioContext.createBufferSource(),gain=audioContext.createGain();
  source.buffer=buffer;gain.gain.value=1.35;source.connect(gain);gain.connect(audioContext.destination);
  await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{try{source.stop()}catch{};reject(new Error("O áudio ElevenLabs demorou demasiado tempo a terminar."))},Math.max(15000,buffer.duration*1000+8000));
   source.onended=()=>{clearTimeout(timer);resolve()};
   try{source.start(0)}catch(error){clearTimeout(timer);reject(error)}
  });
  setVoiceState("","RESPOSTA CONCLUÍDA");
 }catch(error){
  console.error("JARVIS ElevenLabs voice error:",error);
  setVoiceState("","VOZ ELEVENLABS INDISPONÍVEL");
  addBubble("assistant","Recebi a resposta, mas não consegui reproduzi-la com ElevenLabs: "+(error.name==="AbortError"?"o pedido demorou demasiado tempo.":error.message||"erro de áudio"));
 }
}
let jarvisMediaStream=null,jarvisRecorder=null,jarvisAudioChunks=[];
async function startJarvisRecording(){
 if(!voiceSession||voiceStarting||jarvisRecorder?.state==="recording")return;
 voiceStarting=true;
 try{
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw new Error("Este Android não disponibiliza gravação de áudio.");
  jarvisMediaStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
  const mimeType=["audio/webm;codecs=opus","audio/webm","audio/mp4"].find(t=>MediaRecorder.isTypeSupported(t))||"";
  jarvisRecorder=new MediaRecorder(jarvisMediaStream,mimeType?{mimeType}:undefined);
  jarvisAudioChunks=[];
  jarvisRecorder.ondataavailable=e=>{if(e.data&&e.data.size)jarvisAudioChunks.push(e.data)};
  jarvisRecorder.onstop=async()=>{
   const blob=new Blob(jarvisAudioChunks,{type:jarvisRecorder?.mimeType||"audio/webm"});
   jarvisMediaStream?.getTracks().forEach(t=>t.stop());jarvisMediaStream=null;jarvisRecorder=null;
   if(!blob.size){setVoiceState("","NÃO FOI CAPTADO ÁUDIO");return}
   setVoiceState("connecting","A TRANSCRVER ÁUDIO ONLINE…");
   try{
    const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error("Falha ao preparar o áudio."));reader.readAsDataURL(blob)});
    const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),40000);
    let response;try{response=await fetch("/api/transcribe",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({audio:dataUrl}),signal:controller.signal})}finally{clearTimeout(timeout)}
    const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||("A transcrição online falhou (HTTP "+response.status+")."));
    const recognized=String(data.text||"").trim();if(!recognized)throw new Error("Não consegui reconhecer palavras. Tenta novamente.");
    voiceSession=true;setVoiceState("connecting","JARVIS A PENSAR…");await sendText(recognized);
   }catch(error){voiceSession=false;setVoiceState("","TRANSCRIÇÃO INDISPONÍVEL");addBubble("assistant","Não consegui transcrever o áudio: "+(error.name==="AbortError"?"o servidor demorou mais de 40 segundos a responder.":error.message))}
  };
  if(!voiceSession){jarvisMediaStream?.getTracks().forEach(t=>t.stop());jarvisMediaStream=null;jarvisRecorder=null;return}
  jarvisRecorder.start();setVoiceState("listening","A OUVIR-TE · TOCA NA ESFERA PARA TERMINAR");setStatus("MICROFONE ATIVO",true);
 }catch(error){voiceSession=false;setVoiceState("","MICROFONE INDISPONÍVEL");addBubble("assistant","Não consegui abrir o microfone: "+error.message+". Confirma a permissão do JARVIS.")}
 finally{voiceStarting=false}
}
function stopJarvisRecording(){if(jarvisRecorder&&jarvisRecorder.state!=="inactive")jarvisRecorder.stop();else{jarvisMediaStream?.getTracks().forEach(t=>t.stop());jarvisMediaStream=null}}
window.onJarvisStartAssist=function(){startVoice()};
function startVoice(){
 if(voiceSession){
  voiceStopRequested=true;
  setVoiceState("connecting","A TERMINAR A GRAVAÇÃO E A PROCESSAR…");setStatus("A PROCESSAR ÁUDIO");
  stopJarvisRecording();
  return;
 }
 voiceStopRequested=false;voiceSession=true;boostVoiceOutput();setVoiceState("connecting","A PEDIR ACESSO AO MICROFONE…");setStatus("A INICIAR VOZ");
 startJarvisRecording();
}
window.onJarvisWakeCommand=function(spoken){
 const raw=String(spoken||"").trim();
 const command=raw.replace(/^jarvis[\\s,.:;!?-]*/i,"").trim();
 voiceSession=true;
 boostVoiceOutput();
 setVoiceState("connecting","JARVIS ATIVADO");
 if(command){sendText(command,true)}
 else if(window.JarvisAndroid&&window.JarvisAndroid.isAvailable()){speakText("Estou aqui. Diz o que precisas.")}
 else{voiceSession=false;addBubble("assistant","A ativação por voz própria exige a aplicação Android JARVIS Companion.")}
};
window.onJarvisNativeSpeechResult=function(spoken){
 const text=String(spoken||"").trim();if(!text)return;
 voiceSession=true;setVoiceState("connecting","A PROCESSAR A TUA PERGUNTA…");sendText(text,true);
};
window.onJarvisNativeSpeechError=function(code){
 if(!voiceSession)return;
 console.warn("JARVIS Android speech error",code);
 const errorCode=Number(code);
 if(errorCode===6||errorCode===7){
  if(voiceStopRequested){voiceStopRequested=false;voiceSession=false;setVoiceState("","CONVERSA TERMINADA");setStatus("PRONTO",true);return}
  setVoiceState("listening","NÃO OUVI PALAVRAS · PODES FALAR NOVAMENTE");setStatus("MICROFONE ATIVO",true);
  setTimeout(()=>{if(voiceSession&&!busy)startNativeListening()},650);
  return;
 }
 voiceSession=false;setVoiceState("","FALHA NO RECONHECIMENTO");setStatus("VOZ INDISPONÍVEL");
 addBubble("assistant","O reconhecimento de voz falhou (código "+String(code)+"). Verifica a Internet e o serviço de reconhecimento de voz do Android.");
};
window.onJarvisNativeVoiceProgress=function(message){
 if(voiceSession){setVoiceState("connecting",String(message||"A PREPARAR VOZ").toUpperCase());setStatus("VOZ ONLINE",true)}
};
window.onJarvisNativeVoiceError=function(message){
 voiceSession=false;setVoiceState("","VOZ OFFLINE INDISPONÍVEL");setStatus("VOZ OFFLINE");
 addBubble("assistant",String(message||"Não foi possível iniciar o reconhecimento de voz online."));
};
window.onJarvisNativeSpeechStarted=function(){if(voiceSession){setVoiceState("listening","A OUVIR-TE");setStatus("VOZ ONLINE ATIVA",true)}};
function startNativeListening(){
 if(!voiceSession||busy||voiceStarting||jarvisRecorder?.state==="recording")return;
 startJarvisRecording();
}
function resumeNativeListening(){startNativeListening()}
window.onJarvisNativeSpeechEnded=function(){
 if(!voiceSession){setVoiceState("","TOCA PARA CONVERSAR");return}
 if(busy){pendingVoiceRestart=true;return}
 setVoiceState("","A PREPARAR…");resumeNativeListening();
};
window.onJarvisNativeSpeechReady=function(){if(voiceSession){setVoiceState("listening","A OUVIR-TE");setStatus("VOZ LOCAL ATIVA",true)}};
window.onJarvisNativeSpeechUnavailable=function(){voiceSession=false;setVoiceState("","VOZ INDISPONÍVEL");addBubble("assistant","A transcrição online não está disponível. Verifica a Internet e tenta novamente.")};

let lastVoiceCommand="",lastVoiceCommandAt=0;
const appTargets={
 whatsapp:{url:"whatsapp://",fallback:"https://web.whatsapp.com/"},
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
 const nativeNames={whatsapp:"whatsapp",youtube:"youtube",gmail:"gmail",maps:"maps",mapa:"maps",chrome:"chrome",camera:"camera"};
 if(nativeNames[key]&&window.JarvisAndroid&&window.JarvisAndroid.isAvailable()){nativeCommand("open",{app:nativeNames[key]});return true}
 const target=appTargets[key];if(!target)return false;
 addBubble("assistant","A abrir "+name+" no navegador.");
 if(target.url.startsWith("http")){location.assign(target.url);return true}
 if(!window.JarvisAndroid||!window.JarvisAndroid.isAvailable()){if(target.fallback){location.assign(target.fallback);return true}return false}
 const fallback=target.fallback;
 let finished=false;
 const timer=setTimeout(()=>{if(!finished&&fallback)window.open(fallback,"_blank","noopener")},900);
 try{location.href=target.url;finished=true;clearTimeout(timer)}catch{clearTimeout(timer);if(fallback)window.open(fallback,"_blank","noopener")}
 return true;
}
function generateImage(prompt){
 const clean=prompt.replace(/^(cria|criar|crie|gera|gerar|gere|faz|faca|faz-me|cria-me)\s+(uma\s+)?(imagem|foto|fotografia|desenho)\s*(de|do|da)?\s*/i,"").trim();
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
 const alarmMatch=text.match(/(?:cria(?:r)?|define(?:ir)?|poe|coloca|marca)?\s*(?:um\s*)?alarme\s*(?:para|as|a)?\s*(\d{1,2})(?::(\d{2}))?\s*(da manha|de manha|da tarde|de tarde|da noite|de noite)?/);
 if(alarmMatch){
  let hour=Number(alarmMatch[1]),minute=Number(alarmMatch[2]||0),period=alarmMatch[3]||"";
  if(hour<=12&&/tarde|noite/.test(period)&&hour<12)hour+=12;
  if(/manha/.test(period)&&hour===12)hour=0;
  if(hour>=0&&hour<=23&&minute>=0&&minute<=59){
   nativeCommand("set_alarm",{hour:String(hour),minute:String(minute),message:"Alarme JARVIS"});
   return;
  }
 }
 if(/\b(desligar|desliga|desligue|apagar|desative)\b/.test(text)&&/\b(celular|telefone|telemovel|aparelho|dispositivo)\b/.test(text)){
   nativeCommand("power_off");return;
 }
 const imageMatch=text.match(/(?:jarvis[, ]*)?(?:cria|criar|crie|gera|gerar|gere|faz|faca|desenha|desenhe)(?:-me)?\s+(?:(?:uma|um)\s+)?(?:imagem|foto|fotografia|desenho)\s*(?:de|do|da)?\s*(.+)/);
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

function finishVoiceStop(){
 if(!voiceStopRequested)return;
 voiceStopRequested=false;voiceSession=false;setVoiceState("","CONVERSA TERMINADA");setStatus("PRONTO",true);
}
async function sendText(message,fromVoice=false){
 const prompt=message.trim();if(busy||!prompt)return;
 const normalized=prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
 if(/\b(alarme|alarma)\b/.test(normalized)){addBubble("user",prompt);runVoiceCommand(prompt);finishVoiceStop();return}
 if(/\b(cria|criar|crie|gera|gerar|gere|faz|faca|desenha|desenhe)\b.*\b(imagem|foto|fotografia|desenho)\b/.test(normalized)){addBubble("user",prompt);generateImage(prompt);finishVoiceStop();return}
 if(/\b(desligar|desliga|desligue|abre|abrir|inicia|iniciar)\b/.test(normalized)&&/\b(celular|telefone|telemovel|whatsapp|youtube|gmail|chrome|mapas|mapa|canal|studio|camera|google)\b/.test(normalized)){addBubble("user",prompt);runVoiceCommand(prompt);finishVoiceStop();return}
 const prior=history.slice(-12);addBubble("user",prompt);promptEl.value="";promptEl.style.height="auto";busy=true;
 const waiting=document.createElement("article");waiting.className="message assistant";waiting.innerHTML='<span class="message-avatar">J</span><div class="message-content"><span class="message-author">JARVIS</span><p>A pensar…</p></div>';messagesEl.append(waiting);messagesEl.scrollTop=messagesEl.scrollHeight;
 try{const response=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:prompt,history:prior,profile:profileForAI()})});const data=await response.json();waiting.remove();if(!response.ok)throw new Error(data.error||"Não foi possível obter resposta.");addBubble("assistant",data.reply||"Não recebi uma resposta.");if(voiceSession||fromVoice)await speakText(data.reply||"Não recebi uma resposta.")}
 catch(error){waiting.remove();addBubble("assistant","Não consegui concluir: "+(error.message||"erro de ligação")+".");if(voiceSession||fromVoice)await speakText("Não consegui concluir o pedido. Verifica a ligação à internet.")}
 finally{
  busy=false;
  if(voiceStopRequested)finishVoiceStop()
  else if(pendingVoiceRestart){pendingVoiceRestart=false;resumeNativeListening()}
  else if(voiceSession){setTimeout(()=>{if(voiceSession&&!busy&&!voiceStarting&&jarvisRecorder?.state!=="recording")startNativeListening()},450)}
 }
}
form.addEventListener("submit",e=>{e.preventDefault();sendText(promptEl.value)});promptEl.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();form.requestSubmit()}});promptEl.addEventListener("input",()=>{promptEl.style.height="auto";promptEl.style.height=Math.min(promptEl.scrollHeight,100)+"px"});
$("clearBtn").addEventListener("click",()=>{if(!confirm("Queres apagar o histórico desta conversa neste dispositivo?"))return;history=[];saveHistory();renderHistory()});
const panel=$("toolPanel"),content=$("toolContent");
function escapeAttr(value){return String(value||"").replace(/[&"<>']/g,c=>({"&":"&amp;",'"':"&quot;","<":"&lt;",">":"&gt;","'":"&#39;"}[c]))}
function openTool(name,markup){$("toolTitle").textContent=name.toUpperCase();content.innerHTML=markup;panel.hidden=false;panel.scrollIntoView({behavior:"smooth",block:"nearest"})}
$("closeTools").addEventListener("click",()=>panel.hidden=true);
document.querySelectorAll("[data-action]").forEach(btn=>btn.addEventListener("click",()=>{const action=btn.dataset.action;
if(action==="wake")openTool("Ativação por voz",'<p class="tool-note">A conversa por voz inicia quando tocas na esfera. A ativação contínua pela palavra “Jarvis” em segundo plano ainda não está disponível nesta versão.');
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
renderHistory();setStatus("A VERIFICAR LIGAÇÃO…");healthCheck();JSON.parse(localStorage.getItem("jarvis-reminders")||"[]").filter(x=>!x.done).forEach(scheduleReminder);

if("serviceWorker"in navigator&&location.protocol==="https:"){navigator.serviceWorker.register("/sw.js").catch(error=>console.warn("JARVIS offline shell:",error))}
