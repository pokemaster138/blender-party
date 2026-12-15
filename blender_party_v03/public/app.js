import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
import { OrbitControls } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/loaders/GLTFLoader.js';

const socket=io(); let hostInfo=null; let roomCode=null,isHost=false,room=null,deadline=null,tick=null,currentModel=null,renderer,scene,camera,controls,modelRoot=null,mode='material',revealed=false,addonToken='';
const $=id=>document.getElementById(id);
function msg(id,t){$(id).textContent=t}
function show(id,on=true){$(id).classList.toggle('hidden',!on)}
function emitAck(event,data){return new Promise(resolve=>socket.emit(event,data,resolve))}
function addChat(text,kind=''){const p=document.createElement('p');p.textContent=text;if(kind)p.className=kind;$('guessChat').append(p);$('guessChat').scrollTop=$('guessChat').scrollHeight}
socket.on('connect',()=>msg('connection','Conectado ao Blender Party'));
socket.on('disconnect',()=>msg('connection','Reconectando...'));
fetch('/api/host-info').then(r=>r.json()).then(info=>{hostInfo=info;}).catch(()=>{});
// Keep the free web service awake while the room owner keeps the game open.
setInterval(()=>fetch('/health',{cache:'no-store'}).catch(()=>{}),5*60*1000);
const params=new URLSearchParams(location.search);
if(params.get('room')) $('roomCode').value=params.get('room').toUpperCase();
$('create').onclick=async()=>{const r=await emitAck('room:create',{name:$('hostName').value,settings:{modelingSeconds:+$('modelTime').value,guessingSeconds:+$('guessTime').value,rounds:+$('rounds').value,allowPlayerWords:$('allowWords').checked,allowWireframe:$('allowWire').checked,themeList:$('hostThemes').value.split('\n').map(x=>x.trim()).filter(Boolean)}});if(!r.ok)return msg('entryMsg',r.error);isHost=true;roomCode=r.code;addonToken=r.addonToken;enterLobby(r.room)};
$('join').onclick=async()=>{const r=await emitAck('room:join',{code:$('roomCode').value,name:$('joinName').value});if(!r.ok)return msg('entryMsg',r.error);isHost=false;roomCode=$('roomCode').value.toUpperCase();addonToken=r.addonToken;enterLobby(r.room)};
function enterLobby(r){
 room=r;show('entry',false);show('lobby');show('game',false);renderRoom(r);
 const base=(hostInfo?.publicUrl || location.origin).replace(/\/$/,'');
 $('inviteLink').value=base+'/?room='+encodeURIComponent(roomCode);
 $('serverUrl').textContent=base;
 $('inviteHelp').textContent='Este link funciona pela internet. Seus amigos só precisam de um navegador.';
 $('addonToken').textContent=addonToken;
}
function renderRoom(r){room=r;$('roomLabel').textContent=r.code;$('players').innerHTML='';r.players.forEach(p=>{const li=document.createElement('li');li.textContent=`${p.name} — ${p.score} pontos ${p.connected?'':'(desconectado)'}`;$('players').append(li)});
 show('hostControls',isHost);show('wordBox',r.settings.allowPlayerWords);document.querySelectorAll('[data-mode=wire],[data-mode=both],[data-mode=vertices]').forEach(b=>b.classList.toggle('hidden',!r.settings.allowWireframe));$('editModel').value=r.settings.modelingSeconds;$('editGuess').value=r.settings.guessingSeconds;$('editRounds').value=r.settings.rounds;$('editWords').checked=r.settings.allowPlayerWords;$('editWire').checked=r.settings.allowWireframe;$('editThemes').value=(r.settings.themeList||[]).join('\n');
 $('start').classList.toggle('hidden',!isHost||r.phase!=='lobby');show('gameHostActions',isHost);$('nextGame').classList.toggle('hidden',!isHost||r.phase!=='round-end'||r.round>=r.totalRounds);$('finishModelingGame').classList.toggle('hidden',!isHost||r.phase!=='modeling');$('closeRoomGame').classList.toggle('hidden',!isHost);
 if(r.phase!=='lobby'){show('lobby',false);show('game');}}
