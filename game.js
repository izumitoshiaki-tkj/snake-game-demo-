// public/game.js (FULL — smooth movement + eat flash/scale + particles + death reset visual + continue/leave UI)
const socket = io();

// UI elements
const statusEl = document.getElementById('status');
const roomTitle = document.getElementById('roomTitle');
const playersCount = document.getElementById('playersCount');
const myIdText = document.getElementById('myIdText');
const skinSelect = document.getElementById('skinSelect');

// preview swatch (optional)
const sw1 = document.createElement('div');
sw1.style.width = '36px';
sw1.style.height = '28px';
sw1.style.borderRadius = '6px';
sw1.style.boxShadow = 'inset 0 -2px 6px rgba(0,0,0,0.4)';
const card = document.querySelector('.card') || document.body;
card.appendChild(sw1);

skinSelect.addEventListener('change', updatePreview);
function updatePreview(){
  const v = skinSelect.value;
  if(v==='solid') sw1.style.background='linear-gradient(0deg,#4ade80,#10b981)';
  if(v==='stripe') sw1.style.background='repeating-linear-gradient(45deg,#60a5fa 0 6px,#1e3a8a 6px 12px)';
  if(v==='gradient') sw1.style.background='linear-gradient(90deg,#f97316,#f43f5e)';
  if(v==='pixel') sw1.style.background='linear-gradient(180deg,#f4f0d6,#c084fc)';
}
updatePreview();

// canvas + rendering
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// interpolation state
let lastState = null;
let curState = null;
let lastT = 0;
let curT = 0;

// particles
let particles = [];

// local meta
let myRoom = null;
let myId = null;
let mySkin = skinSelect.value;

// helper
function lerp(a,b,t){ return a + (b-a) * t; }

// ---------- death modal (Continue / Leave) ----------
const deathModal = document.createElement('div');
deathModal.style.position = 'fixed';
deathModal.style.left = '0';
deathModal.style.top = '0';
deathModal.style.width = '100%';
deathModal.style.height = '100%';
deathModal.style.display = 'none';
deathModal.style.alignItems = 'center';
deathModal.style.justifyContent = 'center';
deathModal.style.background = 'rgba(0,0,0,0.45)';
deathModal.style.zIndex = '9999';

const modalCard = document.createElement('div');
modalCard.style.background = '#0f1724';
modalCard.style.padding = '18px';
modalCard.style.borderRadius = '10px';
modalCard.style.boxShadow = '0 8px 30px rgba(0,0,0,0.6)';
modalCard.style.color = '#e6eef6';
modalCard.style.textAlign = 'center';
modalCard.style.minWidth = '260px';
modalCard.innerHTML = `<div style="font-weight:700;margin-bottom:8px">You died</div>
  <div style="color:#9aa4b2;margin-bottom:14px">What do you want to do?</div>`;
const btnContinue = document.createElement('button');
btnContinue.textContent = 'Continue (Respawn)';
btnContinue.style.margin = '6px';
btnContinue.style.padding = '8px 12px';
btnContinue.style.border = '0';
btnContinue.style.borderRadius = '8px';
btnContinue.style.background = '#1f6feb';
btnContinue.style.color = '#fff';
const btnLeave = document.createElement('button');
btnLeave.textContent = 'Leave Room';
btnLeave.style.margin = '6px';
btnLeave.style.padding = '8px 12px';
btnLeave.style.border = '0';
btnLeave.style.borderRadius = '8px';
btnLeave.style.background = '#b91c1c';
btnLeave.style.color = '#fff';

modalCard.appendChild(btnContinue);
modalCard.appendChild(btnLeave);
deathModal.appendChild(modalCard);
document.body.appendChild(deathModal);

btnContinue.addEventListener('click', ()=>{
  deathModal.style.display = 'none';
  if (!myRoom) return;
  // ask server to respawn immediately (server will check alive=false)
  socket.emit('requestRespawn', { room: myRoom });
  statusEl.textContent = 'Respawning...';
});

btnLeave.addEventListener('click', ()=>{
  deathModal.style.display = 'none';
  if (!myRoom) return;
  socket.emit('leaveRoom', { room: myRoom });
  myRoom = null;
  roomTitle.textContent = 'Not in room';
  playersCount.textContent = '0';
  myIdText.textContent = 'no id';
  lastState = curState = null;
  const sl = document.getElementById('scoreList');
  if (sl) sl.innerHTML = '';
  statusEl.textContent = 'Left room';
});

