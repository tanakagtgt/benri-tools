// GET /api/auth/login — Googleログイン開始
// 未設定なら 200 {ok:false, error:'google_not_configured'}（フロントが表示を切り替える）。
// 設定済みなら state を Cookie に保存し Google の認可画面へ 302 リダイレクトする。
// ?return=<URL>（arigato-tools.com 配下のみ許可）があれば、ログイン後にそのURLへ戻す。
// すでにログイン済みで return がある場合は、Google を経由せず直接 return へ飛ばす。

import { getSessionUser } from '../../lib/auth.js';

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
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

    const url = new URL(request.url);
    const returnParam = url.searchParams.get('return') || '';
    const validReturn = returnParam && isValidReturnUrl(returnParam) ? returnParam : '';

    // ログイン済みなら Google を経由しない
    const user = await getSessionUser(request, env);
    if (user && validReturn) {
      return new Response(null, {
        status: 302,
        headers: { Location: validReturn, 'Cache-Control': 'no-store' },
      });
    }

    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return json({ ok: false, error: 'google_not_configured' }, 200);
    }

    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const state = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

    // redirect_uri は request.url から組み立てる（ハードコード禁止）
    const redirectUri = new URL('/api/auth/callback', request.url).toString();

    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
    });
    const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString();

    const headers = new Headers();
    headers.set('Location', authUrl);
    headers.append('Set-Cookie', `chishiki_oauth_state=${encodeURIComponent(state)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`);
    if (validReturn) {
      headers.append('Set-Cookie', `chishiki_oauth_return=${encodeURIComponent(validReturn)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`);
    }
    headers.set('Cache-Control', 'no-store');
    return new Response(null, { status: 302, headers });
  } catch (e) {
    return json({ ok: false, error: 'server_error' }, 500);
  }
}
