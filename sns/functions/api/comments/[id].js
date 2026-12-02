// /api/comments/[id] — コメントの削除
// DELETE: ログイン必須。自分のコメントだけ deleted=1 にする。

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
    if (request.method !== 'DELETE') return json({ ok: false, error: 'method_not_allowed' }, 405);
    const id = Number(params.id);
    if (!Number.isInteger(id) || id < 1) return json({ ok: false, error: 'not_found' }, 404);

    const user = await getSessionUser(request, env);
    if (!user) return json({ ok: false, error: 'unauthorized' }, 401);

    const comment = await env.CHISHIKI_DB.prepare(
      'SELECT user_id FROM comments WHERE id = ? AND deleted = 0'
    ).bind(id).first();
    if (!comment) return json({ ok: false, error: 'not_found' }, 404);
    if (comment.user_id !== user.id) return json({ ok: false, error: 'forbidden' }, 403);

    await env.CHISHIKI_DB.prepare(
      'UPDATE comments SET deleted = 1 WHERE id = ?'
    ).bind(id).run();
    return json({ ok: true });
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}