// create/join/leave functions
function createRoom(){
  const r = document.getElementById('roomName').value.trim();
  const name = document.getElementById('playerName').value.trim() || 'Player';
  mySkin = skinSelect.value;
  if(!r){ statusEl.textContent='Masukkan nama room'; return; }
  socket.emit('createRoom',{ room: r, name, skin: mySkin });
  statusEl.textContent='Creating...';
}
function joinRoom(){
  const r = document.getElementById('roomName').value.trim();
  const name = document.getElementById('playerName').value.trim() || 'Player';
  mySkin = skinSelect.value;
  if(!r){ statusEl.textContent='Masukkan nama room'; return; }
  socket.emit('joinRoom',{ room: r, name, skin: mySkin });
  statusEl.textContent='Joining...';
}
function leaveRoom(){
  if(!myRoom) return;
  socket.emit('leaveRoom', { room: myRoom });
  myRoom = null;
  roomTitle.textContent = 'Not in room';
  playersCount.textContent = '0';
  myIdText.textContent = 'no id';
  lastState = curState = null;
  const sl = document.getElementById('scoreList');
  if (sl) sl.innerHTML = '';
}

// networking handlers
socket.on('connect', ()=> statusEl.textContent = 'Connected to server');

socket.on('roomError', msg => {
  statusEl.textContent = msg;
});

socket.on('joinedRoom', d => {
  myRoom = d.room;
  myId = d.id;
  mySkin = skinSelect.value;
  roomTitle.textContent = `Room: ${myRoom} • ID: ${myId}`;
  myIdText.textContent = myId;
  statusEl.textContent = 'In room';
  socket.emit('setSkin', { room: myRoom, skin: mySkin });
});

// players list (optional)
socket.on('roomPlayers', (list)=>{
  playersCount.textContent = Object.keys(list).length;
});

// scoreboard update
socket.on('scoreboardUpdate', (sb) => {
  const list = document.getElementById('scoreList');
  if (!list) return;
  list.innerHTML = "";
  const arr = Object.entries(sb || {}).map(([id, o]) => ({ id, name: o.name, score: o.score || 0 }));
  arr.sort((a,b) => b.score - a.score);
  for (const p of arr){
    const li = document.createElement('li');
    li.textContent = `${p.name} — ${p.score}`;
    if (p.id === myId) li.style.fontWeight = '700';
    list.appendChild(li);
  }
});

// server sends authoritative state each tick
socket.on('state', s => {
  // preserve previous state
  lastState = curState ? structuredClone(curState) : null;
  lastT = curT;
  curState = structuredClone(s); // clone to allow attaching anim data
  curT = performance.now();

  // ensure animation storage
  if(!curState.snakesAnim) curState.snakesAnim = {};

  // detect eat -> spawn particles + mark scale animation for eating snake
  if(lastState){
    const lastMap = {};
    for(const p of lastState.snakes) lastMap[p.id] = p.body.length;
    for(const p of curState.snakes){
      const prevLen = lastMap[p.id] || 0;
      if(p.body.length > prevLen){
        // particle burst at food
        spawnEatParticles(curState.food.x, curState.food.y);

        // mark scale animation for this snake id
        curState.snakesAnim[p.id] = {
          scale: 1.35,   // start scale
          decay: 0.045  // per-frame decay (client-side)
        };

        // break after first detected eat (we already spawned particles)
        break;
      }
    }
  }
});

// handle server death event (immediate visual)
socket.on('playerDied', ({ id, x, y }) => {
  // spawn death particles at server-grid pos
  spawnDeathParticles(x, y);

  // if the death concerned this client, show modal
  if (id === myId) {
    // show modal (allow continue or leave)
    deathModal.style.display = 'flex';
    statusEl.textContent = 'You died';
  }
});

// handle respawn (server tells new snake); we'll just keep rendering from next state
socket.on('playerRespawn', ({ id, snake }) => {
  // optional: small flash or sound — here we spawn some particles to indicate respawn
  if (!curState || !curState.grid) return;
  // if server provided snake pos we can use that; else ignore
  if (snake && snake[0]) {
    const nx = snake[0].x;
    const ny = snake[0].y;
    spawnRespawnParticles(nx, ny);
  }
  if (id === myId) {
    statusEl.textContent = 'Respawned';
  }
});

// input mapping
const keys = { ArrowLeft:'L', ArrowRight:'R', ArrowUp:'U', ArrowDown:'D', a:'L', d:'R', w:'U', s:'D' };
window.addEventListener('keydown', e=>{
  const d = keys[e.key];
  if(!d || !myRoom) return;
  socket.emit('dir', { room: myRoom, dir: d });
});

