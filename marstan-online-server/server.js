const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer, WebSocket } = require("ws");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 3000);
const rooms = new Map();
const clients = new Map();

function makeCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = Array.from({ length: 6 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  } while (rooms.has(code));
  return code;
}

function send(ws, type, data = {}) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, ...data }));
  }
}

function publicPlayers(room) {
  return [...room.players.values()].map(p => ({
    id: p.id,
    name: p.name,
    ready: p.ready,
    connected: p.connected
  }));
}

function broadcast(room, type, data = {}) {
  for (const player of room.players.values()) {
    if (player.ws) send(player.ws, type, data);
  }
}

function roomSnapshot(room) {
  return {
    code: room.code,
    status: room.status,
    players: publicPlayers(room)
  };
}

function cleanName(value) {
  const name = String(value || "بازیکن").trim().replace(/[<>]/g, "").slice(0, 18);
  return name || "بازیکن";
}

function leaveRoom(ws) {
  const client = clients.get(ws);
  if (!client) return;
  clients.delete(ws);

  const room = rooms.get(client.roomCode);
  if (!room) return;

  const player = room.players.get(client.playerId);
  if (player) {
    player.connected = false;
    player.ws = null;
    broadcast(room, "player_disconnected", {
      playerId: player.id,
      players: publicPlayers(room)
    });
  }

  if ([...room.players.values()].every(p => !p.connected)) {
    room.emptyAt = Date.now();
  }
}

const server = http.createServer((req, res) => {
  let pathname = "/";
  try {
    pathname = new URL(req.url, "http://localhost").pathname;
  } catch {
    res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ service: "Marstan Online", status: "bad_request" }));
    return;
  }

  if (pathname === "/lobby" || pathname === "/lobby/") {
    fs.readFile(path.join(__dirname, "public", "lobby.html"), (err, html) => {
      if (err) {
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
        res.end("Lobby is temporarily unavailable.");
        return;
      }
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff"
      });
      res.end(html);
    });
    return;
  }

  if (pathname === "/" || pathname === "/health" || pathname === "/health/") {
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    });
    res.end(JSON.stringify({
      service: "Marstan Online",
      status: "ok",
      rooms: rooms.size,
      websocket: "/"
    }));
    return;
  }

  res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({
    service: "Marstan Online",
    status: "not_found",
    path: pathname
  }));
});

const wss = new WebSocketServer({
  server,
  maxPayload: 8 * 1024,
  perMessageDeflate: false
});

wss.on("connection", ws => {
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });

  ws.on("message", raw => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      send(ws, "error", { message: "پیام نامعتبر است." });
      return;
    }

    if (!msg || typeof msg.type !== "string") {
      send(ws, "error", { message: "نوع درخواست مشخص نیست." });
      return;
    }

    if (msg.type === "create_room") {
      if (clients.has(ws)) {
        send(ws, "error", { message: "شما از قبل داخل یک اتاق هستید." });
        return;
      }

      const code = makeCode();
      const playerId = crypto.randomUUID();
      const player = {
        id: playerId,
        name: cleanName(msg.name),
        ready: false,
        connected: true,
        ws
      };
      const room = {
        code,
        status: "waiting",
        players: new Map([[playerId, player]]),
        createdAt: Date.now(),
        emptyAt: null
      };

      rooms.set(code, room);
      clients.set(ws, { roomCode: code, playerId });
      send(ws, "room_created", {
        playerId,
        room: roomSnapshot(room)
      });
      return;
    }

    if (msg.type === "join_room") {
      if (clients.has(ws)) {
        send(ws, "error", { message: "شما از قبل داخل یک اتاق هستید." });
        return;
      }

      const code = String(msg.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
      const room = rooms.get(code);

      if (!room) {
        send(ws, "error", { message: "اتاقی با این کد پیدا نشد." });
        return;
      }
      if (room.players.size >= 2) {
        send(ws, "error", { message: "ظرفیت این اتاق تکمیل است." });
        return;
      }

      const playerId = crypto.randomUUID();
      const player = {
        id: playerId,
        name: cleanName(msg.name),
        ready: false,
        connected: true,
        ws
      };
      room.players.set(playerId, player);
      room.emptyAt = null;
      clients.set(ws, { roomCode: code, playerId });

      send(ws, "room_joined", {
        playerId,
        room: roomSnapshot(room)
      });
      broadcast(room, "room_updated", { room: roomSnapshot(room) });
      return;
    }

    const client = clients.get(ws);
    if (!client) {
      send(ws, "error", { message: "ابتدا باید وارد یک اتاق شوید." });
      return;
    }

    const room = rooms.get(client.roomCode);
    const player = room?.players.get(client.playerId);
    if (!room || !player) {
      send(ws, "error", { message: "اتاق دیگر در دسترس نیست." });
      return;
    }

    if (msg.type === "set_ready") {
      player.ready = Boolean(msg.ready);
      broadcast(room, "room_updated", { room: roomSnapshot(room) });

      if (room.players.size === 2 &&
          [...room.players.values()].every(p => p.ready && p.connected)) {
        room.status = "ready";
        broadcast(room, "both_ready", { room: roomSnapshot(room) });
      }
      return;
    }

    if (msg.type === "leave_room") {
      leaveRoom(ws);
      send(ws, "left_room");
      return;
    }

    send(ws, "error", { message: "این درخواست هنوز در نسخه آزمایشی فعال نیست." });
  });

  ws.on("close", () => leaveRoom(ws));
  ws.on("error", () => leaveRoom(ws));
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }

  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.emptyAt && now - room.emptyAt > 60_000) {
      rooms.delete(code);
    }
  }
}, 25_000);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Marstan Online listening on ${PORT}`);
});

process.on("SIGTERM", () => {
  clearInterval(heartbeat);
  server.close(() => process.exit(0));
});
