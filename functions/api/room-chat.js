// 部屋チャット API (Cloudflare Pages Functions + D1 BOARD_DB)
// POST   /api/room-chat?action=create  部屋を作成 {roomName} -> {roomId, adminKey}
// GET    /api/room-chat?room=ID&after=N 部屋情報とメッセージ取得
// POST   /api/room-chat?action=post    投稿 {roomId, name, message, clientId}
// POST   /api/room-chat?action=note    ノート追加 {roomId, name, body, clientId}
// DELETE /api/room-chat?room=ID&note=N ノート削除 {clientId} or {adminKey}
// POST   /api/room-chat?action=event   日程調整作成 {roomId, name, title, options[], clientId}
// POST   /api/room-chat?action=answer  日程回答 {roomId, eventId, name, clientId, answers{optionId:'○|△|×'}}
// DELETE /api/room-chat?room=ID&event=N 日程調整削除 {clientId} or {adminKey}
// GET    /api/room-chat?room=ID&export=1 会話全件取得（取り出し用）
// DELETE /api/room-chat?room=ID        部屋削除 {adminKey} or 管理者キー
// 最終投稿から30日経過した部屋は自動削除
// Googleログイン中（任意）の投稿には公開ID（public_id）が付く。
// クライアントが sns.arigato-tools.com/api/identity で発行した使い捨て
// 証明トークン（identityToken）を同送し、ここでサーバー間照会して検証する。
// トークンがない投稿は従来どおり登録不要で投稿できる。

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
  await db.prepare(`CREATE TABLE IF NOT EXISTS chat_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, name TEXT NOT NULL,
    body TEXT NOT NULL, client_id TEXT, created_at TEXT NOT NULL, ip_hash TEXT)`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS chat_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, title TEXT NOT NULL,
    name TEXT NOT NULL, client_id TEXT, created_at TEXT NOT NULL, ip_hash TEXT)`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS chat_event_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL, room_id TEXT NOT NULL,
    label TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS chat_event_answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL, room_id TEXT NOT NULL,
    option_id INTEGER NOT NULL, name TEXT NOT NULL, client_id TEXT NOT NULL,
    answer TEXT NOT NULL, updated_at TEXT NOT NULL, ip_hash TEXT,
    UNIQUE(event_id, option_id, client_id))`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_chat_notes_room ON chat_notes(room_id, id)').run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_chat_events_room ON chat_events(room_id, id)').run();
  for (const table of ['chat_messages', 'chat_notes', 'chat_events', 'chat_event_answers']) {
    try { await db.prepare(`ALTER TABLE ${table} ADD COLUMN public_id TEXT`).run(); } catch (e) { /* 追加済み */ }
  }
}