// rendering loop (interpolated + scaled eat animation)
function render(){
  requestAnimationFrame(render);

  if(!curState){
    ctx.fillStyle = '#04050a';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = '#8492a6';
    ctx.font = '16px sans-serif';
    ctx.fillText('Waiting for game state...', 20, 30);
    updateParticles();
    drawParticles();
    return;
  }

  const now = performance.now();

  // compute interpolation factor t in [0..1]
  let t = 0;
  if(lastState){
    const dt = Math.max(1, curT - lastT);
    const elapsed = now - curT;
    t = Math.min(1, Math.max(0, elapsed / dt));
  }

  // clear
  ctx.clearRect(0,0,canvas.width,canvas.height);

  const gridW = curState.grid.w, gridH = curState.grid.h;
  const cellW = canvas.width / gridW;
  const cellH = canvas.height / gridH;

  // background
  ctx.fillStyle = '#02030a';
  ctx.fillRect(0,0,canvas.width,canvas.height);

  // draw food (snap)
  const fx = curState.food.x * cellW + cellW*0.1;
  const fy = curState.food.y * cellH + cellH*0.1;
  const fw = cellW*0.8, fh = cellH*0.8;
  ctx.save();
  ctx.shadowColor = 'rgba(255,215,80,0.9)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#ffd166';
  roundRect(ctx, fx-2, fy-2, fw+4, fh+4, 4);
  ctx.fill();
  ctx.restore();

  // draw snakes with interpolation + scale animation
  for(const s of curState.snakes){
    const lastSnake = lastState ? lastState.snakes.find(x=>x.id===s.id) : null;

    // prepare animation object (from curState.snakesAnim)
    const anim = curState.snakesAnim && curState.snakesAnim[s.id] ? curState.snakesAnim[s.id] : null;

    // alive flag from server
    const alive = (typeof s.alive === 'undefined') ? true : !!s.alive;

    for(let i=0;i<s.body.length;i++){
      const curSeg = s.body[i];
      let x = curSeg.x, y = curSeg.y;

      if(lastSnake && lastSnake.body[i]){
        const lastSeg = lastSnake.body[i];
        x = lerp(lastSeg.x, curSeg.x, t);
        y = lerp(lastSeg.y, curSeg.y, t);
      } else if(lastSnake && lastSnake.body.length>0){
        const lastHead = lastSnake.body[0];
        x = lerp(lastHead.x, curSeg.x, t);
        y = lerp(lastHead.y, curSeg.y, t);
      }

      const px = x * cellW, py = y * cellH;
      const skin = (s.skin || s.color || '#6ee7b7');

      // pass anim only for head (idx===0) or whole body if you prefer
      const segAnim = (i === 0 && anim) ? anim : null;

      if (!alive) {
        drawSegmentDead(ctx, px, py, cellW, cellH);
      } else {
        drawSegment(ctx, px, py, cellW, cellH, s, i, skin, segAnim);
      }
    }

    // highlight my head
    if(s.id === myId){
      const head = s.body[0];
      const hx = head.x * cellW, hy = head.y * cellH;
      ctx.strokeStyle = 'rgba(255,255,255,0.18)';
      ctx.lineWidth = 2;
      roundRect(ctx, hx+1, hy+1, cellW-2, cellH-2, 4);
      ctx.stroke();
    }
  }

  updateParticles();
  drawParticles();
}

