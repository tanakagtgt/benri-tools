/* =====================================================
   common.js
   全ツール共通のJS処理（おすすめ読込／シェア／コピー／
   localStorage保存復元／トグル／リセット／テーマ切替等）

   ★このファイルはツールごとに書き換えない（共通処理のみ）
   ★ツール固有の設定・ロジックは各ツールのHTML内<script>に書く

   【各ツール側で必ず定義しておく変数・関数（呼び出し前提）】
   - CURRENT_TOOL_ID   : string  … tools.json内の自ツールid
   - STORAGE_KEY        : string  … localStorage保存キー
   - STORAGE_FIELDS      : array   … 保存対象input/selectのid一覧
   - INPUT_LABELS        : object  … テキスト/Excelコピー用ラベル
   - RESULT_LABELS       : object  … 結果表示用ラベル（main/subA〜C）
   - calculateInputs()   : function … 入力値取得ロジック
   - calculateResult(inputs) : function … 計算ロジック（不正時はnull）
   - displayResult(result)   : function … 結果表示ロジック
   - buildShareText(result)  : function … シェア用テキスト
   - buildShareUrl()         : function … シェア用URL（省略時は現在URL）
   ===================================================== */

/* =====================================================
   テーマ管理（ライト/ダークモード）
   - 保存キー: THEME_STORAGE_KEY（'light' | 'dark'）
   - 優先順位：①localStorageの保存値 → ②OS設定(prefers-color-scheme) → ③ライト固定
   - チラつき(FOUC)防止のため、DOMContentLoadedを待たずに
     スクリプト読込時点で即座に適用する
   - ★ボタンの見た目同期はinjectCommonUI()実行後に別途行う
     （この時点ではまだボタン要素がDOMに存在しないため）
   ===================================================== */
const THEME_STORAGE_KEY = 'arigato_theme';

function getPreferredTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch (e) {
    // プライベートモード等でlocalStorageが使えない場合は無視
  }
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  updateThemeButtons(theme);
}

function updateThemeButtons(theme) {
  const lightBtn = document.getElementById('themeBtnLight');
  const darkBtn = document.getElementById('themeBtnDark');
  if (lightBtn) lightBtn.classList.toggle('active', theme === 'light');
  if (darkBtn) darkBtn.classList.toggle('active', theme === 'dark');
  const themeTgl = document.getElementById('themeToggle');
  if (themeTgl) themeTgl.checked = theme === 'dark';
  const mpThemeTgl = document.getElementById('mpThemeToggle');
  if (mpThemeTgl) mpThemeTgl.checked = theme === 'dark';
}

function setTheme(theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch (e) {
    // 保存できなくても表示切替自体は行う
  }
  applyTheme(theme);
}

// スクリプト読込時点で即時適用（この時点ではボタンは未生成のためupdateThemeButtonsは何もしない）
applyTheme(getPreferredTheme());

// OS側のテーマ設定が変わった時、ユーザーが手動選択済みでなければ追従する
if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    try {
      if (localStorage.getItem(THEME_STORAGE_KEY)) return; // 手動選択済みなら追従しない
    } catch (err) {
      // 何もしない
    }
    applyTheme(e.matches ? 'dark' : 'light');
  });
}

/* =====================================================
   上部ナビの開閉（ユーザーが任意でハンバーガーに収納できる）
   - 既定は「開いた状態」。閉じた場合だけ localStorage に保存する
   - 保存キー: NAV_STORAGE_KEY（'closed' のときだけ閉じる）
   ===================================================== */
const NAV_STORAGE_KEY = 'arigato_nav';

function getNavState() {
  try {
    return localStorage.getItem(NAV_STORAGE_KEY) === 'closed' ? 'closed' : 'open';
  } catch (e) {
    // プライベートモード等でlocalStorageが使えない場合は開いた状態
    return 'open';
  }
}

function applyNavState(state) {
  const nav = document.getElementById('topNavBar');
  const burger = document.getElementById('navBurger');
  if (nav) nav.style.display = state === 'closed' ? 'none' : '';
  if (burger) burger.style.display = state === 'closed' ? '' : 'none';
}

function setNavState(state) {
  try {
    localStorage.setItem(NAV_STORAGE_KEY, state);
  } catch (e) {
    // 保存できなくても開閉自体は行う
  }
  applyNavState(state);
}

/* =====================================================
   ハンバーガーメニュー（右上の「☰」から開くパネル）
   - 中身：一覧に戻る／テーマ切替／シェア／リセット／
           タイトル表示トグル／ナビの収納・表示
   - パネル外クリックで閉じる
   ===================================================== */
function toggleNavMenu() {
  const panel = document.getElementById('navMenuPanel');
  if (!panel) return;
  const willOpen = panel.style.display === 'none';
  panel.style.display = willOpen ? '' : 'none';
  if (willOpen) syncNavMenu();
}

function closeNavMenu() {
  const panel = document.getElementById('navMenuPanel');
  if (panel) panel.style.display = 'none';
}