// 証明トークンをSNS側へ照会して公開IDを得る。トークンなしは null（未ログイン投稿）。
// トークンがあるのに検証できない場合は例外（なりすまし・期限切れ）。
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
  const expired = '(SELECT id FROM chat_rooms WHERE last_post_at < ?)';
  await db.prepare(`DELETE FROM chat_event_answers WHERE room_id IN ${expired}`).bind(cutoff).run();
  await db.prepare(`DELETE FROM chat_event_options WHERE room_id IN ${expired}`).bind(cutoff).run();
  await db.prepare(`DELETE FROM chat_events WHERE room_id IN ${expired}`).bind(cutoff).run();
  await db.prepare(`DELETE FROM chat_notes WHERE room_id IN ${expired}`).bind(cutoff).run();
  await db.prepare(`DELETE FROM chat_messages WHERE room_id IN ${expired}`).bind(cutoff).run();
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
      if (action === 'note') return await addNote(request, db);
      if (action === 'event') return await createEvent(request, db);
      if (action === 'answer') return await answerEvent(request, db);
      return json({ ok: false, error: 'bad_action' }, 400);
    }
    if (request.method === 'DELETE') {
      if (url.searchParams.get('note')) return await deleteNote(request, env, url);
      if (url.searchParams.get('event')) return await deleteEvent(request, env, url);
      return await deleteRoom(request, env, url);
    }
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  } catch (e) {
    if (e && e.code === 'identity_failed') return json({ ok: false, error: 'identity_failed' }, 401);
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
  if (url.searchParams.get('export') === '1') {
    const { results } = await db.prepare('SELECT id, name, message, client_id, public_id, created_at FROM chat_messages WHERE room_id = ? ORDER BY id ASC LIMIT 5000').bind(roomId).all();
    return json({ ok: true, room, messages: results || [] });
  }
  let results;
  if (after > 0) {
    ({ results } = await db.prepare('SELECT id, name, message, client_id, public_id, created_at FROM chat_messages WHERE room_id = ? AND id > ? ORDER BY id ASC LIMIT 200').bind(roomId, after).all());
  } else {
    ({ results } = await db.prepare('SELECT id, name, message, client_id, public_id, created_at FROM chat_messages WHERE room_id = ? ORDER BY id DESC LIMIT 100').bind(roomId).all());
    results = (results || []).reverse();
  }
  const notes = (await db.prepare('SELECT id, name, body, client_id, public_id, created_at FROM chat_notes WHERE room_id = ? ORDER BY id DESC LIMIT 100').bind(roomId).all()).results || [];
  const events = await getEvents(db, roomId);
  return json({ ok: true, room, messages: results || [], notes, events });
}

async function getEvents(db, roomId) {
  const events = (await db.prepare('SELECT id, title, name, client_id, public_id, created_at FROM chat_events WHERE room_id = ? ORDER BY id DESC LIMIT 20').bind(roomId).all()).results || [];
  if (!events.length) return [];
  const ids = events.map((e) => e.id);
  const ph = ids.map(() => '?').join(',');
  const options = (await db.prepare(`SELECT id, event_id, label FROM chat_event_options WHERE event_id IN (${ph}) ORDER BY sort ASC, id ASC`).bind(...ids).all()).results || [];
  const answers = (await db.prepare(`SELECT event_id, option_id, name, client_id, public_id, answer FROM chat_event_answers WHERE event_id IN (${ph}) ORDER BY id ASC`).bind(...ids).all()).results || [];
  for (const e of events) {
    e.options = options.filter((o) => o.event_id === e.id);
    e.answers = answers.filter((a) => a.event_id === e.id);
  }
  return events;
}

async function readBody(request) {
  try { return await request.json(); } catch { return null; }
}
async function ipHashOf(request) {
  return sha256Hex('roomchat-ip:' + (request.headers.get('CF-Connecting-IP') || ''));
}
async function tooFast(db, table, ipHash, ms) {
  const col = table === 'chat_event_answers' ? 'updated_at' : 'created_at';
  const last = await db.prepare(`SELECT ${col} AS t FROM ${table} WHERE ip_hash = ? ORDER BY id DESC LIMIT 1`).bind(ipHash).first();
  return !!(last && Date.now() - Date.parse(last.t) < ms);
}
async function touchRoom(db, roomId, now) {
  await db.prepare('UPDATE chat_rooms SET last_post_at = ? WHERE id = ?').bind(now, roomId).run();
}
function validName(name) { return name.length >= 1 && name.length <= 20; }