// drawSegment / skins with optional scale animation
function drawSegment(ctx, px, py, w, h, snake, idx, defaultColor, anim){
  // determine scale
  let scale = 1;
  if(anim && typeof anim.scale === 'number'){
    scale = anim.scale;
    // decay scale toward 1
    anim.scale -= (anim.decay || 0.035);
    if(anim.scale < 1) anim.scale = 1;
  }

  ctx.save();
  // translate to segment center, apply scale, draw relative
  ctx.translate(px + w/2, py + h/2);
  ctx.scale(scale, scale);
  ctx.translate(-w/2, -h/2);

  // skin selection priority
  let skinType = defaultColor;
  if(snake.id === myId){
    skinType = (snake.skinClient || mySkin || defaultColor);
  } else if(snake.skin){
    skinType = snake.skin;
  } else {
    skinType = defaultColor;
  }

  const token = (typeof skinType === 'string' && ['solid','stripe','gradient','pixel'].includes(skinType)) ? skinType : null;

  if(token === 'solid'){
    ctx.fillStyle = '#34d399';
    roundRect(ctx, 1, 1, w-2, h-2, 6);
    ctx.fill();
  } else if(token === 'stripe'){
    ctx.save();
    const stripeW = Math.max(4, Math.floor(w/6));
    for(let sx=-w; sx<w*2; sx+=stripeW*2){
      ctx.fillStyle = 'rgba(96,165,250,0.85)';
      ctx.fillRect(sx,0,stripeW,h);
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 1;
    roundRect(ctx, 1,1,w-2,h-2,6);
    ctx.stroke();
  } else if(token === 'gradient'){
    const g = ctx.createLinearGradient(0,0,w,h);
    g.addColorStop(0,'#f97316');
    g.addColorStop(1,'#ef4444');
    ctx.fillStyle = g;
    roundRect(ctx,1,1,w-2,h-2,6);
    ctx.fill();

    if(idx === 0){
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      roundRect(ctx, 2, 2, w/2, h/2, 4);
      ctx.fill();
      ctx.restore();
    }
  } else if(token === 'pixel'){
    const block = Math.max(2, Math.floor(w/4));
    ctx.save();
    for(let rx=0; rx<w; rx+=block){
      for(let ry=0; ry<h; ry+=block){
        ctx.fillStyle = ((rx+ry)/block)%2 ? '#ffd966' : '#c084fc';
        ctx.fillRect(rx,ry,block-1,block-1);
      }
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    roundRect(ctx, 1,1, w-2, h-2, 4);
    ctx.stroke();
  } else {
    ctx.fillStyle = skinType || '#60a5fa';
    roundRect(ctx,1,1,w-2,h-2,6);
    ctx.fill();
  }

  ctx.restore();
}

// dead segment renderer (faded / cracked)
function drawSegmentDead(ctx, px, py, w, h){
  ctx.save();
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = '#ff6b6b';
  roundRect(ctx, px+1, py+1, w-2, h-2, 6);
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
}

function roundRect(ctx,x,y,w,h,r){
  if(typeof r==='undefined') r=6;
  ctx.beginPath();
  ctx.moveTo(x+r,y);
  ctx.arcTo(x+w,y,x+w,y+h,r);
  ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);
  ctx.arcTo(x,y,x+w,y,r);
  ctx.closePath();
}

// particles when eat (burst)
function spawnEatParticles(gridX, gridY){
  if(!curState) return;
  const cellW = canvas.width / curState.grid.w;
  const cellH = canvas.height / curState.grid.h;
  const cx = gridX * cellW + cellW/2;
  const cy = gridY * cellH + cellH/2;
  for(let i=0;i<28;i++){
    particles.push({
      x: cx,
      y: cy,
      vx: (Math.random()-0.5)*4,
      vy: (Math.random()-0.8)*4,
      life: 50 + Math.floor(Math.random()*30),
      col: `hsl(${Math.floor(Math.random()*60)+30}, 90%, ${50+Math.random()*10}%)`,
      size: 2 + Math.random()*3
    });
  }
}

// particles when death (explosion)
function spawnDeathParticles(gridX, gridY){
  if(!curState) return;
  const cellW = canvas.width / curState.grid.w;
  const cellH = canvas.height / curState.grid.h;
  const cx = gridX * cellW + cellW/2;
  const cy = gridY * cellH + cellH/2;
  for(let i=0;i<48;i++){
    particles.push({
      x: cx,
      y: cy,
      vx: (Math.random()-0.5)*6,
      vy: (Math.random()-0.5)*6,
      life: 40 + Math.floor(Math.random()*30),
      col: `rgba(${200+Math.floor(Math.random()*55)}, ${30+Math.floor(Math.random()*80)}, ${30+Math.floor(Math.random()*80)}, 1)`,
      size: 2 + Math.random()*4
    });
  }
}

// respawn mini particles
function spawnRespawnParticles(gridX, gridY){
  if(!curState) return;
  const cellW = canvas.width / curState.grid.w;
  const cellH = canvas.height / curState.grid.h;
  const cx = gridX * cellW + cellW/2;
  const cy = gridY * cellH + cellH/2;
  for(let i=0;i<18;i++){
    particles.push({
      x: cx + (Math.random()-0.5)*6,
      y: cy + (Math.random()-0.5)*6,
      vx: (Math.random()-0.5)*2,
      vy: (Math.random()-0.5)*2,
      life: 30 + Math.floor(Math.random()*20),
      col: `hsl(${Math.floor(Math.random()*60)+10}, 80%, ${60+Math.random()*10}%)`,
      size: 1 + Math.random()*3
    });
  }
}

function updateParticles(){
  for(let i=particles.length-1;i>=0;i--){
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.vy += 0.06; // gravity subtle
    p.life--;
    p.size *= 0.986;
    if(p.life<=0 || p.size<0.3) particles.splice(i,1);
  }
}
function drawParticles(){
  for(const p of particles){
    ctx.beginPath();
    ctx.fillStyle = p.col;
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life/80));
    ctx.arc(p.x,p.y, p.size, 0, Math.PI*2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

// joinedRoom utility (ensure only single listener)
socket.on('joinedRoom', d=>{
  myRoom = d.room;
  myId = d.id;
  mySkin = skinSelect.value;
  socket.emit('setSkin', { room: myRoom, skin: mySkin });
  roomTitle.textContent = `Room: ${myRoom} • You: ${myId}`;
  myIdText.textContent = myId;
});

// start render
requestAnimationFrame(render);
