/* 知識共有SNS（試作） 共通JS
   全ページで読み込む。外部ライブラリ不使用。 */

'use strict';

/* カテゴリー（API仕様の7つ。順番は構想書の例の通り） */
var CATEGORIES = [
  'お金・投資',
  '仕事・業務効率化',
  '健康・運動',
  '暮らし・生活',
  'IT・テクノロジー',
  '趣味・娯楽',
  '学習・教育'
];

/* ユーザー入力を HTML エスケープする */
function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ISO日時を「2026/11/29 23:00」形式にする。不正な値は元の文字列を返す */
function fmtDate(iso) {
  var d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso == null ? '' : iso);
  function pad(n) { return String(n).padStart(2, '0'); }
  return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) +
    ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

/* fetch の共通処理。JSON を返す。401 なら null を返す。
   直近の HTTP ステータスは api.lastStatus に残す（429 などの判定用）。
   ネットワーク失敗時は例外を投げる（呼び出し側で表示を出すこと）。 */
async function api(path, options) {
  var res = await fetch(path, options);
  api.lastStatus = res.status;
  if (res.status === 401) return null;
  var data = await res.json().catch(function () { return null; });
  return data;
}
api.lastStatus = 0;

/* GET /api/me を呼んで結果を返す。
   未ログイン・取得失敗時は null（ページ全体が壊れないよう例外はここで吸収する）。 */
async function getMe() {
  try {
    var data = await api('/api/me');
    if (data && data.ok && data.user) return data.user;
    return null;
  } catch (e) {
    return null;
  }
}

/* Googleログインへ進む。
   Google未設定の場合、GET /api/auth/login は 302 ではなく
   JSON {ok:false, error:'google_not_configured'} を返すため、
   先に fetch で確認し、その場合だけ画面内にメッセージを出す。
   設定済みの場合（302）はそのままログインページへ移動する。 */
async function login() {
  var msgEl = document.getElementById('loginMsg');
  function showLoginMsg(text) {
    if (msgEl) {
      msgEl.textContent = text;
    } else {
      alert(text);
    }
  }
  try {
    var res = await fetch('/api/auth/login', { redirect: 'manual' });
    if (res.type === 'opaqueredirect' || res.status === 302 || res.status === 0) {
      window.location.href = '/api/auth/login';
      return;
    }
    var data = await res.json().catch(function () { return null; });
    if (data && data.error === 'google_not_configured') {
      showLoginMsg('Googleログインはまだ設定されていません。');
      return;
    }
    // JSONでもリダイレクトでもない想定外の応答は、直接移動を試みる
    window.location.href = '/api/auth/login';
  } catch (e) {
    // ネットワーク失敗時も直接移動を試みる（サーバー側で判定させる）
    window.location.href = '/api/auth/login';
  }
}

/* POST /api/auth/logout してトップへ戻る */
async function logout() {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
  } catch (e) {
    // ログアウトの通信に失敗してもトップへ戻る
  }
  window.location.href = 'index.html';
}

/* 各ページ共通のヘッダー部分（<div id="headerAuth"></div>）に、
   ログイン状態に応じたボタン類を表示する。
   取得に失敗した場合は未ログイン扱いで表示し、ページを壊さない。 */
async function renderHeader() {
  var el = document.getElementById('headerAuth');
  if (!el) return;
  el.textContent = '';

  var user = await getMe();

  if (!user) {
    var loginBtn = document.createElement('button');
    loginBtn.type = 'button';
    loginBtn.className = 'btn';
    loginBtn.textContent = 'Googleでログイン';
    loginBtn.addEventListener('click', login);
    el.appendChild(loginBtn);

    var msg = document.createElement('p');
    msg.id = 'loginMsg';
    msg.className = 'login-msg';
    el.appendChild(msg);
    return;
  }

  var name = document.createElement('span');
  name.className = 'nickname';
  name.textContent = user.nickname || '';
  el.appendChild(name);

  var hello = document.createElement('span');
  hello.textContent = 'さん';
  el.appendChild(hello);

  var postBtn = document.createElement('a');
  postBtn.className = 'btn';
  postBtn.href = 'new.html';
  postBtn.textContent = '投稿する';
  el.appendChild(postBtn);

  var settingsLink = document.createElement('a');
  settingsLink.className = 'btn btn-secondary';
  settingsLink.href = 'settings.html';
  settingsLink.textContent = 'ニックネーム設定';
  el.appendChild(settingsLink);

  var logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'btn btn-secondary';
  logoutBtn.textContent = 'ログアウト';
  logoutBtn.addEventListener('click', logout);
  el.appendChild(logoutBtn);
}