function syncNavMenu() {
  // リセット項目は、このページにリセットボタンがある時だけ出す
  const resetItem = document.getElementById('navMenuReset');
  if (resetItem) resetItem.style.display = document.querySelector('.btn-reset') ? '' : 'none';
  // タイトル表示トグルは、ヘッダーがあるページだけ出す
  const headerRow = document.getElementById('headerToggleRow');
  if (headerRow) headerRow.style.display = document.querySelector('header') ? '' : 'none';
  const tgl = document.getElementById('headerToggle');
  if (tgl) tgl.checked = getHeaderVisible();
  // 解説文トグルは、解説文があるページだけ出す
  const descRow = document.getElementById('descToggleRow');
  if (descRow) descRow.style.display = document.querySelector('.tool-desc') ? '' : 'none';
  const dtgl = document.getElementById('descToggle');
  if (dtgl) dtgl.checked = getDescVisible();
  // 収納・表示のラベルは現在の状態に合わせる
  const col = document.getElementById('navMenuCollapse');
  if (col) col.textContent = getNavState() === 'closed' ? '☰ ナビを表示する' : '✕ ナビを収納する';
}

function navMenuCollapse() {
  setNavState(getNavState() === 'closed' ? 'open' : 'closed');
  closeNavMenu();
}

// パネル外をクリックしたら閉じる（☰ボタン自体のクリックはtoggleNavMenuに任せる）
document.addEventListener('click', (e) => {
  const panel = document.getElementById('navMenuPanel');
  if (!panel || panel.style.display === 'none') return;
  if (e.target.closest('#navMenuPanel') || e.target.closest('.nav-menu-btn')) return;
  closeNavMenu();
});

/* =====================================================
   タイトル＋説明（ページヘッダー）の表示・非表示
   - 既定は表示。隠した場合だけ localStorage に保存する
   - 保存キー: HEADER_STORAGE_KEY（'hidden' のときだけ隠す）
   ===================================================== */
const HEADER_STORAGE_KEY = 'arigato_header';

function getHeaderVisible() {
  try {
    return localStorage.getItem(HEADER_STORAGE_KEY) !== 'hidden';
  } catch (e) {
    return true;
  }
}

function applyHeaderVisible() {
  const header = document.querySelector('header');
  if (header) header.style.display = getHeaderVisible() ? '' : 'none';
  const tgl = document.getElementById('headerToggle');
  if (tgl) tgl.checked = getHeaderVisible();
}

function setHeaderVisible(visible) {
  try {
    localStorage.setItem(HEADER_STORAGE_KEY, visible ? 'shown' : 'hidden');
  } catch (e) {
    // 保存できなくても表示切替自体は行う
  }
  applyHeaderVisible();
}

/* =====================================================
   解説文（.tool-desc）の表示・非表示
   - 既定は表示（SEO・AdSense対策）。隠した場合だけ保存する
   - 文章自体はHTML内に残り、display:none で隠すだけ
   ===================================================== */
const DESC_STORAGE_KEY = 'arigato_desc';

function getDescVisible() {
  try {
    return localStorage.getItem(DESC_STORAGE_KEY) !== 'hidden';
  } catch (e) {
    return true;
  }
}

function applyDescVisible() {
  const visible = getDescVisible();
  document.querySelectorAll('.tool-desc').forEach(el => {
    el.style.display = visible ? '' : 'none';
  });
  const tgl = document.getElementById('descToggle');
  if (tgl) tgl.checked = visible;
}

function setDescVisible(visible) {
  try {
    localStorage.setItem(DESC_STORAGE_KEY, visible ? 'shown' : 'hidden');
  } catch (e) {
    // 保存できなくても表示切替自体は行う
  }
  applyDescVisible();
}

/* =====================================================
   状態管理（トグルの現在値）
   ===================================================== */
let currentToggle = 'A';

/* =====================================================
   初期化
   ===================================================== */
document.addEventListener('DOMContentLoaded', () => {
  injectCommonUI(); // 共通UIブロック（ナビ/広告/シェア/リセット/QR/フッター）を注入
  applyNavState(getNavState()); // 上部ナビの開閉状態（収納したかどうか）を復元
  applyHeaderVisible(); // タイトル＋説明の表示状態を復元
  applyDescVisible(); // 解説文の表示状態を復元
  updateThemeButtons(getPreferredTheme()); // テーマボタンの見た目を現在のテーマに同期
  loadRecommends();  // おすすめツールを非同期で読み込む
  restoreInputs();   // LocalStorageから入力値を復元
  setCopyrightYear(); // フッターの©年号を自動表示
  recordRecentTool(); // 「最近使ったツール」に自ツールを記録（トップ画面で表示）
  initAccountSync(); // ログイン状態の確認と設定同期（未ログイン時は何もしない）
});

/* =====================================================
   共通UIブロックの一括注入
   - htmlには空の<div id="◯◯Slot"></div>だけ置いておく
   - ここでHTMLを一括生成して差し込む
   - common.jsをここだけ直せば全ツール一括反映される
   対象スロット：
     #topNavSlot    → 上部ナビ（ツール一覧に戻る＋テーマ切替）
     #bottomNavSlot → 下部ナビ（ツール一覧に戻る＋おすすめ）
     #adAreaSlot    → 広告エリア
     #shareAreaSlot → シェアエリア
     #resetBtnSlot  → リセットボタン
     #qrModalSlot   → QRコードモーダル
     #footerSlot    → フッター
   ===================================================== */