async function addNote(request, db) {
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const roomId = String(body.roomId || '').trim().toLowerCase();
  const name = String(body.name || '').trim();
  const text = String(body.body || '').trim();
  const clientId = String(body.clientId || '').slice(0, 64);
  if (!roomId) return json({ ok: false, error: 'bad_room' }, 400);
  if (!validName(name)) return json({ ok: false, error: 'bad_name' }, 400);
  if (text.length < 1 || text.length > 1000) return json({ ok: false, error: 'bad_note' }, 400);
  const room = await db.prepare('SELECT id FROM chat_rooms WHERE id = ?').bind(roomId).first();
  if (!room) return json({ ok: false, error: 'not_found' }, 404);
  const ipHash = await ipHashOf(request);
  if (await tooFast(db, 'chat_notes', ipHash, 2000)) return json({ ok: false, error: 'too_fast' }, 429);
  const now = new Date().toISOString();
  const publicId = await resolvePublicId(body);
  const res = await db.prepare('INSERT INTO chat_notes (room_id, name, body, client_id, public_id, created_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(roomId, name, text, clientId, publicId, now, ipHash).run();
  await touchRoom(db, roomId, now);
  return json({ ok: true, id: res.meta.last_row_id, created_at: now }, 201);
}

async function createEvent(request, db) {
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const roomId = String(body.roomId || '').trim().toLowerCase();
  const name = String(body.name || '').trim();
  const title = String(body.title || '').trim();
  const clientId = String(body.clientId || '').slice(0, 64);
  const options = (Array.isArray(body.options) ? body.options : []).map((o) => String(o || '').trim()).filter(Boolean);
  if (!roomId) return json({ ok: false, error: 'bad_room' }, 400);
  if (!validName(name)) return json({ ok: false, error: 'bad_name' }, 400);
  if (title.length < 1 || title.length > 50) return json({ ok: false, error: 'bad_title' }, 400);
  if (options.length < 1 || options.length > 10 || options.some((o) => o.length > 30)) return json({ ok: false, error: 'bad_options' }, 400);
  const room = await db.prepare('SELECT id FROM chat_rooms WHERE id = ?').bind(roomId).first();
  if (!room) return json({ ok: false, error: 'not_found' }, 404);
  const ipHash = await ipHashOf(request);
  if (await tooFast(db, 'chat_events', ipHash, 2000)) return json({ ok: false, error: 'too_fast' }, 429);
  const now = new Date().toISOString();
  const publicId = await resolvePublicId(body);
  const res = await db.prepare('INSERT INTO chat_events (room_id, title, name, client_id, public_id, created_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(roomId, title, name, clientId, publicId, now, ipHash).run();
  const eventId = res.meta.last_row_id;
  for (let i = 0; i < options.length; i++) {
    await db.prepare('INSERT INTO chat_event_options (event_id, room_id, label, sort) VALUES (?, ?, ?, ?)').bind(eventId, roomId, options[i], i).run();
  }
  await touchRoom(db, roomId, now);
  return json({ ok: true, id: eventId, created_at: now }, 201);
}

async function answerEvent(request, db) {
  const body = await readBody(request);
  if (!body) return json({ ok: false, error: 'bad_json' }, 400);
  const roomId = String(body.roomId || '').trim().toLowerCase();
  const eventId = Number(body.eventId || 0);
  const name = String(body.name || '').trim();
  const clientId = String(body.clientId || '').slice(0, 64);
  const answers = (body.answers && typeof body.answers === 'object') ? body.answers : {};
  if (!roomId || !eventId) return json({ ok: false, error: 'bad_room' }, 400);
  if (!validName(name)) return json({ ok: false, error: 'bad_name' }, 400);
  if (!clientId) return json({ ok: false, error: 'bad_client' }, 400);
  const event = await db.prepare('SELECT id FROM chat_events WHERE id = ? AND room_id = ?').bind(eventId, roomId).first();
  if (!event) return json({ ok: false, error: 'not_found' }, 404);
  const opts = (await db.prepare('SELECT id FROM chat_event_options WHERE event_id = ?').bind(eventId).all()).results || [];
  const validIds = new Set(opts.map((o) => String(o.id)));
  const entries = Object.entries(answers).filter(([k, v]) => validIds.has(String(k)) && ['○', '△', '×'].includes(v));
  if (!entries.length) return json({ ok: false, error: 'bad_answers' }, 400);
  const ipHash = await ipHashOf(request);
  if (await tooFast(db, 'chat_event_answers', ipHash, 1000)) return json({ ok: false, error: 'too_fast' }, 429);
  const publicId = await resolvePublicId(body);
  const now = new Date().toISOString();
  for (const [optionId, answer] of entries) {
    await db.prepare(`INSERT INTO chat_event_answers (event_id, room_id, option_id, name, client_id, public_id, answer, updated_at, ip_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(event_id, option_id, client_id) DO UPDATE SET answer = excluded.answer, name = excluded.name, public_id = excluded.public_id, updated_at = excluded.updated_at, ip_hash = excluded.ip_hash`)
      .bind(eventId, roomId, Number(optionId), name, clientId, publicId, answer, now, ipHash).run();
  }
  await touchRoom(db, roomId, now);
  return json({ ok: true, updated_at: now });
}

async function canDeleteOwn(request, env, db, roomId, ownerClientId, body) {
  const siteAdmin = request.headers.get('X-Admin-Key') || '';
  if (env.BOARD_ADMIN_KEY && siteAdmin && siteAdmin === env.BOARD_ADMIN_KEY) return true;
  if (body.clientId && ownerClientId && String(body.clientId) === ownerClientId) return true;
  if (body.adminKey) {
    const room = await db.prepare('SELECT admin_key_hash FROM chat_rooms WHERE id = ?').bind(roomId).first();
    if (room && (await sha256Hex('roomchat-admin:' + String(body.adminKey))) === room.admin_key_hash) return true;
  }
  return false;
}

async function deleteNote(request, env, url) {
  const db = env.BOARD_DB;
  const roomId = String(url.searchParams.get('room') || '').trim().toLowerCase();
  const noteId = Number(url.searchParams.get('note') || 0);
  const note = await db.prepare('SELECT client_id FROM chat_notes WHERE id = ? AND room_id = ?').bind(noteId, roomId).first();
  if (!note) return json({ ok: false, error: 'not_found' }, 404);
  const body = (await readBody(request)) || {};
  if (!(await canDeleteOwn(request, env, db, roomId, note.client_id, body))) return json({ ok: false, error: 'forbidden' }, 403);
  await db.prepare('DELETE FROM chat_notes WHERE id = ?').bind(noteId).run();
  return json({ ok: true });
}

async function deleteEvent(request, env, url) {
  const db = env.BOARD_DB;
  const roomId = String(url.searchParams.get('room') || '').trim().toLowerCase();
  const eventId = Number(url.searchParams.get('event') || 0);
  const event = await db.prepare('SELECT client_id FROM chat_events WHERE id = ? AND room_id = ?').bind(eventId, roomId).first();
  if (!event) return json({ ok: false, error: 'not_found' }, 404);
  const body = (await readBody(request)) || {};
  if (!(await canDeleteOwn(request, env, db, roomId, event.client_id, body))) return json({ ok: false, error: 'forbidden' }, 403);
  await db.prepare('DELETE FROM chat_event_answers WHERE event_id = ?').bind(eventId).run();
  await db.prepare('DELETE FROM chat_event_options WHERE event_id = ?').bind(eventId).run();
  await db.prepare('DELETE FROM chat_events WHERE id = ?').bind(eventId).run();
  return json({ ok: true });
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
  const publicId = await resolvePublicId(body);
  const now = new Date().toISOString();
  const res = await db.prepare('INSERT INTO chat_messages (room_id, name, message, client_id, public_id, created_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(roomId, name, message, clientId, publicId, now, ipHash).run();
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
  await db.prepare('DELETE FROM chat_event_answers WHERE room_id = ?').bind(roomId).run();
  await db.prepare('DELETE FROM chat_event_options WHERE room_id = ?').bind(roomId).run();
  await db.prepare('DELETE FROM chat_events WHERE room_id = ?').bind(roomId).run();
  await db.prepare('DELETE FROM chat_notes WHERE room_id = ?').bind(roomId).run();
  await db.prepare('DELETE FROM chat_messages WHERE room_id = ?').bind(roomId).run();
  await db.prepare('DELETE FROM chat_rooms WHERE id = ?').bind(roomId).run();
  return json({ ok: true });
}
