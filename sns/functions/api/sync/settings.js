// /api/sync/settings — arigato-tools 本体サイトの設定同期（試作）
// GET : ログイン中ユーザーの同期済み設定を全件返す
// PUT : {key, value} を保存（value が null なら削除）
// 認証は既存のセッション（chishiki_session）を共用する。本体サイトからは
// 同一サイト内 cross-origin fetch（credentials 付き）で呼ばれるため CORS を返す。
// テーブルは初回アクセス時に自動作成する。

import { getSessionUser } from '../../lib/auth.js';

const ALLOWED_KEYS = ['arigato_theme', 'arigato_header', 'arigato_desc', 'arigato_favorites', 'arigato_recent', 'arigato_sort', 'task_manager_tasks_v1', 'task_manager_list_sort_v1', 'task_manager_settings_v1'];
const ALLOWED_ORIGINS = ['https://arigato-tools.com'];
const MAX_VALUE_LENGTH = 512 * 1024;

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  if (ALLOWED_ORIGINS.indexOf(origin) < 0) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Vary': 'Origin',
  };
}

function json(request, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(request) },
  });
}

async function ensureTable(env) {
  await env.CHISHIKI_DB.prepare(
    'CREATE TABLE IF NOT EXISTS sync_settings (user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, key))'
  ).run();
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (request.method === 'OPTIONS') {
      const headers = corsHeaders(request);
      if (headers['Access-Control-Allow-Origin']) {
        headers['Access-Control-Allow-Methods'] = 'GET, PUT, OPTIONS';
        headers['Access-Control-Allow-Headers'] = 'Content-Type';
        headers['Access-Control-Max-Age'] = '86400';
      }
      return new Response(null, { status: 204, headers });
    }
    if (!env.CHISHIKI_DB) return json(request, { ok: false, error: 'db_unavailable' }, 503);
    const user = await getSessionUser(request, env);
    if (!user) return json(request, { ok: false, error: 'not_logged_in' }, 401);
    await ensureTable(env);

    if (request.method === 'GET') {
      const { results } = await env.CHISHIKI_DB.prepare(
        'SELECT key, value, updated_at FROM sync_settings WHERE user_id = ?'
      ).bind(user.id).all();
      const settings = {};
      for (const row of results || []) {
        settings[row.key] = { value: row.value, updated_at: row.updated_at };
      }
      return json(request, { ok: true, user: { nickname: user.nickname, email: user.email || '', picture: user.picture || '' }, settings });
    }

    if (request.method === 'PUT') {
      let body;
      try { body = await request.json(); } catch { return json(request, { ok: false, error: 'bad_json' }, 400); }
      const key = String(body.key || '');
      if (ALLOWED_KEYS.indexOf(key) < 0) return json(request, { ok: false, error: 'bad_key' }, 400);
      const now = new Date().toISOString();
      if (body.value === null || body.value === undefined) {
        await env.CHISHIKI_DB.prepare(
          'DELETE FROM sync_settings WHERE user_id = ? AND key = ?'
        ).bind(user.id, key).run();
        return json(request, { ok: true, updated_at: now });
      }
      const value = String(body.value);
      if (value.length > MAX_VALUE_LENGTH) return json(request, { ok: false, error: 'too_large' }, 413);
      await env.CHISHIKI_DB.prepare(
        'INSERT INTO sync_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
      ).bind(user.id, key, value, now).run();
      return json(request, { ok: true, updated_at: now });
    }

    return json(request, { ok: false, error: 'method_not_allowed' }, 405);
  } catch (e) {
    return json(request, { ok: false, error: 'server_error' }, 500);
  }
}