/* 英語版ページ（<html lang="en">）では共通UIの文言を英語にする */
const IS_EN = document.documentElement.lang === 'en';
const L = IS_EN ? {
  menu: '☰', guest: 'Guest', menuAria: 'Open menu', backToList: '← All tools',
  mypage: '⚙️ My page (settings & saved data)',
  copyUrl: '🔗 Copy URL', postX: '𝕏 Post', sendLine: '💬 Send via LINE',
  qr: '📷 QR code', reset: '🔄 Reset inputs',
  darkTheme: 'Dark theme', titleDesc: 'Title & subtitle', descText: 'Description',
  recommend: 'Recommended:', loading: 'Loading…', sponsor: 'Sponsored',
  shareTitle: '▶ Share this tool', qrTitle: '📷 Share via QR code', close: '✕ Close',
  about: 'About', updates: 'Updates', guide: 'Usage guide',
  privacy: 'Privacy policy', terms: 'Terms', contact: 'Contact',
  copied: '✅ Copied!', loggedInSuffix: ' (logged in)', logout: '↩️ Log out',
  login: '👤 Log in with Google (sync settings)',
} : {
  menu: '☰', guest: 'ゲスト', menuAria: 'メニューを開く', backToList: '← 一覧に戻る',
  mypage: '⚙️ マイページ（設定・保存データ）',
  copyUrl: '🔗 URLをコピー', postX: '𝕏 ポストする', sendLine: '💬 LINEで送る',
  qr: '📷 QRコード', reset: '🔄 入力値をリセット',
  darkTheme: 'ダークテーマ', titleDesc: 'タイトルと説明', descText: '解説文',
  recommend: 'おすすめ：', loading: '読み込み中…', sponsor: 'スポンサー',
  shareTitle: '▶ このツールをシェア', qrTitle: '📷 QRコードでシェア', close: '✕ 閉じる',
  about: 'このサイトについて', updates: '更新情報', guide: '利用ガイド',
  privacy: 'プライバシーポリシー', terms: '利用規約', contact: 'お問い合わせ',
  copied: '✅ コピーしました！', loggedInSuffix: ' でログイン中', logout: '↩️ ログアウト',
  login: '👤 Googleでログイン（設定を同期）',
};

function langSwitchHtml() {
  const alt = document.querySelector('link[rel="alternate"][hreflang="' + (IS_EN ? 'ja' : 'en') + '"]');
  if (!alt) return '';
  return '<a class="nav-menu-item" href="' + alt.getAttribute('href') + '">' +
    (IS_EN ? '🌐 日本語版' : '🌐 English version') + '</a>';
}

function injectCommonUI() {
  const topNav = document.getElementById('topNavSlot');
  if (topNav) topNav.outerHTML = `
<div class="nav-top-right"><button type="button" class="nav-float-btn nav-menu-btn" onclick="toggleNavMenu()" aria-label="${L.menuAria}">${L.menu}</button><div class="account-badge" id="accountBadge" title="${L.guest}">${L.guest}</div></div>
<div class="nav-menu-panel" id="navMenuPanel" style="display:none">
  <a class="nav-menu-item" href="${IS_EN ? '/en/' : '/index.html'}">${L.backToList}</a>
  <a class="nav-menu-item" href="/mypage">${L.mypage}</a>
  ${langSwitchHtml()}
  <div class="nav-menu-sep"></div>
  <button type="button" class="nav-menu-item" onclick="closeNavMenu();shareUrl()">${L.copyUrl}</button>
  <button type="button" class="nav-menu-item" onclick="closeNavMenu();shareX()">${L.postX}</button>
  <button type="button" class="nav-menu-item" onclick="closeNavMenu();shareLine()">${L.sendLine}</button>
  <button type="button" class="nav-menu-item" onclick="closeNavMenu();showQr()">${L.qr}</button>
  <button type="button" class="nav-menu-item" id="navMenuReset" onclick="closeNavMenu();handleReset()">${L.reset}</button>
  <div class="nav-menu-sep"></div>
  <label class="nav-menu-row" id="themeToggleRow">
    <span class="nav-menu-label">${L.darkTheme}</span>
    <input type="checkbox" id="themeToggle" class="nav-toggle-input" onchange="setTheme(this.checked ? 'dark' : 'light')">
    <span class="nav-toggle-track"><span class="nav-toggle-thumb"></span></span>
  </label>
  <label class="nav-menu-row" id="headerToggleRow">
    <span class="nav-menu-label">${L.titleDesc}</span>
    <input type="checkbox" id="headerToggle" class="nav-toggle-input" onchange="setHeaderVisible(this.checked)">
    <span class="nav-toggle-track"><span class="nav-toggle-thumb"></span></span>
  </label>
  <label class="nav-menu-row" id="descToggleRow">
    <span class="nav-menu-label">${L.descText}</span>
    <input type="checkbox" id="descToggle" class="nav-toggle-input" onchange="setDescVisible(this.checked)">
    <span class="nav-toggle-track"><span class="nav-toggle-thumb"></span></span>
  </label>
  <div class="nav-menu-sep"></div>
  <div id="navAccountArea"></div>
</div>`;

  const bottomNav = document.getElementById('bottomNavSlot');
  if (bottomNav) bottomNav.outerHTML = `
<div class="bottom-nav">
  <a class="btn-back" href="${IS_EN ? '/en/' : '/index.html'}">${L.backToList}</a>
  <div class="recommend-wrap">
    <span class="recommend-label">${L.recommend}</span>
    <span id="recommendLinks2">${L.loading}</span>
  </div>
</div>`;

  const adArea = document.getElementById('adAreaSlot');
  if (adArea) {
    adArea.outerHTML = `
<div class="ad-area">
  <div class="ad-area-label">${L.sponsor}</div>
  <ins class="adsbygoogle"
       style="display:inline-block;width:320px;height:100px"
       data-ad-client="ca-pub-2195458991382480"
       data-ad-slot="【広告ユニットIDをここに】"></ins>
</div>`;
    // 固定サイズ広告のpush処理
    // ★動的に挿入したinsタグは自動読込されないため、都度pushが必要
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch (e) {
      // AdSense未読込・広告ブロッカー等で失敗しても他の処理を止めない
    }
  }

  const shareArea = document.getElementById('shareAreaSlot');
  if (shareArea) shareArea.outerHTML = `
<div class="share-area">
  <div class="share-title">${L.shareTitle}</div>
  <div class="share-btns">
    <button class="btn-share" id="btnShareUrl" onclick="shareUrl()">${L.copyUrl}</button>
    <button class="btn-share x-post" onclick="shareX()">${L.postX}</button>
    <button class="btn-share line" onclick="shareLine()">${L.sendLine}</button>
    <button class="btn-share qr" onclick="showQr()">${L.qr}</button>
  </div>
</div>`;

  const resetBtn = document.getElementById('resetBtnSlot');
  if (resetBtn) resetBtn.outerHTML = `<button class="btn-reset" onclick="handleReset()">${L.reset}</button>`;

  const qrModal = document.getElementById('qrModalSlot');
  if (qrModal) qrModal.outerHTML = `
<div class="qr-modal-overlay" id="qrModalOverlay" onclick="closeQrOnOverlay(event)">
  <div class="qr-modal">
    <div class="qr-modal-title" id="qrModalTitle">${L.qrTitle}</div>
    <div id="qrCanvas"></div>
    <div class="qr-modal-url" id="qrUrl"></div>
    <button class="qr-modal-close" onclick="hideQr()">${L.close}</button>
  </div>
</div>`;

  const footer = document.getElementById('footerSlot');
  if (footer) footer.outerHTML = `
<footer>
  © <span id="copyrightYear"></span> アリガイツ
  <nav class="footer-links">
    <a class="footer-back" href="https://x.com/arigaitsu">𝕏(Twitter)</a>
    <a class="footer-back" href="/about.html">${L.about}</a>
    <a class="footer-back" href="/updates">${L.updates}</a>
    <a class="footer-back" href="/guide">${L.guide}</a>
    ${IS_EN ? '' : '<a class="footer-back" href="/order">制作依頼</a>'}
    <a class="footer-back" href="/privacy-policy.html">${L.privacy}</a>
    <a class="footer-back" href="/terms.html">${L.terms}</a>
    <a class="footer-back" href="https://docs.google.com/forms/d/e/1FAIpQLSfUe9UzcRcIRFb4TmDAYKsZ75CcGRjF8Z7Ar_u7a4KgyyNyzQ/viewform?usp=publish-editor" target="_blank" rel="noopener">${L.contact}</a>
  </nav>
</footer>`;
}

