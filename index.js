// index.js — Multiplayer Snake Server (collision + reset score on death + respawn)
// (updated: emit playerDied BEFORE marking alive=false to avoid explosion delay)
// plus support for client-requested respawn ("requestRespawn")

const express = require("express");
const app = express();
const http = require("http").createServer(app);
const io = require("socket.io")(http, {
  cors: { origin: "*" }
});

app.use(express.static("public"));

// -------------------------------
// ROOM & GAME STATE + SCOREBOARD
// -------------------------------
const rooms = {}; // { roomName: { players:{id:{...}}, grid:{}, food:{}, interval, scoreboard:{} } }

const GRID_W = 32;
const GRID_H = 20;
const TICK_MS = 100;      // 10 FPS
const RESPAWN_MS = 1200;  // respawn delay in ms

// helper: spawn food avoiding snakes
function spawnFoodAvoiding(snakes) {
  const triesMax = 500;
  for (let tries = 0; tries < triesMax; tries++) {
    const nx = Math.floor(Math.random() * GRID_W);
    const ny = Math.floor(Math.random() * GRID_H);
    let ok = true;
    for (const s of snakes) {
      for (const seg of s) {
        if (seg.x === nx && seg.y === ny) { ok = false; break; }
      }
      if (!ok) break;
    }
    if (ok) return { x: nx, y: ny };
  }
  return { x: 0, y: 0 };
}

function createRoomIfNotExist(room) {
  if (rooms[room]) return;
  rooms[room] = {
    players: {}, // id -> { name, snake: [{x,y}], dir, skin, alive }
    grid: { w: GRID_W, h: GRID_H },
    food: { x: Math.floor(Math.random() * GRID_W), y: Math.floor(Math.random() * GRID_H) },
    scoreboard: {} // id -> { name, score }
  };

  rooms[room].interval = setInterval(() => gameTick(room), TICK_MS);
}

// respawn function
function respawnPlayer(room, id) {
  const r = rooms[room];
  if (!r || !r.players[id]) return;

  // gather occupied segments
  const occupied = [];
  for (const pid in r.players) {
    const p = r.players[pid];
    if (p && p.snake) for (const seg of p.snake) occupied.push(seg);
  }

  let pos = null;
  const triesMax = 500;
  for (let tries = 0; tries < triesMax; tries++) {
    const nx = Math.floor(Math.random() * GRID_W);
    const ny = Math.floor(Math.random() * GRID_H);
    if (nx === r.food.x && ny === r.food.y) continue;
    let conflict = false;
    for (const s of occupied) {
      if (s.x === nx && s.y === ny) { conflict = true; break; }
    }
    if (!conflict) { pos = { x: nx, y: ny }; break; }
  }
  if (!pos) pos = { x: 1, y: 1 };

  r.players[id].snake = [
    { x: pos.x, y: pos.y },
    { x: Math.max(0, pos.x - 1), y: pos.y },
    { x: Math.max(0, pos.x - 2), y: pos.y }
  ];
  r.players[id].dir = "R";
  r.players[id].alive = true;

  // notify clients
  io.to(room).emit("playerRespawn", { id, snake: r.players[id].snake });
  io.to(room).emit("roomPlayers", r.players);
  // scoreboard already updated at death to 0; no change here
}

// kill helper (mark dead, reset score, emit events, schedule respawn)
function killPlayer(room, id, cause = "collision") {
  const r = rooms[room];
  if (!r || !r.players[id]) return;
  const p = r.players[id];
  if (!p.alive) return; // already dead

  // compute head pos for visuals (use current head)
  const head = p.snake && p.snake[0] ? p.snake[0] : { x: 0, y: 0 };

  // reset scoreboard for this player immediately
  if (!r.scoreboard) r.scoreboard = {};
  if (!r.scoreboard[id]) r.scoreboard[id] = { name: p.name, score: 0 };
  r.scoreboard[id].score = 0;

  // 1) Emit scoreboard update and playerDied FIRST so clients can show explosion while snake still visible
  io.to(room).emit("scoreboardUpdate", r.scoreboard);
  io.to(room).emit("playerDied", { id, x: head.x, y: head.y, cause });

  // 2) Mark as dead after a tiny delay so the next state broadcast still contains the body (visuals)
  //    This avoids the client receiving a state where the body is already removed (which caused delayed explosion effect)
  setTimeout(() => {
    // safety: ensure player still exists
    if (r && r.players[id]) {
      r.players[id].alive = false;
      // also emit roomPlayers to update alive state if you want immediate reflection next tick
      io.to(room).emit("roomPlayers", r.players);
    }
  }, 40); // ~40ms delay — tweakable (30-60ms usually good)

  // schedule respawn (keeps original behavior)
  setTimeout(() => {
    // if room still exists and player still present, respawn
    if (rooms[room] && rooms[room].players[id]) {
      respawnPlayer(room, id);
    }
  }, RESPAWN_MS);
}

