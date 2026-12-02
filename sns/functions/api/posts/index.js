// /api/posts — 投稿一覧・投稿作成
// GET:  q（title/body/nickname に LIKE）、category（完全一致）、limit（既定20・最大50）、offset（既定0）
//       deleted=0 のみ、新しい順。{ok:true, posts:[...], total}
// POST: ログイン必須。入力検証・30秒に1件の制限・AIチェックを経て保存する（201）。

import { getSessionUser } from '../../lib/auth.js';
import { checkPost } from '../../lib/ai.js';

const CATEGORIES = ['お金・投資', '仕事・業務効率化', '健康・運動', '暮らし・生活', 'IT・テクノロジー', '趣味・娯楽', '学習・教育'];

const POST_COLUMNS = 'id, user_id, nickname, category, theme, title, body, source_url, ai_status, ai_reason, created_at';

// 一覧用：役立った件数とコメント件数を付けた列
const LIST_COLUMNS = POST_COLUMNS
  + ', (SELECT COUNT(*) FROM helpful_votes WHERE post_id = posts.id) AS helpful_count'
  + ', (SELECT COUNT(*) FROM comments WHERE post_id = posts.id AND deleted = 0) AS comment_count';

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
    if (request.method === 'GET') return await listPosts(request, env);
    if (request.method === 'POST') return await createPost(request, env);
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}

async function listPosts(request, env) {
  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim();
  const category = url.searchParams.get('category') || '';
  let limit = Number(url.searchParams.get('limit'));
  if (!Number.isFinite(limit) || limit < 1) limit = 20;
  limit = Math.min(limit, 50);
  let offset = Number(url.searchParams.get('offset'));
  if (!Number.isFinite(offset) || offset < 0) offset = 0;

  const conditions = ['deleted = 0'];
  const params = [];
  if (q) {
    conditions.push('(title LIKE ? OR body LIKE ? OR nickname LIKE ?)');
    const like = '%' + q + '%';
    params.push(like, like, like);
  }
  if (category) {
    conditions.push('category = ?');
    params.push(category);
  }
  const where = 'WHERE ' + conditions.join(' AND ');

  const totalRow = await env.CHISHIKI_DB.prepare(
    'SELECT COUNT(*) AS n FROM posts ' + where
  ).bind(...params).first();
  const total = totalRow ? Number(totalRow.n) : 0;

  const { results } = await env.CHISHIKI_DB.prepare(
    'SELECT ' + LIST_COLUMNS + ' FROM posts ' + where + ' ORDER BY id DESC LIMIT ? OFFSET ?'
  ).bind(...params, limit, offset).all();

  return json({ ok: true, posts: results || [], total });
}

async function createPost(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
  // ニックネーム未設定では投稿できない（初回ログイン時は /settings.html?first=1 へ誘導される）
  if (!user.nickname) return json({ ok: false, error: 'nickname_required' }, 400);

  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: 'bad_input' }, 400); }
  const category = String(body.category || '');
  const theme = String(body.theme || '').trim();
  const title = String(body.title || '').trim();
  const postBody = String(body.body || '').trim();
  const sourceUrl = String(body.source_url || '').trim();

  if (
    !CATEGORIES.includes(category)
    || theme.length < 1 || theme.length > 100
    || title.length < 1 || title.length > 100
    || postBody.length < 1 || postBody.length > 5000
    || sourceUrl.length > 500
    || (sourceUrl && !sourceUrl.startsWith('http://') && !sourceUrl.startsWith('https://'))
  ) {
    return json({ ok: false, error: 'bad_input' }, 400);
  }

  // 同一ユーザーは30秒に1件まで（直近の投稿の created_at で判定）
  const last = await env.CHISHIKI_DB.prepare(
    'SELECT created_at FROM posts WHERE user_id = ? ORDER BY id DESC LIMIT 1'
  ).bind(user.id).first();
  if (last && Date.now() - Date.parse(last.created_at) < 30000) {
    return json({ ok: false, error: 'too_fast' }, 429);
  }

  // AIチェック
  const ai = await checkPost({ category, theme, title, body: postBody, sourceUrl }, env);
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
    'INSERT INTO posts (user_id, nickname, category, theme, title, body, source_url, ai_status, ai_reason, created_at, deleted) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)'
  ).bind(user.id, user.nickname, category, theme, title, postBody, sourceUrl, aiStatus, aiReason, createdAt).run();

  const post = await env.CHISHIKI_DB.prepare(
    'SELECT ' + POST_COLUMNS + ' FROM posts WHERE id = ?'
  ).bind(res.meta.last_row_id).first();
  return json({ ok: true, post }, 201);
}