/* =====================================================
   リセットボタンの共通ハンドラ
   - 常にresetAll()（標準の入力値クリア）を実行
   - ツール固有の追加リセット処理が必要な場合は、
     各ツールのHTML内<script>で onResetExtra() を定義しておけば
     ここから自動的に呼ばれる（未定義なら何もしない）
   ===================================================== */
function handleReset() {
  resetAll();
  if (typeof onResetExtra === 'function') onResetExtra();
}

/* =====================================================
   フッター©年号の自動表示
   - htmlの <span id="copyrightYear"></span> に現在年を挿入
   - ツール側での書き換えは一切不要（完全共通）
   ===================================================== */
function setCopyrightYear() {
  const el = document.getElementById('copyrightYear');
  if (el) el.textContent = new Date().getFullYear();
}

/* =====================================================
   最近使ったツールの記録（トップの「最近使ったツール」用）
   - 保存先: localStorage 'arigato_recent'（id配列・新しい順・最大10件）
   - CURRENT_TOOL_IDが空（トップページ等）の時は何もしない
   - ★index.html側のINDEX_RECENT_KEYと同じキー名にしておくこと
   ===================================================== */
const RECENT_STORAGE_KEY = 'arigato_recent';
const RECENT_STORE_MAX_COMMON = 10;

function recordRecentTool() {
  if (typeof CURRENT_TOOL_ID === 'undefined' || !CURRENT_TOOL_ID) return;
  try {
    let list = JSON.parse(localStorage.getItem(RECENT_STORAGE_KEY));
    if (!Array.isArray(list)) list = [];
    list = list.filter(id => id !== CURRENT_TOOL_ID);
    list.unshift(CURRENT_TOOL_ID);
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(list.slice(0, RECENT_STORE_MAX_COMMON)));
  } catch (e) {
    // プライベートモード等でlocalStorageが使えない場合は無視
  }
}

/* =====================================================
   おすすめツール読み込み（tools.jsonから）
   - 下部ナビ（recommendLinks2）に反映
   - ★上部ナビはテーマ切替スイッチに変更したためrecommendLinksは廃止
   ===================================================== */
