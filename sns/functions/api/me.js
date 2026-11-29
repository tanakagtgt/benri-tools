// /api/me — 現在のユーザー取得・ニックネーム更新
// GET:  {ok:true, user:{id, nickname, email} | null}
// POST: ログイン必須。{nickname}（1〜20文字）で users.nickname を更新する。

import { getSessionUser } from '../lib/auth.js';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (!env.CHISHIKI_DB) return json({ ok: false, error: 'db_unavailable' }, 503);
    if (request.method === 'GET') {
      const user = await getSessionUser(request, env);
      return json({ ok: true, user: user || null });
    }
    if (request.method === 'POST') {
      const user = await getSessionUser(request, env);
      if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
      let body;
      try { body = await request.json(); } catch { return json({ ok: false, error: 'bad_input' }, 400); }
      const nickname = String(body.nickname || '').trim();
      if (nickname.length < 1 || nickname.length > 20) {
        return json({ ok: false, error: 'bad_input' }, 400);
      }
      const now = new Date().toISOString();
      await env.CHISHIKI_DB.prepare(
        'UPDATE users SET nickname = ?, updated_at = ? WHERE id = ?'
      ).bind(nickname, now, user.id).run();
      return json({ ok: true, user: { id: user.id, nickname, email: user.email } });
    }
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}
