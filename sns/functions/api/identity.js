// /api/identity — 個室チャット用の公開ID（任意のGoogleログイン）
// GET  : ログイン中なら {ok, publicId} を返す（未発行なら発行して保存）
// POST : 投稿に付けるための使い捨て証明トークンを発行 {ok, publicId, token}
// POST ?action=verify : 本体サイトのAPIがサーバー間照会する {token} -> {ok, publicId}（トークンは1回で消費）
// 公開IDはユーザーごとに固定のランダム文字列で、内部ユーザーIDや
// Googleアカウント名・メールアドレスからは推測できない。表示は「✓ #xxxxxx」。
// 認証は既存セッション（chishiki_session）を共用。本体サイトからは
// 同一サイト内 cross-origin fetch（credentials 付き）で呼ばれるため CORS を返す。

import { getSessionUser, sha256Hex, generateSessionToken } from '../lib/auth.js';

const ALLOWED_ORIGINS = ['https://arigato-tools.com'];
const TOKEN_TTL_MS = 5 * 60 * 1000;

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  if (ALLOWED_ORIGINS.indexOf(origin) < 0) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
  };
}

function json(request, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(request) },
  });
}

async function ensureTables(env) {
  await env.CHISHIKI_DB.prepare(
    'CREATE TABLE IF NOT EXISTS public_ids (user_id TEXT PRIMARY KEY, public_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL)'
  ).run();
  await env.CHISHIKI_DB.prepare(
    'CREATE TABLE IF NOT EXISTS identity_assertions (token_hash TEXT PRIMARY KEY, public_id TEXT NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL)'
  ).run();
}

function randomPublicId() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const arr = new Uint8Array(6);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => chars[b % chars.length]).join('');
}

async function getOrCreatePublicId(env, userId) {
  const existing = await env.CHISHIKI_DB.prepare(
    'SELECT public_id FROM public_ids WHERE user_id = ?'
  ).bind(userId).first();
  if (existing) return existing.public_id;
  for (let i = 0; i < 10; i++) {
    const candidate = randomPublicId();
    try {
      await env.CHISHIKI_DB.prepare(
        'INSERT INTO public_ids (user_id, public_id, created_at) VALUES (?, ?, ?)'
      ).bind(userId, candidate, new Date().toISOString()).run();
      return candidate;
    } catch (e) {
      // public_id 衝突か、同時発行で user_id が先に入った場合
      const row = await env.CHISHIKI_DB.prepare(
        'SELECT public_id FROM public_ids WHERE user_id = ?'
      ).bind(userId).first();
      if (row) return row.public_id;
    }
  }
  throw new Error('public_id_issue_failed');
}

async function verifyAssertion(request, env) {
  let body;
  try { body = await request.json(); } catch { return json(request, { ok: false, error: 'bad_json' }, 400); }
  const token = String(body.token || '');
  if (!token) return json(request, { ok: false, error: 'bad_token' }, 400);
  const tokenHash = await sha256Hex('identity-assertion:' + token);
  const row = await env.CHISHIKI_DB.prepare(
    'SELECT public_id, expires_at FROM identity_assertions WHERE token_hash = ?'
  ).bind(tokenHash).first();
  if (!row) return json(request, { ok: false, error: 'invalid_token' }, 401);
  await env.CHISHIKI_DB.prepare(
    'DELETE FROM identity_assertions WHERE token_hash = ?'
  ).bind(tokenHash).run();
  if (Date.parse(row.expires_at) <= Date.now()) {
    return json(request, { ok: false, error: 'expired_token' }, 401);
  }
  return json(request, { ok: true, publicId: row.public_id });
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (request.method === 'OPTIONS') {
      const headers = corsHeaders(request);
      if (headers['Access-Control-Allow-Origin']) {
        headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
        headers['Access-Control-Allow-Headers'] = 'Content-Type';
        headers['Access-Control-Max-Age'] = '86400';
      }
      return new Response(null, { status: 204, headers });
    }
    if (!env.CHISHIKI_DB) return json(request, { ok: false, error: 'db_unavailable' }, 503);
    await ensureTables(env);
    const url = new URL(request.url);
    if (request.method === 'POST' && url.searchParams.get('action') === 'verify') {
      return await verifyAssertion(request, env);
    }
    const user = await getSessionUser(request, env);
    if (!user) return json(request, { ok: false, error: 'not_logged_in' }, 401);
    const publicId = await getOrCreatePublicId(env, user.id);
    if (request.method === 'GET') {
      return json(request, { ok: true, publicId });
    }
    if (request.method === 'POST') {
      const now = new Date();
      await env.CHISHIKI_DB.prepare(
        'DELETE FROM identity_assertions WHERE expires_at <= ?'
      ).bind(now.toISOString()).run();
      const token = generateSessionToken();
      const tokenHash = await sha256Hex('identity-assertion:' + token);
      await env.CHISHIKI_DB.prepare(
        'INSERT INTO identity_assertions (token_hash, public_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
      ).bind(tokenHash, publicId, new Date(now.getTime() + TOKEN_TTL_MS).toISOString(), now.toISOString()).run();
      return json(request, { ok: true, publicId, token });
    }
    return json(request, { ok: false, error: 'method_not_allowed' }, 405);
  } catch (e) {
    return json(request, { ok: false, error: 'server_error' }, 500);
  }
}