async function loadRecommends() {
  try {
    const res = await fetch('/tools.json');
    const tools = await res.json();

    const current = tools.find(t => t.id === CURRENT_TOOL_ID);
    const others = tools.filter(t => t.id !== CURRENT_TOOL_ID);
    // 同じカテゴリのツールを優先し、足りない分は他カテゴリから補う
    // （トップページは CURRENT_TOOL_ID が空のため従来どおりランダム2件）
    const shuffle = arr => arr.slice().sort(() => Math.random() - 0.5);
    const sameCat = current && current.category
      ? others.filter(t => t.category === current.category)
      : [];
    const rest = others.filter(t => !sameCat.includes(t));
    const picks = [...shuffle(sameCat), ...shuffle(rest)].slice(0, 2);

    const html = picks.length > 0
      ? picks.map(t => `<a class="recommend-link" href="${t.url}">${t.emoji} ${t.name}</a>`).join('')
      : '';

    const el2 = document.getElementById('recommendLinks2');
    if (el2) el2.innerHTML = html;

  } catch (e) {
    const el2 = document.getElementById('recommendLinks2');
    if (el2) el2.textContent = '';
  }
}

/* =====================================================
   トグル切り替え（2択トグルがないツールでは呼ばれない）
   ===================================================== */
function setToggle(val) {
  currentToggle = val;
  const a = document.getElementById('toggleA');
  const b = document.getElementById('toggleB');
  if (a) a.classList.toggle('active', val === 'A');
  if (b) b.classList.toggle('active', val === 'B');
  onInputChange();
}

/* =====================================================
   入力変更時のハンドラ（保存→計算を一括で呼ぶ）
   ===================================================== */
function onInputChange() {
  saveInputs();
  calculate();
}

/* =====================================================
   計算メイン処理（入力取得→計算→表示）
   - calculateInputs / calculateResult / displayResult は
     各ツールのHTML内<script>で定義する
   ===================================================== */
function calculate() {
  const inputs = calculateInputs();
  const result = calculateResult(inputs);

  const errEl = document.getElementById('errorMsg');

  if (result === null) {
    if (errEl) errEl.classList.remove('show');
    reset();
    return;
  }

  if (errEl) errEl.classList.remove('show');
  displayResult(result);
}

/* =====================================================
   リセット（プレースホルダー表示に戻す）
   - bA〜bCがないツールでは自動的に無視される
   ===================================================== */
function reset() {
  const numEl = document.getElementById('resultNum');
  if (numEl) {
    numEl.textContent = '—';
    numEl.classList.add('placeholder');
  }

  ['bA', 'bB', 'bC'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = '—';
    el.classList.add('placeholder');
  });

  ['btnCopyText', 'btnCopyUrlInputs', 'btnQrInputs', 'btnCopyExcel'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.disabled = true;
  });
}

/* =====================================================
   1つのinput/selectから表示用の値を取得する
   ===================================================== */
function getInputDisplayValue(id) {
  const el = document.getElementById(id);
  if (!el) return '';
  if (el.type === 'checkbox') return el.checked ? 'ON' : 'OFF';
  if (el.tagName === 'SELECT') return el.options[el.selectedIndex]?.text ?? el.value;
  return el.value;
}

/* =====================================================
   入力条件を「ラベル：値」の配列で取得
   - INPUT_LABELSに列挙した項目のみ対象
   - トグル（A/B）があるツールは末尾に自動追加
   ===================================================== */
function buildConditionsLines() {
  const lines = Object.keys(INPUT_LABELS).map(
    id => `${INPUT_LABELS[id]}：${getInputDisplayValue(id)}`
  );
  const toggleAEl = document.getElementById('toggleA');
  if (toggleAEl) {
    const activeBtn = document.getElementById(currentToggle === 'A' ? 'toggleA' : 'toggleB');
    lines.push(`設定：${activeBtn.textContent.trim()}`);
  }
  return lines;
}

/* =====================================================
   クリップボードコピー共通処理（ボタンのフィードバック付き）
   ===================================================== */
function copyToClipboard(text, btnId, label) {
  const btn = document.getElementById(btnId);
  navigator.clipboard.writeText(text).then(() => {
    if (btn) {
      btn.textContent = L.copied;
      btn.classList.add('copied');
      setTimeout(() => {
        btn.textContent = label;
        btn.classList.remove('copied');
      }, 2000);
    }
  }).catch(() => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  });
}

/* =====================================================
   結果をテキストでコピー（入力値・条件＋メイン結果のみ）
   ===================================================== */
function copyResultText() {
  const inputs = calculateInputs();
  const result = calculateResult(inputs);
  if (!result) return;

  const lines = [
    '【入力条件】',
    ...buildConditionsLines(),
    '',
    '【計算結果】',
    `${RESULT_LABELS.main}：${result.main.toLocaleString()}`,
  ];

  copyToClipboard(lines.join('\n'), 'btnCopyText', '📄 テキストでコピー');
}

/* =====================================================
   入力値URLコピー／QR（現在の入力値をURLパラメータに乗せる）
   ===================================================== */
function buildShareUrlWithInputs() {
  const params = new URLSearchParams();
  STORAGE_FIELDS.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    params.set(id, el.type === 'checkbox' ? (el.checked ? '1' : '0') : el.value);
  });
  return location.href.split('?')[0] + '?' + params.toString();
}

function copyResultUrlInputs() {
  const inputs = calculateInputs();
  const result = calculateResult(inputs);
  if (!result) return;
  copyToClipboard(buildShareUrlWithInputs(), 'btnCopyUrlInputs', '🔗 入力値URLコピー');
}

function showQrInputs() {
  const inputs = calculateInputs();
  const result = calculateResult(inputs);
  if (!result) return;
  showQr(buildShareUrlWithInputs(), '📷 入力値付きQRコード');
}