socket.on('room:update',renderRoom);
socket.on('room:closed',d=>{clearInterval(tick);alert(d.reason||'Sala encerrada.');location.href=location.pathname});
$('copyCode').onclick=()=>navigator.clipboard.writeText(roomCode);
$('copyLink').onclick=()=>navigator.clipboard.writeText($('inviteLink').value);
$('copyAddonToken').onclick=()=>navigator.clipboard.writeText(addonToken);$('copyServer').onclick=()=>navigator.clipboard.writeText($('serverUrl').textContent);
$('addWord').onclick=async()=>{const r=await emitAck('word:add',{code:roomCode,word:$('word').value});msg('wordMsg',r.ok?'Tema enviado!':r.error);if(r.ok)$('word').value=''};
$('saveSettings').onclick=async()=>{const r=await emitAck('host:settings',{code:roomCode,settings:{modelingSeconds:+$('editModel').value,guessingSeconds:+$('editGuess').value,rounds:+$('editRounds').value,allowPlayerWords:$('editWords').checked,allowWireframe:$('editWire').checked,themeList:$('editThemes').value.split('\n').map(x=>x.trim()).filter(Boolean)}});alert(r.ok?'Configurações salvas.':r.error)};
$('start').onclick=async()=>{const r=await emitAck('host:start',{code:roomCode});if(!r.ok)alert(r.error)};
$('finishModelingGame').onclick=async()=>{const r=await emitAck('host:finish-modeling',{code:roomCode});if(!r.ok)alert(r.error);else msg('phaseInfo','Encerrando modelagem e aguardando os envios do Blender...')};
$('nextGame').onclick=async()=>{const r=await emitAck('host:next',{code:roomCode});if(!r.ok)alert(r.error)};
async function closeRoomFromHost(){if(!confirm('Encerrar a sala para todos os jogadores?'))return;const r=await emitAck('room:close',{code:roomCode});if(!r.ok)alert(r.error)}
$('closeRoom').onclick=closeRoomFromHost;$('closeRoomGame').onclick=closeRoomFromHost;
socket.on('prompt',p=>{show('promptBox');$('prompt').textContent=p.prompt;msg('phaseTitle','Modelagem');msg('phaseInfo',`Rodada ${p.round}: modele no Blender`);deadline=Date.now()+p.modelingSeconds*1000;startClock()});
socket.on('modeling:finish-request',()=>msg('phaseInfo','O dono encerrou a modelagem. O addon está enviando seu modelo...'));
socket.on('model:show',m=>{currentModel=m;revealed=false;show('promptBox',false);show('reveal',false);show('results',false);show('viewerBox');$('modelTitle').textContent=`Modelo de ${m.playerName}`;$('modelCounter').textContent=`Modelo ${room.currentModelIndex+1} de ${room.models.length}`;$('guess').value='';msg('guessMsg','');$('guessChat').innerHTML='';$('solvedStatus').textContent='';const own=m.playerId===socket.id;$('guess').disabled=own;$('sendGuess').disabled=own;if(own)msg('guessMsg','Este é seu modelo. Você não pode adivinhar.');deadline=Date.now()+m.seconds*1000;startClock();loadModel(m.url)});
socket.on('model:reveal',d=>{revealed=true;show('reveal');$('reveal').textContent=`Resposta: ${d.prompt} — criado por ${d.playerName}`;$('guess').disabled=true;$('sendGuess').disabled=true});
socket.on('guess:chat',d=>addChat(`${d.playerName}: ${d.text}`));
socket.on('guess:solved',d=>{msg('solvedStatus',`${d.playerName} acertou!`);addChat(`${d.playerName} acertou!`,'system')});
socket.on('guess:private-result',d=>{addChat(`Você: ${d.text} — correto! +10 pontos`, 'solved');$('guess').disabled=true;$('sendGuess').disabled=true;msg('guessMsg','Você acertou! Não pode enviar outra resposta neste modelo.')});
socket.on('round:end',d=>{show('viewerBox',false);show('promptBox',false);show('reveal',false);show('results');$('results').innerHTML='<h2>Fim da rodada</h2>'+d.scores.sort((a,b)=>b.score-a.score).map(p=>`<p>${escapeHtml(p.name)} — ${p.score} pontos</p>`).join('');msg('phaseTitle','Placar');msg('phaseInfo',`Rodada ${d.round} concluída`)});
$('sendGuess').onclick=async()=>{const text=$('guess').value;const r=await emitAck('guess:submit',{code:roomCode,guess:text});if(!r.ok)msg('guessMsg',r.error||'Erro');else if(!r.correct){msg('guessMsg','Resposta enviada. Tente novamente!');$('guess').value=''}};
$('guess').addEventListener('keydown',e=>{if(e.key==='Enter')$('sendGuess').click()});
function startClock(){clearInterval(tick);const update=()=>{const s=Math.max(0,Math.ceil((deadline-Date.now())/1000));$('timer').textContent=`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`};update();tick=setInterval(update,250)}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function initViewer(){const canvas=$('view');renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false});renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.setSize(canvas.clientWidth,canvas.clientHeight,false);renderer.outputColorSpace=THREE.SRGBColorSpace;scene=new THREE.Scene();scene.background=new THREE.Color(0x171b22);camera=new THREE.PerspectiveCamera(45,canvas.clientWidth/canvas.clientHeight,.01,1000);camera.position.set(3,2.5,4);controls=new OrbitControls(camera,canvas);controls.enableDamping=true;scene.add(new THREE.HemisphereLight(0xffffff,0x394052,2));const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(4,6,5);scene.add(light);const grid=new THREE.GridHelper(10,10,0x414b5c,0x29313d);scene.add(grid);const animate=()=>{requestAnimationFrame(animate);controls.update();renderer.render(scene,camera)};animate();new ResizeObserver(()=>{const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false)}).observe(canvas)}
function loadModel(url){if(!renderer)initViewer();if(modelRoot)scene.remove(modelRoot);new GLTFLoader().load(url,g=>{modelRoot=g.scene;scene.add(modelRoot);const box=new THREE.Box3().setFromObject(modelRoot);const size=box.getSize(new THREE.Vector3());const center=box.getCenter(new THREE.Vector3());modelRoot.position.sub(center);const max=Math.max(size.x,size.y,size.z)||1;camera.position.set(max*1.8,max*1.4,max*1.8);controls.target.set(0,0,0);controls.update();applyMode()},undefined,e=>msg('guessMsg','Não foi possível carregar o modelo: '+e.message))}
function applyMode(){if(!modelRoot)return;modelRoot.traverse(o=>{if(!o.isMesh)return;const original=o.userData.bpOriginalMaterial;if(!original)o.userData.bpOriginalMaterial=o.material.clone();o.material=o.userData.bpOriginalMaterial.clone();if(mode==='solid'){o.material=new THREE.MeshStandardMaterial({color:0xb8bdc7,roughness:.85})}else if(mode==='wire'){o.material=new THREE.MeshBasicMaterial({color:0x9b8cff,wireframe:true})}else if(mode==='both'){o.material=new THREE.MeshStandardMaterial({color:0x9ba4b4,roughness:.8});const wire=new THREE.LineSegments(new THREE.WireframeGeometry(o.geometry),new THREE.LineBasicMaterial({color:0x17121f}));wire.name='BP_WireOverlay';o.add(wire)}else if(mode==='vertices'){o.visible=false;const points=new THREE.Points(o.geometry,new THREE.PointsMaterial({color:0x9b8cff,size:0.045,sizeAttenuation:true}));points.name='BP_Vertices';o.parent.add(points);points.position.copy(o.getWorldPosition(new THREE.Vector3()));points.quaternion.copy(o.getWorldQuaternion(new THREE.Quaternion()));points.scale.copy(o.getWorldScale(new THREE.Vector3()));}else if(mode==='faces'){o.material=new THREE.MeshStandardMaterial({color:0xb8bdc7,roughness:1,flatShading:true,side:THREE.DoubleSide})}})}
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;document.querySelectorAll('[data-mode]').forEach(x=>x.classList.toggle('active',x===b));if(modelRoot){ // reload material mode cleanly to avoid stacking overlays
const url=currentModel?.url;if(url)loadModel(url);
}});
