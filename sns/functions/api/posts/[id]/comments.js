// /api/posts/[id]/comments — コメントの一覧と投稿
// GET: その投稿のコメント（deleted=0、古い順）を返す。投稿がなければ 404。
// POST: ログイン＋ニックネーム必須。本文1〜500文字。10秒に1件まで。AIチェックを通してから保存する（201）。

import { getSessionUser } from '../../../lib/auth.js';
import { checkComment } from '../../../lib/ai.js';

const COMMENT_COLUMNS = 'id, post_id, user_id, nickname, body, ai_status, created_at';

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

    const post = await env.CHISHIKI_DB.prepare(
      'SELECT id FROM posts WHERE id = ? AND deleted = 0'
    ).bind(id).first();
    if (!post) return json({ ok: false, error: 'not_found' }, 404);

    if (request.method === 'GET') {
      const { results } = await env.CHISHIKI_DB.prepare(
        'SELECT ' + COMMENT_COLUMNS + ' FROM comments WHERE post_id = ? AND deleted = 0 ORDER BY id ASC'
      ).bind(id).all();
      return json({ ok: true, comments: results || [] });
    }

    if (request.method === 'POST') {
      const user = await getSessionUser(request, env);
      if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
      if (!user.nickname) return json({ ok: false, error: 'nickname_required' }, 400);

      let data;
      try { data = await request.json(); } catch { return json({ ok: false, error: 'bad_input' }, 400); }
      const body = String((data && data.body) || '').trim();
      if (body.length < 1 || body.length > 500) return json({ ok: false, error: 'bad_input' }, 400);

      // 同一ユーザーは10秒に1件まで（直近のコメントの created_at で判定）
      const last = await env.CHISHIKI_DB.prepare(
        'SELECT created_at FROM comments WHERE user_id = ? ORDER BY id DESC LIMIT 1'
      ).bind(user.id).first();
      if (last && Date.now() - Date.parse(last.created_at) < 10000) {
        return json({ ok: false, error: 'too_fast' }, 429);
      }

      // AIチェック（コメント用。誹謗中傷・宣伝・個人情報・危険な内容のみ対象）
      const ai = await checkComment({ body }, env);
      if (ai && ai.ok === false) {
        return json({ ok: false, error: 'ai_rejected', reason: ai.reason || '' }, 400);
      }
      let aiStatus;
      let aiReason = null;
      if (ai && ai.error) {
        aiStatus = 'error';
        aiReason = ai.reason || '';
      } else if (ai && ai.skipped) {
        aiStatus = 'skipped';
      } else {
        aiStatus = 'ok';
        aiReason = ai.reason || null;
      }

      const createdAt = new Date().toISOString();
      const res = await env.CHISHIKI_DB.prepare(
        'INSERT INTO comments (post_id, user_id, nickname, body, ai_status, ai_reason, created_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, 0)'
      ).bind(id, user.id, user.nickname, body, aiStatus, aiReason, createdAt).run();

      const comment = await env.CHISHIKI_DB.prepare(
        'SELECT ' + COMMENT_COLUMNS + ' FROM comments WHERE id = ?'
      ).bind(res.meta.last_row_id).first();
      return json({ ok: true, comment }, 201);
    }

    return json({ ok: false, error: 'method_not_allowed' }, 405);
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}
