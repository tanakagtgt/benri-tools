// GET /api/auth/callback — Googleログインのコールバック
// state 照合 → code をトークン交換 → userinfo取得 → users に upsert → セッション作成 → リダイレクト
// nickname が空なら初回設定画面 /settings.html?first=1 へ、それ以外は / へ。

import { createSession, parseCookies, sessionCookie } from '../../lib/auth.js';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function clearStateCookie() {
  return 'chishiki_oauth_state=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
}


function clearReturnCookie() {
  return 'chishiki_oauth_return=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
}

function isValidReturnUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && (u.hostname === 'arigato-tools.com' || u.hostname === 'sns.arigato-tools.com');
  } catch {
    return false;
  }
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    if (request.method !== 'GET') return json({ ok: false, error: 'method_not_allowed' }, 405);
    if (!env.CHISHIKI_DB) return json({ ok: false, error: 'db_unavailable' }, 503);

    const url = new URL(request.url);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const cookies = parseCookies(request);
    if (!code || !state || !cookies.chishiki_oauth_state || state !== cookies.chishiki_oauth_state) {
      return json({ ok: false, error: 'bad_state' }, 400);
    }

    const redirectUri = new URL('/api/auth/callback', request.url).toString();

    // code → トークン交換
    let tokenRes;
    try {
      tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          code,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      return json({ ok: false, error: 'token_exchange_failed' }, 400);
    }
    if (!tokenRes.ok) return json({ ok: false, error: 'token_exchange_failed' }, 400);
    const tokenData = await tokenRes.json();
    if (!tokenData.access_token) return json({ ok: false, error: 'token_exchange_failed' }, 400);

    // access_token → userinfo
    let infoRes;
    try {
      infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: 'Bearer ' + tokenData.access_token },
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      return json({ ok: false, error: 'userinfo_failed' }, 400);
    }
    if (!infoRes.ok) return json({ ok: false, error: 'userinfo_failed' }, 400);
    const info = await infoRes.json();
    if (!info.sub) return json({ ok: false, error: 'userinfo_failed' }, 400);
    const sub = String(info.sub);
    const email = String(info.email || '');
    const picture = String(info.picture || '');
    // プロフィール画像URL保存用の列（無ければ追加。既にあればエラーになるので握りつぶす）
    try { await env.CHISHIKI_DB.prepare('ALTER TABLE users ADD COLUMN picture TEXT').run(); } catch (e) {}

    // users に upsert（google_sub で検索、なければ INSERT。nickname は空文字で作成）
    const now = new Date().toISOString();
    let user = await env.CHISHIKI_DB.prepare(
      'SELECT id, nickname FROM users WHERE google_sub = ?'
    ).bind(sub).first();
    if (user) {
      await env.CHISHIKI_DB.prepare(
        'UPDATE users SET email = ?, picture = ?, updated_at = ? WHERE id = ?'
      ).bind(email, picture, now, user.id).run();
    } else {
      const id = crypto.randomUUID();
      await env.CHISHIKI_DB.prepare(
        'INSERT INTO users (id, google_sub, email, picture, nickname, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).bind(id, sub, email, picture, '', now, now).run();
      user = { id, nickname: '' };
    }

    const { token } = await createSession(env, user.id);
    // 本体サイト等からログインに来ていた場合は、元のページへ戻す
    let location = user.nickname ? '/' : '/settings.html?first=1';
    if (cookies.chishiki_oauth_return && isValidReturnUrl(cookies.chishiki_oauth_return)) {
      location = cookies.chishiki_oauth_return;
    }
    // Set-Cookie はカンマ結合できない（Expires にカンマを含む）ため append で分ける
    const headers = new Headers();
    headers.append('Set-Cookie', clearStateCookie());
    headers.append('Set-Cookie', clearReturnCookie());
    headers.append('Set-Cookie', sessionCookie(token));
    headers.set('Location', location);
    headers.set('Cache-Control', 'no-store');
    return new Response(null, { status: 302, headers });
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}
