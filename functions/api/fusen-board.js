// 共有付箋ボード API (Cloudflare Pages Functions + D1 BOARD_DB)
// POST   /api/fusen-board?action=create  部屋を作成 {roomName} -> {roomId, adminKey}
// GET    /api/fusen-board?room=ID        部屋情報と付箋一覧
// POST   /api/fusen-board?action=add     付箋追加 {roomId,name,text,color,x,y,clientId,identityToken?}
// POST   /api/fusen-board?action=update  付箋更新 {roomId,noteId,name,text?,color?,x?,y?,clientId,identityToken?}
// DELETE /api/fusen-board?room=ID&note=N 付箋削除
// DELETE /api/fusen-board?room=ID        部屋削除 {adminKey}
// 最終更新から30日経過した部屋は自動削除。
// Googleログイン中（任意）の操作には公開IDが付く（個室チャットと同じ証明トークン方式）。

const encoder = new TextEncoder();
const EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;
const COLORS = ['y', 'o', 'p', 'g', 'b', 'v', 'k', 'w'];
const MAX_NOTES = 200;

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
  await db.prepare(`CREATE TABLE IF NOT EXISTS board_rooms (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, admin_key_hash TEXT NOT NULL,
    created_at TEXT NOT NULL, last_post_at TEXT NOT NULL, ip_hash TEXT)`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS board_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, text TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'y', x REAL NOT NULL DEFAULT 40, y REAL NOT NULL DEFAULT 40,
    z INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, client_id TEXT, public_id TEXT,
    editor_name TEXT, editor_public_id TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, ip_hash TEXT)`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_board_notes_room ON board_notes(room_id, id)').run();
}
async function resolvePublicId(body) {
  const token = String((body && body.identityToken) || '');
  if (!token) return null;
  const res = await fetch('https://sns.arigato-tools.com/api/identity?action=verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  let data = null;
  try { data = await res.json(); } catch (e) { /* fallthrough */ }
  if (!res.ok || !data || !data.ok || !data.publicId) {
    const err = new Error('identity_failed');
    err.code = 'identity_failed';
    throw err;
  }
  return String(data.publicId).slice(0, 16);
}
async function cleanup(db) {
  const cutoff = new Date(Date.now() - EXPIRY_MS).toISOString();
  await db.prepare('DELETE FROM board_notes WHERE room_id IN (SELECT id FROM board_rooms WHERE last_post_at < ?)').bind(cutoff).run();
  await db.prepare('DELETE FROM board_rooms WHERE last_post_at < ?').bind(cutoff).run();
}
async function readBody(request) {
  try { return await request.json(); } catch { return null; }
}
async function ipHashOf(request) {
  return sha256Hex('fusenboard-ip:' + (request.headers.get('CF-Connecting-IP') || ''));
}
function validName(name) { return name.length >= 1 && name.length <= 20; }
function clampCoord(v, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(4000, Math.round(n)));
}
async function touchRoom(db, roomId, now) {
  await db.prepare('UPDATE board_rooms SET last_post_at = ? WHERE id = ?').bind(now, roomId).run();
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
      if (action === 'add') return await addNote(request, db);
      if (action === 'update') return await updateNote(request, db);
      return json({ ok: false, error: 'bad_action' }, 400);
    }
    if (request.method === 'DELETE') {
      if (url.searchParams.get('note')) return await deleteNote(request, env, url);
      return await deleteRoom(request, env, url);
    }
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  } catch (e) {
    if (e && e.code === 'identity_failed') return json({ ok: false, error: 'identity_failed' }, 401);
    return json({ ok: false, error: 'server_error' }, 500);
  }
}

async function createRoom(request, db) {
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const roomName = String(body.roomName || '').trim() || '付箋ボード';
  if (roomName.length > 30) return json({ ok: false, error: 'bad_name' }, 400);
  const ipHash = await ipHashOf(request);
  const last = await db.prepare('SELECT created_at FROM board_rooms WHERE ip_hash = ? ORDER BY created_at DESC LIMIT 1').bind(ipHash).first();
  if (last && Date.now() - Date.parse(last.created_at) < 30000) return json({ ok: false, error: 'too_fast' }, 429);
  const roomId = randomId(8);
  const adminKey = randomId(16);
  const now = new Date().toISOString();
  await db.prepare('INSERT INTO board_rooms (id, name, admin_key_hash, created_at, last_post_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(roomId, roomName, await sha256Hex('fusenboard-admin:' + adminKey), now, now, ipHash).run();
  return json({ ok: true, roomId, adminKey, roomName }, 201);
}

async function getRoom(db, url) {
  const roomId = String(url.searchParams.get('room') || '').trim().toLowerCase();
  if (!roomId) return json({ ok: false, error: 'bad_room' }, 400);
  const room = await db.prepare('SELECT id, name, created_at, last_post_at FROM board_rooms WHERE id = ?').bind(roomId).first();
  if (!room) return json({ ok: false, error: 'not_found' }, 404);
  const notes = (await db.prepare(`SELECT id, text, color, x, y, z, name, client_id, public_id, editor_name, editor_public_id, created_at, updated_at
    FROM board_notes WHERE room_id = ? ORDER BY z ASC, id ASC LIMIT ${MAX_NOTES}`).bind(roomId).all()).results || [];
  return json({ ok: true, room, notes });
}

async function addNote(request, db) {
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const roomId = String(body.roomId || '').trim().toLowerCase();
  const name = String(body.name || '').trim();
  const text = String(body.text || '').trim();
  const color = COLORS.includes(body.color) ? body.color : 'y';
  const clientId = String(body.clientId || '').slice(0, 64);
  if (!roomId) return json({ ok: false, error: 'bad_room' }, 400);
  if (!validName(name)) return json({ ok: false, error: 'bad_name' }, 400);
  if (text.length < 1 || text.length > 200) return json({ ok: false, error: 'bad_text' }, 400);
  const room = await db.prepare('SELECT id FROM board_rooms WHERE id = ?').bind(roomId).first();
  if (!room) return json({ ok: false, error: 'not_found' }, 404);
  const cnt = await db.prepare('SELECT COUNT(*) AS c FROM board_notes WHERE room_id = ?').bind(roomId).first();
  if (cnt && cnt.c >= MAX_NOTES) return json({ ok: false, error: 'board_full' }, 400);
  const ipHash = await ipHashOf(request);
  const last = await db.prepare('SELECT created_at FROM board_notes WHERE ip_hash = ? ORDER BY id DESC LIMIT 1').bind(ipHash).first();
  if (last && Date.now() - Date.parse(last.created_at) < 1000) return json({ ok: false, error: 'too_fast' }, 429);
  const publicId = await resolvePublicId(body);
  const now = new Date().toISOString();
  const zRow = await db.prepare('SELECT MAX(z) AS mz FROM board_notes WHERE room_id = ?').bind(roomId).first();
  const z = (zRow && zRow.mz ? zRow.mz : 0) + 1;
  const res = await db.prepare(`INSERT INTO board_notes
    (room_id, text, color, x, y, z, name, client_id, public_id, editor_name, editor_public_id, created_at, updated_at, ip_hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(roomId, text, color, clampCoord(body.x, 40), clampCoord(body.y, 40), z, name, clientId, publicId, name, publicId, now, now, ipHash).run();
  await touchRoom(db, roomId, now);
  return json({ ok: true, id: res.meta.last_row_id, created_at: now }, 201);
}