// ----------------------------------
// GAME TICK — update world + collisions
// ----------------------------------
function gameTick(room) {
  const r = rooms[room];
  if (!r) return;

  // compute new heads for alive players
  const newHeads = {}; // id -> head
  const willDie = new Set();

  for (const id in r.players) {
    const p = r.players[id];
    if (!p || !p.snake || !p.alive) continue;
    const head = { ...p.snake[0] };
    if (p.dir === "L") head.x--;
    if (p.dir === "R") head.x++;
    if (p.dir === "U") head.y--;
    if (p.dir === "D") head.y++;

    // wall collision => die (no wrap)
    if (head.x < 0 || head.x >= GRID_W || head.y < 0 || head.y >= GRID_H) {
      willDie.add(id);
      continue;
    }

    newHeads[id] = head;
  }

  // detect head-on collisions (multiple heads at same cell)
  const posMap = {};
  for (const id in newHeads) {
    const h = newHeads[id];
    const key = `${h.x},${h.y}`;
    posMap[key] = posMap[key] || [];
    posMap[key].push(id);
  }
  for (const key in posMap) {
    const arr = posMap[key];
    if (arr.length > 1) {
      for (const id of arr) willDie.add(id);
    }
  }

  // build set of existing segments (pre-move)
  const existingSegs = [];
  for (const pid in r.players) {
    const p = r.players[pid];
    if (!p || !p.snake) continue;
    for (const seg of p.snake) existingSegs.push({ x: seg.x, y: seg.y, owner: pid });
  }

  // detect head -> body collisions
  for (const id in newHeads) {
    if (willDie.has(id)) continue;
    const head = newHeads[id];
    for (const seg of existingSegs) {
      if (seg.x === head.x && seg.y === head.y) {
        // if it's own tail and tail will move away this tick (and not eating), it's safe.
        const mySnake = r.players[id].snake;
        const myTail = mySnake[mySnake.length - 1];
        const isOwnTail = seg.owner === id && myTail.x === seg.x && myTail.y === seg.y;
        // detect whether this id will eat (head equals food)
        const willEat = (head.x === r.food.x && head.y === r.food.y);
        if (isOwnTail && !willEat) {
          // safe: tail will move away
          continue;
        }
        // otherwise collision => die
        willDie.add(id);
        break;
      }
    }
  }

  // apply moves & handle eating / dying
  for (const id in r.players) {
    const p = r.players[id];
    if (!p) continue;

    if (!p.alive) {
      // dead players don't move
      continue;
    }

    if (willDie.has(id)) {
      killPlayer(room, id, "collision");
      continue;
    }

    const head = newHeads[id];
    if (!head) continue; // safety

    p.snake.unshift(head);

    // eating?
    if (head.x === r.food.x && head.y === r.food.y) {
      // award score
      if (!r.scoreboard) r.scoreboard = {};
      if (!r.scoreboard[id]) r.scoreboard[id] = { name: p.name, score: 0 };
      r.scoreboard[id].score = (r.scoreboard[id].score || 0) + 1;

      // respawn food avoiding snakes
      const allSnakes = Object.values(r.players).map(pl => pl.snake || []);
      r.food = spawnFoodAvoiding(allSnakes);

      // broadcast scoreboard update
      io.to(room).emit("scoreboardUpdate", r.scoreboard);
      // do NOT pop tail (grow)
    } else {
      // normal move, pop tail
      p.snake.pop();
    }
  }

  // prepare state to send (include alive flag)
  const state = {
    grid: r.grid,
    food: r.food,
    snakes: Object.entries(r.players).map(([id, p]) => ({
      id,
      name: p.name,
      body: p.snake,
      skin: p.skin,
      alive: !!p.alive
    }))
  };

  io.to(room).emit("state", state);
}