/* =====================================================
   Excel用コピー（入力値・条件＋詳細結果、タブ区切り）
   ===================================================== */
function copyResultExcel() {
  const inputs = calculateInputs();
  const result = calculateResult(inputs);
  if (!result) return;

  const rows = [
    ...buildConditionsLines().map(line => line.split('：').join('\t')),
    ...Object.keys(RESULT_LABELS)
      .filter(key => key in result)
      .map(key => `${RESULT_LABELS[key]}\t${result[key].toLocaleString()}`),
  ];

  copyToClipboard(rows.join('\n'), 'btnCopyExcel', '📊 Excel用コピー');
}

/* =====================================================
   LocalStorage：入力値を保存
   ===================================================== */
function saveInputs() {
  try {
    const data = {};
    STORAGE_FIELDS.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      data[id] = el.type === 'checkbox' ? el.checked : el.value;
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (e) {
    // プライベートモード等でlocalStorageが使えない場合は無視
  }
}

/* =====================================================
   LocalStorage：入力値を復元
   ===================================================== */
function restoreInputs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;

    const data = JSON.parse(raw);
    STORAGE_FIELDS.forEach(id => {
      if (!(id in data)) return;
      const el = document.getElementById(id);
      if (!el) return;
      if (el.type === 'checkbox') {
        el.checked = data[id];
      } else {
        el.value = data[id];
      }
    });

    calculate();
  } catch (e) {
    // パース失敗時は無視
  }
}

/* =====================================================
   入力値リセット（STORAGE_FIELDSを全クリア＋localStorage削除）
   ===================================================== */
function resetAll() {
  STORAGE_FIELDS.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.type === 'checkbox') {
      el.checked = false;
    } else {
      el.value = '';
    }
  });

  if (document.getElementById('toggleA')) setToggle('A');

  try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}

  const errEl = document.getElementById('errorMsg');
  if (errEl) errEl.classList.remove('show');
  reset();
}

/* =====================================================
   エラー表示ヘルパー
   ===================================================== */
function showError(msg) {
  const el = document.getElementById('errorMsg');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
}

/* =====================================================
   URLコピー（ツール紹介用シェアURL）
   ===================================================== */
function shareUrl() {
  const url = buildShareUrl();
  const btn = document.getElementById('btnShareUrl');

  navigator.clipboard.writeText(url).then(() => {
    if (btn) {
      btn.textContent = L.copied;
      btn.classList.add('copied');
      setTimeout(() => {
        btn.textContent = L.copyUrl;
        btn.classList.remove('copied');
      }, 2500);
    }
  }).catch(() => {
    prompt('このURLをコピーしてください', url);
  });
}

/* =====================================================
   𝕏（Twitter）シェア
   ===================================================== */
function shareX() {
  const inputs = calculateInputs();
  const result = calculateResult(inputs);
  if (!result) return;

  const text = buildShareText(result) + '\n' + buildShareUrl();
  window.open(
    `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`,
    '_blank'
  );
}

/* =====================================================
   LINEシェア
   ===================================================== */
function shareLine() {
  const inputs = calculateInputs();
  const result = calculateResult(inputs);
  if (!result) return;

  const text = buildShareText(result) + '\n' + buildShareUrl();
  window.open(
    `https://line.me/R/msg/text/${encodeURIComponent(text)}`,
    '_blank'
  );
}

/* =====================================================
   QRコード表示／非表示
   ===================================================== */
function showQr(customUrl, customTitle) {
  const url = customUrl || buildShareUrl();

  const titleEl = document.getElementById('qrModalTitle');
  if (titleEl) titleEl.textContent = customTitle || '📷 QRコードでシェア';

  document.getElementById('qrModalOverlay').classList.add('show');

  const urlEl = document.getElementById('qrUrl');
  if (urlEl) urlEl.textContent = url;

  const canvas = document.getElementById('qrCanvas');
  canvas.innerHTML = '';

  new QRCode(canvas, {
    text: url,
    width: 200,
    height: 200,
    colorDark:  '#111111',
    colorLight: '#ffffff',
    correctLevel: QRCode.CorrectLevel.M
  });
}

function hideQr() {
  document.getElementById('qrModalOverlay').classList.remove('show');
}

function closeQrOnOverlay(e) {
  if (e.target === document.getElementById('qrModalOverlay')) hideQr();
}

/* =====================================================
   アカウント連携（試作）：Googleログイン＋設定のブラウザ間同期
   - ログインは任意。未ログイン時は従来どおり端末内だけで完結する
   - 認証と保存は知識共有SNS（sns.arigato-tools.com）の仕組みを共用する
   - 同期対象は SYNC_KEYS のみ。保存したらサーバーへ送り、
     ページ表示時はサーバーの内容を読み込んで反映する（サーバー優先）
   ===================================================== */
const SYNC_API_BASE = 'https://sns.arigato-tools.com';
const SYNC_KEYS = ['arigato_theme', 'arigato_header', 'arigato_desc', 'arigato_favorites', 'arigato_recent', 'arigato_sort', 'task_manager_tasks_v1', 'task_manager_list_sort_v1', 'task_manager_settings_v1', 'gantt_chart_v1'];
let arigatoSyncUser = null;
const __syncOrigSetItem = Storage.prototype.setItem;
const __syncOrigRemoveItem = Storage.prototype.removeItem;
const __syncPushTimers = {};
const __syncPushState = {}; // key -> { inFlight, dirty, waiters }
let __syncLastError = '';

