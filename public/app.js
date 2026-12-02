const socket=io();
const $=id=>document.getElementById(id);
let me=null, room=null, currentTurn=null, selected=null, lastPhase="", roleShown=false;
const roleInfo={
 mafia:["المافيا","اختر لاعباً لاستهدافه كل ليلة. هدفك القضاء على المواطنين دون كشف هويتك."],
 doctor:["الطبيب","اختر لاعباً لحمايته كل ليلة. يمكنك حماية نفسك إذا كنت ضمن الخيارات."],
 detective:["المحقق","اختر لاعباً للتحقيق معه كل ليلة. ستظهر لك النتيجة وحدك."],
 citizen:["مواطن","ناقشوا معاً واكتشفوا المافيا وصوّتوا لإخراجها."]
};
function show(id){["home","lobby","game"].forEach(x=>$(x).classList.toggle("hidden",x!==id));}
function toast(msg){$("toast").textContent=msg;$("toast").classList.add("show");setTimeout(()=>$("toast").classList.remove("show"),2600);}
function err(id,msg){$(id).textContent=msg||"";}
function request(event,data){return new Promise(resolve=>socket.emit(event,data,resolve));}
$("createBtn").onclick=async()=>{
 const name=$("playerName").value.trim();const r=await request("room:create",{name});
 if(r.error){err("homeError",r.error);return;} me=r.playerId;room=r.room;show("lobby");render();
};
$("joinBtn").onclick=async()=>{
 const name=$("playerName").value.trim(),code=$("roomCode").value.trim();
 const r=await request("room:join",{name,code});
 if(r.error){err("homeError",r.error);return;}me=r.playerId;room=r.room;show("lobby");render();
};
$("copyBtn").onclick=async()=>{
 const url=location.origin+"?room="+room.code;
 try{await navigator.clipboard.writeText(url);toast("تم نسخ رابط الدعوة!");}
 catch{toast("رمز الغرفة: "+room.code);}
};
$("startBtn").onclick=async()=>{const r=await request("room:start",{});if(r.error)err("lobbyError",r.error);};
$("nextNightBtn").onclick=async()=>{const r=await request("game:next-night",{});if(r.error)err("gameError",r.error);};
function render(){
 if(!room)return;
 $("roomCodeView").textContent=room.code;$("playerCount").textContent=`(${room.players.length}/12)`;
 $("players").innerHTML=room.players.map(p=>`<div class="player"><span>${esc(p.name)} ${p.isHost?"♛":""}</span><em>${p.connected?"متصل":"غير متصل"}</em></div>`).join("");
 $("startBtn").classList.toggle("hidden",room.hostId!==me);
 if(room.status==="lobby"){show("lobby");return;}
 show("game");
 $("roundLabel").textContent=room.round?`الجولة ${room.round}`:"";
 $("phasePill").textContent=room.phase==="night"?"الليل":room.phase==="day"?"النهار":"انتهت اللعبة";
 $("phaseTitle").textContent=room.phase==="night"?"حلّ الليل...":room.phase==="day"?"اجتمعوا في ساحة المدينة":"انتهت اللعبة";
 $("phaseMessage").textContent=room.message||"";
 $("gamePlayers").innerHTML=room.players.map(p=>`<div class="player ${p.alive?"":"dead"}"><span>${esc(p.name)} ${p.isHost?"♛":""}</span><em>${p.alive?"على قيد الحياة":"خارج اللعبة"}</em></div>`).join("");
 $("nextNightBtn").classList.toggle("hidden",!(room.phase==="day"&&room.hostId===me));
 if(room.phase!==lastPhase){$("actionArea").innerHTML="";lastPhase=room.phase;}
}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
socket.on("room:update",r=>{room=r;render();});
socket.on("game:turn",turn=>{
 currentTurn=turn;selected=null;roleShown=true;
 $("roleCard").classList.remove("hidden");$("roleName").textContent=turn.roleName;
 $("roleDesc").textContent=roleInfo[turn.role][1];
 $("investigation").classList.add("hidden");
 if(turn.role==="citizen"){
  $("actionArea").innerHTML='<div class="notice">ليس لديك إجراء ليلي. انتظر شروق الشمس.</div>';return;
 }
 let title=turn.role==="mafia"?"اختر ضحيتك":turn.role==="doctor"?"اختر من تريد إنقاذه":"اختر لاعباً للتحقيق معه";
 $("actionArea").innerHTML=`<h3>${title}</h3><div class="target-list">${turn.targets.map(t=>`<button class="target" data-id="${t.id}">${esc(t.name)}</button>`).join("")}</div><button id="submitAction" class="primary full" disabled>تأكيد الاختيار السري</button>`;
 document.querySelectorAll(".target").forEach(b=>b.onclick=()=>{selected=b.dataset.id;document.querySelectorAll(".target").forEach(x=>x.classList.toggle("selected",x===b));$("submitAction").disabled=false;});
 $("submitAction").onclick=async()=>{const r=await request("game:action",{targetId:selected});if(r.error)err("gameError",r.error);else{$("actionArea").innerHTML='<div class="notice">تم تسجيل اختيارك سرياً. انتظر بقية اللاعبين.</div>';toast("تم تسجيل اختيارك.");}};
});
socket.on("game:investigation",r=>{$("investigation").classList.remove("hidden");$("investigation").textContent=`نتيجة التحقيق مع ${r.target}: ${r.result}`;});
socket.on("game:night-result",r=>toast(r.message));
const params=new URLSearchParams(location.search);if(params.get("room"))$("roomCode").value=params.get("room").toUpperCase();