// -------------------------------------------
// SOCKET HANDLING
// -------------------------------------------
io.on("connection", socket => {
  console.log("Client connected:", socket.id);

  // CREATE ROOM
  socket.on("createRoom", ({ room, name, skin }) => {
    if (!room) return socket.emit("roomError", "Room name required.");

    createRoomIfNotExist(room);

    if (rooms[room].players[socket.id]) {
      return socket.emit("roomError", "Already in this room.");
    }

    joinPlayer(room, socket, name, skin);
  });

  // JOIN ROOM
  socket.on("joinRoom", ({ room, name, skin }) => {
    if (!rooms[room]) {
      return socket.emit("roomError", "Room tidak ditemukan.");
    }
    joinPlayer(room, socket, name, skin);
  });

  // LEAVE
  socket.on("leaveRoom", ({ room }) => {
    leaveRoom(socket, room);
  });

  // CLIENT REQUEST RESPAWN (immediate)
  socket.on("requestRespawn", ({ room }) => {
    const r = rooms[room];
    if (!r) return;
    const p = r.players[socket.id];
    if (!p) return;
    // only allow if currently dead
    if (!p.alive) {
      respawnPlayer(room, socket.id);
    }
  });

  // PLAYER INPUT/DIRECTION
  socket.on("dir", ({ room, dir }) => {
    if (rooms[room] && rooms[room].players[socket.id]) {
      const token = typeof dir === "string" ? dir.toUpperCase() : dir;
      if (["L","R","U","D"].includes(token)) {
        rooms[room].players[socket.id].dir = token;
      } else {
        const map = { LEFT: "L", RIGHT: "R", UP: "U", DOWN: "D", left:"L", right:"R", up:"U", down:"D" };
        if (map[dir]) rooms[room].players[socket.id].dir = map[dir];
      }
    }
  });

  // SET SKIN
  socket.on("setSkin", ({ room, skin }) => {
    if (rooms[room] && rooms[room].players[socket.id]) {
      rooms[room].players[socket.id].skin = skin;
    }
  });

  // DISCONNECT
  socket.on("disconnect", () => {
    for (const room in rooms) {
      leaveRoom(socket, room);
    }
  });
});

// --------------------------------------------------
// JOIN PLAYER FUNCTION
// --------------------------------------------------
function joinPlayer(room, socket, name, skin) {
  const r = rooms[room];

  // choose a spawn pos that avoids current snakes
  const allSnakes = Object.values(r.players).map(p => p.snake || []);
  const pos = spawnFoodAvoiding(allSnakes);

  r.players[socket.id] = {
    name: name || "Player",
    snake: [
      { x: pos.x, y: pos.y },
      { x: Math.max(0, pos.x - 1), y: pos.y },
      { x: Math.max(0, pos.x - 2), y: pos.y }
    ],
    dir: "R",
    skin: skin || "solid",
    alive: true
  };

  // scoreboard entry
  if (!r.scoreboard) r.scoreboard = {};
  r.scoreboard[socket.id] = { name: r.players[socket.id].name, score: 0 };

  socket.join(room);

  socket.emit("joinedRoom", { room, id: socket.id });
  io.to(room).emit("roomPlayers", r.players);
  io.to(room).emit("scoreboardUpdate", r.scoreboard);

  console.log(socket.id, "joined room", room);
}

// --------------------------------------------------
// LEAVE ROOM FUNCTION
// --------------------------------------------------
function leaveRoom(socket, room) {
  const r = rooms[room];
  if (!r) return;

  if (r.players[socket.id]) {
    delete r.players[socket.id];
    socket.leave(room);
  }

  if (r.scoreboard && r.scoreboard[socket.id]) {
    delete r.scoreboard[socket.id];
    io.to(room).emit("scoreboardUpdate", r.scoreboard);
  }

  io.to(room).emit("roomPlayers", r.players);

  // destroy room if empty
  if (Object.keys(r.players || {}).length === 0) {
    clearInterval(r.interval);
    delete rooms[room];
    console.log("Room deleted:", room);
  }
}

// START SERVER
const PORT = process.env.PORT || 3000;
http.listen(PORT, () => console.log("Server running on", PORT));