async function updateNote(request, db) {
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const roomId = String(body.roomId || '').trim().toLowerCase();
  const noteId = Number(body.noteId || 0);
  const name = String(body.name || '').trim();
  if (!roomId || !noteId) return json({ ok: false, error: 'bad_room' }, 400);
  if (!validName(name)) return json({ ok: false, error: 'bad_name' }, 400);
  const note = await db.prepare('SELECT * FROM board_notes WHERE id = ? AND room_id = ?').bind(noteId, roomId).first();
  if (!note) return json({ ok: false, error: 'not_found' }, 404);
  let text = note.text;
  if (body.text !== undefined) {
    text = String(body.text || '').trim();
    if (text.length < 1 || text.length > 200) return json({ ok: false, error: 'bad_text' }, 400);
  }
  const color = COLORS.includes(body.color) ? body.color : note.color;
  const x = body.x !== undefined ? clampCoord(body.x, note.x) : note.x;
  const y = body.y !== undefined ? clampCoord(body.y, note.y) : note.y;
  const publicId = await resolvePublicId(body);
  const now = new Date().toISOString();
  const zRow = await db.prepare('SELECT MAX(z) AS mz FROM board_notes WHERE room_id = ?').bind(roomId).first();
  const z = (zRow && zRow.mz ? zRow.mz : 0) + 1;
  await db.prepare(`UPDATE board_notes SET text = ?, color = ?, x = ?, y = ?, z = ?,
    editor_name = ?, editor_public_id = ?, updated_at = ? WHERE id = ?`)
    .bind(text, color, x, y, z, name, publicId, now, noteId).run();
  await touchRoom(db, roomId, now);
  return json({ ok: true, updated_at: now });
}

async function deleteNote(request, env, url) {
  const db = env.BOARD_DB;
  const roomId = String(url.searchParams.get('room') || '').trim().toLowerCase();
  const noteId = Number(url.searchParams.get('note') || 0);
  const note = await db.prepare('SELECT id FROM board_notes WHERE id = ? AND room_id = ?').bind(noteId, roomId).first();
  if (!note) return json({ ok: false, error: 'not_found' }, 404);
  // 共有ボードのため、部屋IDを知っている人は誰でも付箋を削除できる（共同編集）
  await db.prepare('DELETE FROM board_notes WHERE id = ?').bind(noteId).run();
  await touchRoom(db, roomId, new Date().toISOString());
  return json({ ok: true });
}

async function deleteRoom(request, env, url) {
  const db = env.BOARD_DB;
  const roomId = String(url.searchParams.get('room') || '').trim().toLowerCase();
  if (!roomId) return json({ ok: false, error: 'bad_room' }, 400);
  const room = await db.prepare('SELECT admin_key_hash FROM board_rooms WHERE id = ?').bind(roomId).first();
  if (!room) return json({ ok: false, error: 'not_found' }, 404);
  const siteAdmin = request.headers.get('X-Admin-Key') || '';
  let authorized = !!(env.BOARD_ADMIN_KEY && siteAdmin && siteAdmin === env.BOARD_ADMIN_KEY);
  if (!authorized) {
    const body = (await readBody(request)) || {};
    const adminKey = String(body.adminKey || '');
    if (adminKey && (await sha256Hex('fusenboard-admin:' + adminKey)) === room.admin_key_hash) authorized = true;
  }
  if (!authorized) return json({ ok: false, error: 'forbidden' }, 403);
  await db.prepare('DELETE FROM board_notes WHERE room_id = ?').bind(roomId).run();
  await db.prepare('DELETE FROM board_rooms WHERE id = ?').bind(roomId).run();
  return json({ ok: true });
}
