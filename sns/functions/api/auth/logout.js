// POST /api/auth/logout — ログアウト（セッション削除＋Cookie削除）
// 本体サイト（arigato-tools.com）から cross-origin で呼ばれる場合に備えて CORS を返す。

import { clearSessionCookie, deleteSession } from '../../lib/auth.js';

const ALLOWED_ORIGINS = ['https://arigato-tools.com'];

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  if (ALLOWED_ORIGINS.indexOf(origin) < 0) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
  };
}

function json(request, body, status = 200, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(request), ...(extraHeaders || {}) },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (request.method === 'OPTIONS') {
      const headers = corsHeaders(request);
      if (headers['Access-Control-Allow-Origin']) {
        headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
        headers['Access-Control-Allow-Headers'] = 'Content-Type';
        headers['Access-Control-Max-Age'] = '86400';
      }
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== 'POST') return json(request, { ok: false, error: 'method_not_allowed' }, 405);
    if (!env.CHISHIKI_DB) return json(request, { ok: false, error: 'db_unavailable' }, 503);
    await deleteSession(request, env);
    return json(request, { ok: true }, 200, { 'Set-Cookie': clearSessionCookie() });
  } catch (e) {
    return json(request, { ok: false, error: 'server_error' }, 500);
  }
}
