// /api/posts/[id] — 投稿1件の取得と削除
// GET: 投稿を取得する。なければ 404。deleted=1 も 404。
// DELETE: ログイン必須。自分の投稿だけ deleted=1 にする。

import { getSessionUser } from '../../lib/auth.js';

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
    const id = Number(params.id);
    if (!Number.isInteger(id) || id < 1) return json({ ok: false, error: 'not_found' }, 404);

    if (request.method === 'GET') {
      const post = await env.CHISHIKI_DB.prepare(
        'SELECT id, user_id, nickname, category, theme, title, body, source_url, ai_status, ai_reason, created_at FROM posts WHERE id = ? AND deleted = 0'
      ).bind(id).first();
      if (!post) return json({ ok: false, error: 'not_found' }, 404);
      return json({ ok: true, post });
    }

    if (request.method === 'DELETE') {
      const user = await getSessionUser(request, env);
      if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
      const post = await env.CHISHIKI_DB.prepare(
        'SELECT user_id FROM posts WHERE id = ? AND deleted = 0'
      ).bind(id).first();
      if (!post) return json({ ok: false, error: 'not_found' }, 404);
      if (post.user_id !== user.id) return json({ ok: false, error: 'forbidden' }, 403);
      await env.CHISHIKI_DB.prepare(
        'UPDATE posts SET deleted = 1 WHERE id = ?'
      ).bind(id).run();
      return json({ ok: true });
    }

    return json({ ok: false, error: 'method_not_allowed' }, 405);
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}
