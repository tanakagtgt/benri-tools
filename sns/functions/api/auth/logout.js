// POST /api/auth/logout — ログアウト（セッション削除＋Cookie削除）

import { clearSessionCookie, deleteSession } from '../../lib/auth.js';

function json(body, status = 200, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(extraHeaders || {}) },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
    if (!env.CHISHIKI_DB) return json({ ok: false, error: 'db_unavailable' }, 503);
    await deleteSession(request, env);
    return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}
