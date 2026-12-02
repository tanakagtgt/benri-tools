// /api/posts/[id]/helpful — 「役立った」のトグル
// POST: ログイン必須。自分の投稿には押せない（403 own_post）。
// すでに押していれば取り消し、押していなければ付ける。{ok:true, count, active} を返す。

import { getSessionUser } from '../../../lib/auth.js';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function onRequest(context) {
  const { request, env, params } = context;
  try {
    if (!env.CHISHIKI_DB) return json({ ok: false, error: 'db_unavailable' }, 503);
    if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
    const id = Number(params.id);
    if (!Number.isInteger(id) || id < 1) return json({ ok: false, error: 'not_found' }, 404);

    const user = await getSessionUser(request, env);
    if (!user) return json({ ok: false, error: 'unauthorized' }, 401);

    const post = await env.CHISHIKI_DB.prepare(
      'SELECT user_id FROM posts WHERE id = ? AND deleted = 0'
    ).bind(id).first();
    if (!post) return json({ ok: false, error: 'not_found' }, 404);
    if (post.user_id === user.id) return json({ ok: false, error: 'own_post' }, 403);

    const existing = await env.CHISHIKI_DB.prepare(
      'SELECT post_id FROM helpful_votes WHERE post_id = ? AND user_id = ?'
    ).bind(id, user.id).first();

    let active;
    if (existing) {
      await env.CHISHIKI_DB.prepare(
        'DELETE FROM helpful_votes WHERE post_id = ? AND user_id = ?'
      ).bind(id, user.id).run();
      active = false;
    } else {
      await env.CHISHIKI_DB.prepare(
        'INSERT INTO helpful_votes (post_id, user_id, created_at) VALUES (?, ?, ?)'
      ).bind(id, user.id, new Date().toISOString()).run();
      active = true;
    }

    const row = await env.CHISHIKI_DB.prepare(
      'SELECT COUNT(*) AS n FROM helpful_votes WHERE post_id = ?'
    ).bind(id).first();
    return json({ ok: true, count: row ? Number(row.n) : 0, active });
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}
