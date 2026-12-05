const $=id=>document.getElementById(id);
let ws,pc,stream,muted=false,joined=false,ice=[];
function status(t,p=0){$("status").textContent=t;$("meterFill").style.width=p+"%"}
function send(x){if(ws&&ws.readyState===1)ws.send(JSON.stringify(x))}
function limitOpus(s){
  const a=s.split("\r\n");
  const i=a.findIndex(x=>x.startsWith("a=rtpmap:")&&/opus\/48000/i.test(x));
  if(i<0)return s;
  const pt=a[i].split(":")[1].split(" ")[0];
  const j=a.findIndex(x=>x.startsWith("a=fmtp:"+pt));
  const v="maxaveragebitrate=8000;useinbandfec=1;stereo=0";
  if(j>=0)a[j]+=";"+v;else a.splice(i+1,0,"a=fmtp:"+pt+" "+v);
  return a.join("\r\n");
}
async function peer(){
  if(pc)return;
  pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"}]});
  stream.getTracks().forEach(t=>pc.addTrack(t,stream));
  pc.ontrack=e=>{$("remoteAudio").srcObject=e.streams[0];$("remoteAudio").play().catch(()=>{});$("callState").textContent="تماس برقرار است";status("متصل به هم‌صحبت",100)};
  pc.onicecandidate=e=>{if(e.candidate)send({type:"ice",candidate:e.candidate})};
  pc.onconnectionstatechange=()=>{if(pc&&["failed","disconnected"].includes(pc.connectionState))status("اتصال ناپایدار است؛ ممکن است شبکه به TURN نیاز داشته باشد",20)};
}
async function offer(){
  await peer();
  const o=await pc.createOffer();
  o.sdp=limitOpus(o.sdp);
  await pc.setLocalDescription(o);
  send({type:"offer",sdp:pc.localDescription});
  $("callState").textContent="در حال تماس...";
}
async function message(m){
  if(m.type==="error"){status(m.message);return}
  if(m.type==="joined"){joined=true;status("وارد اتاق شدید، منتظر نفر دوم...",35)}
  if(m.type==="peer-joined")await offer();
  if(m.type==="offer"){
    await peer();await pc.setRemoteDescription(m.sdp);
    const a=await pc.createAnswer();a.sdp=limitOpus(a.sdp);
    await pc.setLocalDescription(a);send({type:"answer",sdp:pc.localDescription});
    for(const c of ice)await pc.addIceCandidate(c);ice=[];
  }
  if(m.type==="answer"&&pc)await pc.setRemoteDescription(m.sdp);
  if(m.type==="ice"&&pc){if(pc.remoteDescription)await pc.addIceCandidate(m.candidate);else ice.push(m.candidate)}
  if(m.type==="peer-left"){status("نفر مقابل خارج شد");cleanup()}
}
function cleanup(){
  if(pc){pc.close();pc=null}
  if(stream){stream.getTracks().forEach(t=>t.stop());stream=null}
  $("remoteAudio").srcObject=null;$("mute").disabled=true;$("hangup").disabled=true;
  $("join").disabled=false;ice=[];muted=false;$("mute").textContent="بی‌صدا کردن";
}
$("join").onclick=async()=>{
  const room=$("room").value.trim().toUpperCase();
  if(!/^[A-Z0-9]{4,12}$/.test(room)){status("کد اتاق باید ۴ تا ۱۲ حرف یا عدد باشد.");return}
  try{
    $("join").disabled=true;
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
    ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host);
    ws.onopen=()=>send({type:"join",room});
    ws.onmessage=e=>message(JSON.parse(e.data)).catch(()=>status("خطا در برقراری تماس"));
    ws.onerror=()=>status("ارتباط با سرور برقرار نشد");
    ws.onclose=()=>{if(joined)status("اتصال سرور قطع شد")};
    $("mute").disabled=false;$("hangup").disabled=false;$("callState").textContent="میکروفون آماده است";
  }catch(e){status("خطا در دسترسی به میکروفون: "+e.message);cleanup()}
};
$("mute").onclick=()=>{muted=!muted;stream?.getAudioTracks().forEach(t=>t.enabled=!muted);$("mute").textContent=muted?"فعال کردن میکروفون":"بی‌صدا کردن"};
$("hangup").onclick=()=>{cleanup();ws?.close();ws=null;joined=false;status("تماس قطع شد");$("callState").textContent="آماده تماس"};
if("serviceWorker"in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js").catch(()=>{}));