// サーバーへ即時送信する。同じキーの送信は直列化し、送信中に新しい編集が
// 入ったら完了後にもう一度最新値を送る（古い内容が後から上書きしないため）。
async function syncPushKeyNow(key) {
  if (!arigatoSyncUser) return false;
  clearTimeout(__syncPushTimers[key]);
  let st = __syncPushState[key];
  if (!st) st = __syncPushState[key] = { inFlight: false, dirty: false, waiters: [] };
  if (st.inFlight) {
    st.dirty = true;
    return new Promise(resolve => st.waiters.push(resolve));
  }
  st.inFlight = true;
  let ok = true;
  try {
    do {
      st.dirty = false;
      const value = localStorage.getItem(key);
      const body = JSON.stringify({ key: key, value: value });
      // keepalive 付き fetch はブラウザ側で本文 64KB 上限があり、タスクが
      // 増えると送信自体が失敗する。大きい本文では keepalive を付けない。
      const bodyBytes = new TextEncoder().encode(body).length;
      let res;
      try {
        res = await fetch(SYNC_API_BASE + '/api/sync/settings', {
          method: 'PUT',
          keepalive: bodyBytes < 60000,
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: body,
        });
      } catch (e) {
        // keepalive 上限等で送信できなかった場合は通常送信で再試行する
        res = await fetch(SYNC_API_BASE + '/api/sync/settings', {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: body,
        });
      }
      if (!res.ok) { ok = false; __syncLastError = res.status; }
    } while (st.dirty);
  } catch (e) { ok = false; }
  st.inFlight = false;
  const waiters = st.waiters.splice(0);
  waiters.forEach(resolve => resolve(ok));
  return ok;
}

function syncPushKey(key) {
  if (!arigatoSyncUser) return;
  clearTimeout(__syncPushTimers[key]);
  __syncPushTimers[key] = setTimeout(() => { syncPushKeyNow(key); }, 700);
}

// Ctrl+S / Cmd+S でサーバーへ即時保存（タスク管理ページのみ）
let __syncSaveToastTimer = null;
function showSyncSaveToast(msg) {
  let el = document.getElementById('syncSaveToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'syncSaveToast';
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;right:2px;bottom:2px;z-index:9999;margin:2px;padding:2px 8px;border-radius:6px;background:rgba(0,0,0,.78);color:#fff;font-size:var(--fs-s);line-height:1.6;pointer-events:none;';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(__syncSaveToastTimer);
  __syncSaveToastTimer = setTimeout(() => { el.style.display = 'none'; }, 2000);
}
let __syncManualSaving = false;
async function syncSaveNow() {
  if (__syncManualSaving) return;
  __syncManualSaving = true;
  try {
    if (!arigatoSyncUser) await initAccountSync();
    if (!arigatoSyncUser) { showSyncSaveToast('未ログインのためサーバーへ保存できません'); return; }
    // 画面上の最新状態をlocalStorageへ確定してから送る
    try { if (typeof saveTasks === 'function') saveTasks(); } catch (e) {}
    try { if (typeof saveSettings === 'function') saveSettings(); } catch (e) {}
    try { if (typeof saveListSort === 'function') saveListSort(); } catch (e) {}
    showSyncSaveToast('保存中…');
    const keys = ['task_manager_tasks_v1', 'task_manager_settings_v1', 'task_manager_list_sort_v1'];
    const results = [];
    for (const key of keys) {
      // 初期状態の設定でカスタム構成を上書きしない
      if (key === 'task_manager_settings_v1' && __isDefaultTaskSettings(localStorage.getItem(key))) continue;
      results.push(await syncPushKeyNow(key));
    }
    showSyncSaveToast(results.every(Boolean) ? 'サーバーへ保存しました' : '保存に失敗しました' + (__syncLastError ? '（' + __syncLastError + '）' : ''));
  } finally { __syncManualSaving = false; }
}
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
  if (String(e.key).toLowerCase() !== 's') return;
  if (location.pathname.indexOf('util-task-manager') < 0) return;
  e.preventDefault();
  syncSaveNow();
});

Storage.prototype.setItem = function (key, value) {
  __syncOrigSetItem.call(this, key, value);
  try { if (this === window.localStorage && SYNC_KEYS.indexOf(key) >= 0) syncPushKey(key); } catch (e) {}
};
Storage.prototype.removeItem = function (key) {
  __syncOrigRemoveItem.call(this, key);
  try { if (this === window.localStorage && SYNC_KEYS.indexOf(key) >= 0) syncPushKey(key); } catch (e) {}
};

function arigatoLogin() {
  location.href = SYNC_API_BASE + '/api/auth/login?return=' + encodeURIComponent(location.href);
}

