// セッション関連の共通関数
// Cloudflare Pages Functions + D1。board.js と同じ書き方（SHA-256、JSON、no-store）。
// Cookie名: chishiki_session / 有効期限: 30日

const encoder = new TextEncoder();

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', encoder.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function parseCookies(request) {
  const out = {};
  const header = request.headers.get('Cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (name) out[name] = decodeURIComponent(value);
  }
  return out;
}

// 32バイトのランダムなセッショントークン（hex文字列）
export function generateSessionToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// DBに保存するのはトークンそのものではなくハッシュ（漏洩時の悪用を防ぐ）
export async function hashSessionToken(token) {
  return sha256Hex('chishiki-session:' + token);
}

export function sessionCookie(token) {
  return `chishiki_session=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`;
}

export function clearSessionCookie() {
  return 'chishiki_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
}

// セッションを作成し { token, expiresAt } を返す。DBへの保存まで行う。
export async function createSession(env, userId) {
  const token = generateSessionToken();
  const tokenHash = await hashSessionToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await env.CHISHIKI_DB.prepare(
    'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).bind(tokenHash, userId, expiresAt, now.toISOString()).run();
  return { token, expiresAt };
}

// Cookie chishiki_session から現在のユーザーを取得する。
// 未ログイン・期限切れ・セッションなしの場合は null を返す。
export async function getSessionUser(request, env) {
  if (!env.CHISHIKI_DB) return null;
  const cookies = parseCookies(request);
  const token = cookies.chishiki_session;
  if (!token) return null;
  const tokenHash = await hashSessionToken(token);
  const session = await env.CHISHIKI_DB.prepare(
    'SELECT user_id, expires_at FROM sessions WHERE token_hash = ?'
  ).bind(tokenHash).first();
  if (!session) return null;
  if (Date.parse(session.expires_at) <= Date.now()) return null;
  let user;
  try {
    user = await env.CHISHIKI_DB.prepare(
      'SELECT id, nickname, email, picture FROM users WHERE id = ?'
    ).bind(session.user_id).first();
  } catch (e) {
    // picture 列がまだ無い環境（初回ログイン前）でも認証を止めない
    user = await env.CHISHIKI_DB.prepare(
      'SELECT id, nickname, email FROM users WHERE id = ?'
    ).bind(session.user_id).first();
  }
  if (!user) return null;
  return { id: user.id, nickname: user.nickname, email: user.email, picture: user.picture || '' };
}

// セッションをDBから削除する（ログアウト用）。トークンがなくても何もしない。
export async function deleteSession(request, env) {
  if (!env.CHISHIKI_DB) return;
  const cookies = parseCookies(request);
  const token = cookies.chishiki_session;
  if (!token) return;
  const tokenHash = await hashSessionToken(token);
  await env.CHISHIKI_DB.prepare(
    'DELETE FROM sessions WHERE token_hash = ?'
  ).bind(tokenHash).run();
}
