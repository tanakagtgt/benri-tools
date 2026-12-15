// 部屋チャット API (Cloudflare Pages Functions + D1 BOARD_DB)
// POST   /api/room-chat?action=create  部屋を作成 {roomName} -> {roomId, adminKey}
// GET    /api/room-chat?room=ID&after=N 部屋情報とメッセージ取得
// POST   /api/room-chat?action=post    投稿 {roomId, name, message, clientId}
// DELETE /api/room-chat?room=ID        部屋削除 {adminKey} or 管理者キー
// 最終投稿から30日経過した部屋は自動削除

const encoder = new TextEncoder();
const EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
function randomId(len) {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => chars[b % chars.length]).join('');
}
async function ensureTables(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS chat_rooms (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, admin_key_hash TEXT NOT NULL,
    created_at TEXT NOT NULL, last_post_at TEXT NOT NULL, ip_hash TEXT)`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, name TEXT NOT NULL,
    message TEXT NOT NULL, client_id TEXT, created_at TEXT NOT NULL, ip_hash TEXT)`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_chat_messages_room ON chat_messages(room_id, id)').run();
}
async function cleanup(db) {
  const cutoff = new Date(Date.now() - EXPIRY_MS).toISOString();
  await db.prepare('DELETE FROM chat_messages WHERE room_id IN (SELECT id FROM chat_rooms WHERE last_post_at < ?)').bind(cutoff).run();
  await db.prepare('DELETE FROM chat_rooms WHERE last_post_at < ?').bind(cutoff).run();
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (!env.BOARD_DB) return json({ ok: false, error: 'unavailable' }, 503);
    const db = env.BOARD_DB;
    await ensureTables(db);
    await cleanup(db);
    const url = new URL(request.url);
    if (request.method === 'GET') return await getRoom(db, url);
    if (request.method === 'POST') {
      const action = url.searchParams.get('action');
      if (action === 'create') return await createRoom(request, db);
      if (action === 'post') return await postMessage(request, db);
      return json({ ok: false, error: 'bad_action' }, 400);
    }
    if (request.method === 'DELETE') return await deleteRoom(request, env, url);
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}

async function createRoom(request, db) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'bad_json' }, 400); }
  const roomName = String(body.roomName || '').trim() || 'チャット部屋';
  if (roomName.length > 30) return json({ ok: false, error: 'bad_name' }, 400);
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const ipHash = await sha256Hex('roomchat-ip:' + ip);
  const last = await db.prepare('SELECT created_at FROM chat_rooms WHERE ip_hash = ? ORDER BY created_at DESC LIMIT 1').bind(ipHash).first();
  if (last && Date.now() - Date.parse(last.created_at) < 30000) return json({ ok: false, error: 'too_fast' }, 429);
  const roomId = randomId(8);
  const adminKey = randomId(16);
  const now = new Date().toISOString();
  await db.prepare('INSERT INTO chat_rooms (id, name, admin_key_hash, created_at, last_post_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(roomId, roomName, await sha256Hex('roomchat-admin:' + adminKey), now, now, ipHash).run();
  return json({ ok: true, roomId, adminKey, roomName }, 201);
}

async function getRoom(db, url) {
  const roomId = String(url.searchParams.get('room') || '').trim().toLowerCase();
  const after = Number(url.searchParams.get('after') || 0);
  if (!roomId) return json({ ok: false, error: 'bad_room' }, 400);
  const room = await db.prepare('SELECT id, name, created_at, last_post_at FROM chat_rooms WHERE id = ?').bind(roomId).first();
  if (!room) return json({ ok: false, error: 'not_found' }, 404);
  let results;
  if (after > 0) {
    ({ results } = await db.prepare('SELECT id, name, message, client_id, created_at FROM chat_messages WHERE room_id = ? AND id > ? ORDER BY id ASC LIMIT 200').bind(roomId, after).all());
  } else {
    ({ results } = await db.prepare('SELECT id, name, message, client_id, created_at FROM chat_messages WHERE room_id = ? ORDER BY id DESC LIMIT 100').bind(roomId).all());
    results = (results || []).reverse();
  }
  return json({ ok: true, room, messages: results || [] });
}

async function postMessage(request, db) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'bad_json' }, 400); }
  const roomId = String(body.roomId || '').trim().toLowerCase();
  const name = String(body.name || '').trim();
  const message = String(body.message || '').trim();
  const clientId = String(body.clientId || '').slice(0, 64);
  if (!roomId) return json({ ok: false, error: 'bad_room' }, 400);
  if (name.length < 1 || name.length > 20) return json({ ok: false, error: 'bad_name' }, 400);
  if (message.length < 1 || message.length > 500) return json({ ok: false, error: 'bad_message' }, 400);
  const room = await db.prepare('SELECT id FROM chat_rooms WHERE id = ?').bind(roomId).first();
  if (!room) return json({ ok: false, error: 'not_found' }, 404);
  const ip = request.headers.get('CF-Connecting-IP') || '';
  const ipHash = await sha256Hex('roomchat-ip:' + ip);
  const last = await db.prepare('SELECT created_at FROM chat_messages WHERE ip_hash = ? ORDER BY id DESC LIMIT 1').bind(ipHash).first();
  if (last && Date.now() - Date.parse(last.created_at) < 2000) return json({ ok: false, error: 'too_fast' }, 429);
  const now = new Date().toISOString();
  const res = await db.prepare('INSERT INTO chat_messages (room_id, name, message, client_id, created_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(roomId, name, message, clientId, now, ipHash).run();
  await db.prepare('UPDATE chat_rooms SET last_post_at = ? WHERE id = ?').bind(now, roomId).run();
  return json({ ok: true, id: res.meta.last_row_id, created_at: now }, 201);
}

async function deleteRoom(request, env, url) {
  const db = env.BOARD_DB;
  const roomId = String(url.searchParams.get('room') || '').trim().toLowerCase();
  if (!roomId) return json({ ok: false, error: 'bad_room' }, 400);
  const room = await db.prepare('SELECT admin_key_hash FROM chat_rooms WHERE id = ?').bind(roomId).first();
  if (!room) return json({ ok: false, error: 'not_found' }, 404);
  const siteAdmin = request.headers.get('X-Admin-Key') || '';
  let authorized = !!(env.BOARD_ADMIN_KEY && siteAdmin && siteAdmin === env.BOARD_ADMIN_KEY);
  if (!authorized) {
    let body = {};
    try { body = await request.json(); } catch { /* no body */ }
    const adminKey = String(body.adminKey || '');
    if (adminKey && (await sha256Hex('roomchat-admin:' + adminKey)) === room.admin_key_hash) authorized = true;
  }
  if (!authorized) return json({ ok: false, error: 'forbidden' }, 403);
  await db.prepare('DELETE FROM chat_messages WHERE room_id = ?').bind(roomId).run();
  await db.prepare('DELETE FROM chat_rooms WHERE id = ?').bind(roomId).run();
  return json({ ok: true });
}