function arigatoLogout() {
  fetch(SYNC_API_BASE + '/api/auth/logout', { method: 'POST', credentials: 'include' })
    .catch(() => {})
    .finally(() => { arigatoSyncUser = null; renderAccountArea(); });
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function renderAccountBadge() {
  let badge = document.getElementById('accountBadge');
  if (!badge) return;
  if (!arigatoSyncUser) {
    badge.title = L.guest;
    badge.textContent = L.guest;
    return;
  }
  const label = arigatoSyncUser.email || arigatoSyncUser.nickname || (IS_EN ? 'Logged in' : 'ログイン中');
  badge.title = label;
  const pic = arigatoSyncUser.picture;
  badge.innerHTML = pic
    ? '<img src="' + escapeHtml(pic) + '" alt="' + escapeHtml(label) + '" referrerpolicy="no-referrer" onerror="this.remove()">'
    : '<span class="account-badge-fallback" role="img" aria-label="' + escapeHtml(label) + '"></span>';
}
function renderAccountArea() {
  renderAccountBadge();
  const area = document.getElementById('navAccountArea');
  if (!area) return;
  if (arigatoSyncUser) {
    const name = escapeHtml(arigatoSyncUser.email || arigatoSyncUser.nickname || (IS_EN ? 'Logged in' : 'ログイン中'));
    area.innerHTML =
      '<div class="nav-menu-row"><span class="nav-menu-label">👤 ' + name + L.loggedInSuffix + '</span></div>' +
      '<button type="button" class="nav-menu-item" onclick="arigatoLogout()">' + L.logout + '</button>';
  } else {
    area.innerHTML =
      '<button type="button" class="nav-menu-item" onclick="arigatoLogin()">' + L.login + '</button>';
  }
}


function __isDefaultTaskSettings(v) {
  try {
    const o = JSON.parse(v);
    if (!o || !Array.isArray(o.boards)) return true;
    const defIds = [5, 2, 1, 4, 3];
    const ids = o.boards.map(b => b && b.id);
    const sameBoards = ids.length === defIds.length && ids.every((id, i) => id === defIds[i]);
    const noCustom = !(o.memos && o.memos.length) && !(o.tagMaster && o.tagMaster.length);
    return sameBoards && noCustom;
  } catch (e) { return true; }
}

let __syncInFlight = false;
function __syncFingerprint(v) {
  let h = 0; const str = String(v || '');
  for (let i = 0; i < str.length; i++) h = ((h << 5) - h + str.charCodeAt(i)) | 0;
  return str.length + ':' + h;
}
async function initAccountSync() {
  if (__syncInFlight) return;
  __syncInFlight = true;
  try { await __initAccountSyncInner(); } finally { __syncInFlight = false; }
}
async function __initAccountSyncInner() {
  renderAccountArea();
  let data;
  try {
    const res = await fetch(SYNC_API_BASE + '/api/sync/settings', { credentials: 'include' });
    if (!res.ok) return;
    data = await res.json();
  } catch (e) { return; }
  if (!data || !data.ok || !data.user) return;
  arigatoSyncUser = data.user;
  renderAccountArea();
  const changed = [];
  try {
    for (const key of SYNC_KEYS) {
      const s = data.settings ? data.settings[key] : null;
      const local = localStorage.getItem(key);
      // タスク管理の設定が初期状態のままの端末が先に送ると、カスタム構成の
      // 端末がサーバー優先で初期状態に上書きされてしまう。初期状態は
      // 「未設定」として扱い、カスタム構成の方を正にする。
      if (key === 'task_manager_settings_v1') {
        const serverDefault = !s || s.value === null || __isDefaultTaskSettings(s.value);
        const localDefault = local === null || __isDefaultTaskSettings(local);
        if (serverDefault && !localDefault) { syncPushKey(key); continue; }
        if (serverDefault && localDefault) continue;
      }
      // 保存失敗等で手元のタスクだけ増えている場合、再読み込みでサーバーの
      // 古い内容に上書きされて消えるのを防ぐ。手元の件数が多い時は手元を送る。
      if (key === 'task_manager_tasks_v1' && s && s.value !== null && local !== null && s.value !== local) {
        try {
          const serverCount = JSON.parse(s.value).length;
          const localCount = JSON.parse(local).length;
          if (localCount > serverCount) { syncPushKey(key); continue; }
        } catch (e) {}
      }
      if (s && s.value !== null && s.value !== local) {
        __syncOrigSetItem.call(localStorage, key, s.value);
        changed.push(key);
      } else if (!s && local !== null) {
        syncPushKey(key); // 初回ログイン時：この端末の内容をサーバーへ送る
      }
    }
  } catch (e) {}
  if (!changed.length) return;
  try { applyTheme(getPreferredTheme()); updateThemeButtons(getPreferredTheme()); } catch (e) {}
  try { applyHeaderVisible(); } catch (e) {}
  try { applyDescVisible(); } catch (e) {}
  // 表示中ツールの保存データが差し替わったら再読み込みして反映する。
  // 同じサーバー値を既に反映済みの場合は再読み込みしない（移行処理で
  // ローカルが書き換わっても無限リロードにならないため）。
  try {
    const reloadKeys = ['task_manager_tasks_v1', 'task_manager_settings_v1'];
    if (typeof STORAGE_KEY !== 'undefined') reloadKeys.push(STORAGE_KEY);
    for (const key of reloadKeys) {
      if (changed.indexOf(key) < 0) continue;
      const fp = __syncFingerprint(data.settings[key].value);
      if (sessionStorage.getItem('arigato_sync_applied_' + key) !== fp) {
        sessionStorage.setItem('arigato_sync_applied_' + key, fp);
        location.reload();
        return;
      }
    }
  } catch (e) {}
}

// 端末を行き来した時に最新を取り直す
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && arigatoSyncUser) initAccountSync();
});
window.addEventListener('focus', () => { if (arigatoSyncUser) initAccountSync(); });
