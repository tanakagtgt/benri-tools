// GET /api/auth/dev?key=... — 試作用の簡易ログイン
// Googleログイン設定後（GOOGLE_CLIENT_ID あり）は使えない。
// 成功したら user_id='dev' のユーザーを upsert し、セッションを作成して / へ 302 リダイレクトする。

import { createSession, sessionCookie } from '../../lib/auth.js';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (request.method !== 'GET') return json({ ok: false, error: 'method_not_allowed' }, 405);
    // Googleログインが設定済みなら試用ログインは無効
    if (env.GOOGLE_CLIENT_ID) return json({ ok: false, error: 'dev_disabled' }, 403);
    const url = new URL(request.url);
    const key = url.searchParams.get('key') || '';
    if (!env.DEV_LOGIN_KEY || !key || key !== env.DEV_LOGIN_KEY) {
      return json({ ok: false, error: 'forbidden' }, 403);
    }
    if (!env.CHISHIKI_DB) return json({ ok: false, error: 'db_unavailable' }, 503);

    const now = new Date().toISOString();
    const existing = await env.CHISHIKI_DB.prepare(
      'SELECT id FROM users WHERE id = ?'
    ).bind('dev').first();
    if (existing) {
      await env.CHISHIKI_DB.prepare(
        'UPDATE users SET nickname = ?, email = ?, updated_at = ? WHERE id = ?'
      ).bind('試用ユーザー', '', now, 'dev').run();
    } else {
      await env.CHISHIKI_DB.prepare(
        'INSERT INTO users (id, google_sub, email, nickname, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind('dev', 'dev', '', '試用ユーザー', now, now).run();
    }

    const { token } = await createSession(env, 'dev');
    return new Response(null, {
      status: 302,
      headers: {
        Location: '/',
        'Set-Cookie': sessionCookie(token),
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}
