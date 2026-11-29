// GET /api/posts/[id] — 投稿1件を取得する。なければ 404。deleted=1 も 404。

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function onRequest(context) {
  const { request, env, params } = context;
  try {
    if (request.method !== 'GET') return json({ ok: false, error: 'method_not_allowed' }, 405);
    if (!env.CHISHIKI_DB) return json({ ok: false, error: 'db_unavailable' }, 503);
    const id = Number(params.id);
    if (!Number.isInteger(id) || id < 1) return json({ ok: false, error: 'not_found' }, 404);
    const post = await env.CHISHIKI_DB.prepare(
      'SELECT id, user_id, nickname, category, theme, title, body, source_url, ai_status, ai_reason, created_at FROM posts WHERE id = ? AND deleted = 0'
    ).bind(id).first();
    if (!post) return json({ ok: false, error: 'not_found' }, 404);
    return json({ ok: true, post });
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}
