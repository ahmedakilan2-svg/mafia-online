const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static("public"));

const rooms = new Map();
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const uid = () => crypto.randomBytes(8).toString("hex");
const code = () => Array.from({length:5},()=>CODE_CHARS[Math.floor(Math.random()*CODE_CHARS.length)]).join("");

function publicRoom(room) {
  return {
    code: room.code, hostId: room.hostId, status: room.status, phase: room.phase,
    round: room.round, players: room.players.map(p=>({
      id:p.id, name:p.name, alive:p.alive, connected:p.connected,
      ready:p.ready, isHost:p.id===room.hostId
    })),
    settings: room.settings, message: room.message || ""
  };
}
function emitRoom(room) { io.to(room.code).emit("room:update", publicRoom(room)); }
function playerFor(room, socket) { return room.players.find(p=>p.id===socket.data.playerId); }
function sendPrivate(room, player, event, payload) {
  const s=io.sockets.sockets.get(player.socketId);
  if(s) s.emit(event,payload);
}
function shuffle(a) {
  const x=[...a];
  for(let i=x.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[x[i],x[j]]=[x[j],x[i]];}
  return x;
}
function roleCounts(n) {
  if(n<5) return null;
  const mafia = n>=10?3:n>=7?2:1;
  const roles = ["doctor","detective",...Array(n-mafia-2).fill("citizen"),...Array(mafia).fill("mafia")];
  return shuffle(roles);
}
function roleName(r){return ({mafia:"المافيا",doctor:"الطبيب",detective:"المحقق",citizen:"مواطن"})[r]||r;}
function alive(room){return room.players.filter(p=>p.alive);}
function mafiaAlive(room){return alive(room).filter(p=>p.role==="mafia");}
function checkWin(room) {
  const a=alive(room), m=a.filter(p=>p.role==="mafia").length;
  if(m===0){room.status="finished";room.phase="finished";room.message="فاز المواطنون! تم القضاء على المافيا.";return true;}
  if(m>=a.length-m){room.status="finished";room.phase="finished";room.message="فازت المافيا! أصبحت تسيطر على المدينة.";return true;}
  return false;
}
function beginNight(room) {
  room.phase="night"; room.round += 1; room.actions={mafia:null,doctor:null,detective:null};
  room.votes={}; room.message=`بدأ الليل رقم ${room.round}. نفّذوا أدواركم السرية.`;
  emitRoom(room);
  for(const p of alive(room)){
    const candidates = p.role==="doctor" ? alive(room) : alive(room).filter(x=>x.id!==p.id);
    sendPrivate(room,p,"game:turn",{phase:"night",round:room.round,role:p.role,roleName:roleName(p.role),
      targets:candidates.map(x=>({id:x.id,name:x.name})),
      mafiaMates:room.players.filter(x=>x.role==="mafia"&&x.id!==p.id).map(x=>x.name)});
  }
}
function resolveNight(room) {
  const victim=room.actions.mafia;
  const saved=room.actions.doctor;
  if(victim && victim!==saved){
    const p=room.players.find(x=>x.id===victim);
    if(p&&p.alive){p.alive=false;room.message=`مع شروق الشمس، وُجد ${p.name} مقتولاً!`;}
  } else room.message="انتهى الليل دون ضحايا. يبدو أن الطبيب أنقذ الهدف!";
  for(const p of alive(room)){
    sendPrivate(room,p,"game:night-result",{message:room.message});
  }
  if(checkWin(room)){emitRoom(room);return;}
  room.phase="day"; room.votes={}; emitRoom(room);
}
function maybeResolveNight(room) {
  const living=alive(room);
  const needsM=mafiaAlive(room).length>0;
  const needsD=living.some(p=>p.role==="doctor");
  const needsI=living.some(p=>p.role==="detective");
  if((!needsM||room.actions.mafia)&&(!needsD||room.actions.doctor!==null)&&(!needsI||room.actions.detective!==null)){
    resolveNight(room);
  }
}
function finishVote(room) {
  const tally={};
  for(const target of Object.values(room.votes)) tally[target]=(tally[target]||0)+1;
  const entries=Object.entries(tally).sort((a,b)=>b[1]-a[1]);
  if(entries.length && (entries.length===1 || entries[0][1]!==entries[1][1])){
    const p=room.players.find(x=>x.id===entries[0][0]);
    if(p&&p.alive){p.alive=false;room.message=`صوّتت الأغلبية ضد ${p.name} وتم إخراجه من اللعبة. كان دوره: ${roleName(p.role)}.`;}
  } else room.message="انتهى التصويت بالتعادل. لم يتم إخراج أي لاعب.";
  if(checkWin(room)){emitRoom(room);return;}
  room.phase="day"; room.message += " يستعد الجميع لليل التالي.";
  emitRoom(room);
}
io.on("connection", socket=>{
  socket.on("room:create", ({name}, cb)=>{
    name=String(name||"").trim().slice(0,20);
    if(!name) return cb?.({error:"اكتب اسمك أولاً."});
    let c; do{c=code();}while(rooms.has(c));
    const p={id:uid(),socketId:socket.id,name,alive:true,connected:true,ready:true};
    const room={code:c,hostId:p.id,players:[p],status:"lobby",phase:"lobby",round:0,settings:{maxPlayers:12},actions:{},votes:{},message:"بانتظار انضمام الأصدقاء."};
    rooms.set(c,room);socket.join(c);socket.data={roomCode:c,playerId:p.id};
    cb?.({room:publicRoom(room),playerId:p.id});emitRoom(room);
  });
  socket.on("room:join", ({code:c,name}, cb)=>{
    c=String(c||"").trim().toUpperCase();name=String(name||"").trim().slice(0,20);
    const room=rooms.get(c);
    if(!room) return cb?.({error:"رمز الغرفة غير صحيح."});
    if(!name) return cb?.({error:"اكتب اسمك أولاً."});
    if(room.status!=="lobby") return cb?.({error:"اللعبة بدأت بالفعل."});
    if(room.players.length>=12) return cb?.({error:"الغرفة ممتلئة (12 لاعباً)."});
    if(room.players.some(p=>p.name.toLowerCase()===name.toLowerCase())) return cb?.({error:"هذا الاسم مستخدم في الغرفة."});
    const p={id:uid(),socketId:socket.id,name,alive:true,connected:true,ready:true};
    room.players.push(p);socket.join(c);socket.data={roomCode:c,playerId:p.id};
    cb?.({room:publicRoom(room),playerId:p.id});emitRoom(room);
  });
  socket.on("room:start",(_,cb)=>{
    const room=rooms.get(socket.data.roomCode),p=room&&playerFor(room,socket);
    if(!room||!p) return cb?.({error:"لم يتم العثور على الغرفة."});
    if(p.id!==room.hostId) return cb?.({error:"مدير الغرفة فقط يستطيع بدء اللعبة."});
    if(room.players.length<5) return cb?.({error:"تحتاج اللعبة إلى 5 لاعبين على الأقل."});
    const roles=roleCounts(room.players.length);
    room.players.forEach((x,i)=>{x.role=roles[i];x.alive=true;});
    room.status="playing";room.round=0;cb?.({ok:true});beginNight(room);
  });
  socket.on("game:action",({targetId},cb)=>{
    const room=rooms.get(socket.data.roomCode),p=room&&playerFor(room,socket);
    if(!room||!p||room.status!=="playing"||room.phase!=="night"||!p.alive) return cb?.({error:"لا يمكنك تنفيذ هذا الإجراء الآن."});
    const target=room.players.find(x=>x.id===targetId&&x.alive);
    if(!target) return cb?.({error:"اللاعب المختار غير متاح."});
    if(p.role==="mafia"){
      if(room.actions.mafia) return cb?.({error:"اختيار المافيا تم بالفعل."});
      room.actions.mafia=targetId;
    } else if(p.role==="doctor"){
      if(room.actions.doctor!==undefined) return cb?.({error:"اختيار الطبيب تم بالفعل."});
      room.actions.doctor=targetId;
    } else if(p.role==="detective"){
      if(room.actions.detective!==undefined) return cb?.({error:"التحقيق تم بالفعل."});
      room.actions.detective=targetId;
      sendPrivate(room,p,"game:investigation",{target:target.name,isMafia:target.role==="mafia",result:target.role==="mafia"?"هذا اللاعب من المافيا!":"هذا اللاعب ليس من المافيا."});
    } else return cb?.({error:"ليس لديك إجراء ليلي."});
    cb?.({ok:true});maybeResolveNight(room);
  });
  socket.on("game:vote",({targetId},cb)=>{
    const room=rooms.get(socket.data.roomCode),p=room&&playerFor(room,socket);
    if(!room||!p||room.phase!=="day"||!p.alive) return cb?.({error:"التصويت غير متاح الآن."});
    const target=room.players.find(x=>x.id===targetId&&x.alive&&x.id!==p.id);
    if(!target) return cb?.({error:"اختيار التصويت غير صالح."});
    room.votes[p.id]=targetId;cb?.({ok:true});
    const voters=alive(room).length;
    if(Object.keys(room.votes).length>=voters) finishVote(room);
    else {room.message=`تم استلام ${Object.keys(room.votes).length} من ${voters} أصوات.`;emitRoom(room);}
  });
  socket.on("game:next-night",(_,cb)=>{
    const room=rooms.get(socket.data.roomCode),p=room&&playerFor(room,socket);
    if(!room||!p||p.id!==room.hostId) return cb?.({error:"مدير الغرفة فقط يستطيع بدء الليل."});
    if(room.status!=="playing"||room.phase!=="day") return cb?.({error:"لا يمكن بدء الليل الآن."});
    beginNight(room);cb?.({ok:true});
  });
  socket.on("disconnect",()=>{
    const room=rooms.get(socket.data.roomCode);if(!room)return;
    const p=playerFor(room,socket);if(p){p.connected=false;emitRoom(room);}
  });
});
const PORT=process.env.PORT||3000;
server.listen(PORT,()=>console.log(`Mafia server listening on ${PORT}`));