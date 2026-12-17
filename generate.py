#!/usr/bin/env python3
"""
tools.json を唯一の正解データ（Single Source of Truth）として、
index.html のツール一覧部分と sitemap.xml を自動生成するスクリプト。

■ 使い方
    python3 generate.py
    ※ 通常は手で実行しなくてOK。tools.json を main に push すると、
      GitHub Actions（generate.yml）が自動で実行する

■ ファイル構成（すべてリポジトリ直下のフラット構成）
    tools.json            … ツール一覧の正解データ（これだけ手で編集する）
    index.html            … トップページ本体（★直接編集してOK）
                            ただしTOOLLIST_START〜ENDの間だけは自動置換されるので触らない
                            （目印コメントを消すと生成が止まる）
    sitemap.xml           … 自動生成される完成品（★直接編集しない）

■ 新しいツールを追加するとき
    1. 直下に <id>.html を作る
    2. tools.json に1件追記する
       （id / name / url / file / emoji / category / desc を埋める）
       ・urlは絶対URL（https://arigato-tools.com/<id>）。sitemap.xmlにそのまま出力される
       ・前の行の末尾のカンマを忘れない（JSON構文エラーになると生成が止まる）
    3. 同じコミットで main に push する
       → Actionsが index.html のツール一覧部分と sitemap.xml を自動更新する

■ 本番ドメイン
    arigato-tools.com 固定（sitemap.xml・canonicalタグ共通）
"""

import json
from pathlib import Path
from xml.sax.saxutils import escape

BASE_DIR = Path(__file__).resolve().parent
TOOLS_JSON = BASE_DIR / "tools.json"
# index.html自体を読み込み、目印の間だけ書き換える（別テンプレは使わない）
INDEX_HTML = BASE_DIR / "index.html"
DIST_DIR = BASE_DIR

DOMAIN = "https://arigato-tools.com"

TOOLLIST_START = "<!-- TOOLLIST_START -->"
TOOLLIST_END = "<!-- TOOLLIST_END -->"
JSONLD_START = "<!-- JSONLD_START -->"
JSONLD_END = "<!-- JSONLD_END -->"


def load_tools():
    with open(TOOLS_JSON, encoding="utf-8") as f:
        return json.load(f)


# トップページ一覧のジャンル分け（表示順＝この並び順）
# カテゴリは tools.json の "category" を見る。和暦（wareki）は
# tools.json 側で "calc"（日常の計算）にしている。
CATEGORIES = [
    ("calc", "🧮 日常の計算"),
    ("fin", "💰 お金の計算"),
    ("conv", "🔄 変換"),
    ("util", "🛠️ 便利ツール"),
    ("doc", "📄 書類・図鑑"),
]

# カテゴリ別ページ（検索の入口を増やすための一覧ページ）
# tools.json が変わるたびに自動生成される。トップページの一覧はそのまま残る。
CATEGORY_PAGES = [
    ("calc", "category-calc", "日常の計算", "年齢・営業日・単価比較など、日常でよく使う計算ツールをまとめました。登録不要・無料で、ブラウザだけで使えます。"),
    ("fin", "category-fin", "お金の計算", "借金返済・住宅ローン・積立NISA・FIREなど、お金まわりのシミュレーターをまとめました。登録不要・無料で、ブラウザだけで使えます。"),
    ("conv", "category-conv", "変換", "PDFと画像の変換、文章変換、WAVからMP3への変換など、ファイルや文章の変換ツールをまとめました。登録不要・無料で、ブラウザだけで使えます。"),
    ("util", "category-util", "便利", "タスク管理・画像編集・PDF編集・工事写真帳など、作業に使える便利ツールをまとめました。登録不要・無料で、ブラウザだけで使えます。"),
    ("doc", "category-doc", "書類・図鑑", "見積書・請求書の作成やUI用語図鑑など、書類づくりと調べものに使えるツールをまとめました。登録不要・無料で、ブラウザだけで使えます。"),
]


# カテゴリページの説明文（AdSense対策：一覧だけのページにしないための独自解説）
# 各カテゴリ (できること, 代表ツールの使い分け, 選び方の目安) の3段落・合計300〜500字。
# ツールを増減したら、代表ツールの名前が実態と合っているかここも見直すこと。
CATEGORY_GUIDES = {
    "calc": (
        "年齢や日付の確認、買い物の単価比べ、食事や健康まわりの目安など、暮らしの中で「ちょっと計算したい」場面を集めたカテゴリです。書類に書く年齢や和暦を確かめたいとき、納期までの営業日を数えたいとき、内容量の違う商品のどちらが得か迷ったときなど、電卓だけでは面倒な計算を入力欄に沿って進められます。",
        "代表ツールの使い分けは、年齢そのものを知りたいなら年齢計算、元号と西暦を行き来したいなら年齢西暦和暦変換、土日・祝日を除く日数なら営業日計算です。お得さの比較は、価格と内容量だけなら単価比較、たんぱく質などの栄養まで見たいなら栄養コスパ比較が向いています。消費カロリーや妊娠週数、児童手当のように前提で結果が変わるものは、入力条件を変えて幅を見る使い方がおすすめです。",
        "選び方の目安は、まず「日付」「お得さ」「体の目安」のどれを知りたいかで絞ることです。結果は入力した前提に基づく目安なので、児童手当などの制度や妊娠週数など大事な判断では、自治体や医療機関の案内でも確認してください。",
    ),
    "fin": (
        "借金や住宅ローンの返済、賃貸にかかる総額、積立投資やFIREの見通し、家計やシフト給料の記録まで、お金まわりの試算と記録を集めたカテゴリです。大きな買い物や住まいの判断、将来の資産形成のように、月々の金額だけでなく何年か先の合計や残高の推移まで見たい場面で役立ちます。",
        "使い分けは目的で分けると分かりやすくなります。返済を減らしたい場合は借金返済シミュレーションや住宅ローン算定、住まい方を比べたい場合は賃貸総額シミュレーター、増やす計画なら積立NISAや配当金計算、資産が何歳まで持つかを見たいならFIREシミュレーターです。日々の記録が目的のときは家計簿、投資の回収状況は収支記録カレンダー、勤務シフトから給料を出すならシフト給料カレンダーが合います。",
        "選び方の目安は「減らす・増やす・記録する」のどれかから選ぶことです。金利や利回り、税金などの前提を少し変えるだけで結果は大きく動くので、楽観と慎重の両方の条件で試し、無理のない範囲か確かめてください。試算は将来を保証するものではありません。",
    ),
    "conv": (
        "ファイルや文章の形式を変えたいときに使う変換ツールのカテゴリです。PDFを画像にしたり、複数の画像を1つのPDFにまとめたり、WAV音声をMP3にしたりと、送る相手や使うアプリに合わせて形式をそろえる作業をブラウザで済ませられます。文章変換では、文字数カウントや全角・半角の変換、置換、改行の整理といったテキスト整形もできます。",
        "使い分けは、元の形式と欲しい形式で決まります。書類を画像として貼りたい、画像を書類としてまとめたい場合はPDF⇔画像変換、録音したWAVを容量の小さいMP3で共有したい場合はWAV→MP3変換、原稿やデータの表記ゆれを整えたい場合は文章変換です。PDFのページを並べ替えたり結合したりしたいときは、変換カテゴリではなく便利ツールのPDF結合・ページ整理が向いています。",
        "選び方の目安は、変換後の使い道を先に決めることです。音声はビットレートを上げるほど音質と容量が増え、画像は形式や解像度で見やすさが変わります。大切なファイルは元のデータを残したまま変換し、仕上がりを開いて確認してから共有してください。",
    ),
    "util": (
        "タスク管理や画像・PDFの編集、QRコード作成、音声のカット、工事写真帳の作成など、作業そのものを進めるための道具を集めたカテゴリです。1人でファイルや予定を整理するものから、個室チャットや共有付箋ボードのように複数人で使うもの、5五将棋や五目並べのような暇つぶしゲームまで幅広くそろっています。",
        "使い分けの例として、PDFを1つにまとめページ順を整えるならPDF結合・ページ整理、PDFにハイライトや文字・コメントを書き込むならPDF編集、写真の大きさや切り抜きなら画像編集です。共有の場面では、会話を残したいなら個室チャット、アイデアを付箋で並べたいなら共有付箋ボード、誰でも書き込める掲示板がよいなら伝言板が合います。やることの優先順位付けはタスク管理、順番を公平に決めたいときは順番決めツールが便利です。",
        "選び方の目安は「1人の作業か、みんなで使うか」と「ファイル加工か、記録・共有か」で絞ることです。招待URLで入れる共有ツールは、URLを知っている人が参加できる仕組みなので、送る相手の範囲を確認してから使ってください。",
    ),
    "doc": (
        "取引先へ出す見積書・請求書の作成と、UI用語を調べる図鑑という、書類づくりと調べもののためのカテゴリです。件数は多くありませんが、スマホから書類を作ってPDFやPNGで出力し、コンビニ印刷につなげたい場面や、画面デザインの用語をその場で確認したい場面など、目的がはっきりしたときにすぐ使える道具を置いています。",
        "使い分けはシンプルで、金額や宛名の入った書類を作るなら見積書・請求書作成ツール、モーダルやトーストといった画面部品の名前と意味を調べるならUI用語図鑑です。図鑑は12カテゴリに分かれて検索できるので、開発やデザインの打ち合わせで言葉が通じないときに、短い説明と合わせて確認する使い方に向いています。",
        "選び方の目安として、書類を出す前には宛名・品目・数量・単価・税額・合計が取引内容と合っているか、出力したPDFやPNGで崩れがないかを必ず見直してください。金額の最終確認は利用者自身の責任になるため、送信や印刷の前に一度保存して読み返すのがおすすめです。",
    ),
}

def tool_li(t) -> str:
    # data-yomi：トップページの「名前順（五十音）」並び替えで使う読み仮名
    yomi = escape(t.get("yomi", ""))
    yomi_attr = f' data-yomi="{yomi}"' if yomi else ""
    return (
        f"  <li{yomi_attr}>\n"
        f'    <a href="{escape(t["file"])}">{escape(t["name"])}</a>\n'
        f'    <div class="desc">{escape(t["desc"])}</div>\n'
        "  </li>"
    )


def build_tool_list_html(tools) -> str:
    """ジャンルごとに <section class="tool-group"> のカードを作り、
    tools.json の並び順どおりに <li> を並べる。見出しには件数を入れる。
    トップページのCSS（.tool-groups）が画面幅で1〜4列に並べ、
    JS（検索・並び替え）がカード単位で表示を制御する。"""
    items = []
    known = {cat_id for cat_id, _ in CATEGORIES}
    for cat_id, cat_label in CATEGORIES:
        group = [t for t in tools if t.get("category") == cat_id]
        if not group:
            continue
        items.append(
            f'  <section class="tool-group" data-category="{cat_id}">\n'
            f"    <h2>{cat_label}（{len(group)}件）</h2>\n"
            '    <ul class="tool-list">'
        )
        items.extend(tool_li(t) for t in group)
        items.append("    </ul>\n  </section>")
    # カテゴリ未設定・未知のカテゴリのツールがあれば末尾にそのまま追加（取りこぼし防止）
    rest = [t for t in tools if t.get("category") not in known]
    if rest:
        items.append('  <ul class="tool-list">')
        items.extend(tool_li(t) for t in rest)
        items.append("  </ul>")
    return "\n".join(items)


def build_jsonld_html(tools) -> str:
    """検索エンジン向け構造化データ（ItemList）をtools.jsonから作る。"""
    item_list = {
        "@context": "https://schema.org",
        "@type": "ItemList",
        "name": "無料計算ツール集",
        "numberOfItems": len(tools),
        "itemListElement": [
            {
                "@type": "ListItem",
                "position": i + 1,
                "name": t["name"],
                "url": t["url"],
            }
            for i, t in enumerate(tools)
        ],
    }
    body = json.dumps(item_list, ensure_ascii=False, indent=2)
    return f'<script type="application/ld+json">\n{body}\n</script>'


def replace_between(html: str, start_marker: str, end_marker: str, inner: str) -> str:
    start_idx = html.index(start_marker) + len(start_marker)
    end_idx = html.index(end_marker)
    return html[:start_idx] + "\n" + inner + "\n" + html[end_idx:]


def build_index_html(tools) -> str:
    if not INDEX_HTML.exists():
        raise FileNotFoundError(f"index.html が見つかりません: {INDEX_HTML}")

    template_html = INDEX_HTML.read_text(encoding="utf-8")

    if TOOLLIST_START not in template_html or TOOLLIST_END not in template_html:
        raise ValueError("index.html に TOOLLIST_START / TOOLLIST_END の目印がありません")

    html = replace_between(
        template_html, TOOLLIST_START, TOOLLIST_END, build_tool_list_html(tools)
    )
    if JSONLD_START in html and JSONLD_END in html:
        html = replace_between(html, JSONLD_START, JSONLD_END, build_jsonld_html(tools))
    return html

def build_category_page(cat_id, slug, title, intro, tools) -> str:
    group = [t for t in tools if t.get("category") == cat_id]
    label = dict(CATEGORIES).get(cat_id, title)
    items = []
    for t in group:
        items.append(
            '    <div class="update-item"><div class="update-body">'
            f'<a href="/{escape(t["file"].removesuffix(".html"))}">{escape(t.get("emoji", ""))} {escape(t["name"])}</a><br>'
            f'{escape(t["desc"])}</div></div>'
        )
    others = "　".join(
        f'<a href="/{s}">{escape(ti + "ツール" if cid in ("conv", "util") else ti)}</a>'
        for cid, s, ti, _ in CATEGORY_PAGES if cid != cat_id
    )
    guide = CATEGORY_GUIDES.get(cat_id)
    guide_html = ""
    if guide:
        guide_html = (
            '  <section class="tool-desc">\n'
            f"    <h2>{escape(title)}カテゴリでできること</h2>\n"
            f"    <p>{escape(guide[0])}</p>\n"
            "    <h3>代表ツールの使い分け</h3>\n"
            f"    <p>{escape(guide[1])}</p>\n"
            "    <h3>選び方の目安</h3>\n"
            f"    <p>{escape(guide[2])}</p>\n"
            "  </section>\n\n"
        )
    desc = f"ありがとうツールズの{title}カテゴリ。{intro}"
    return f"""<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-2195458991382480" crossorigin="anonymous"></script>
<link rel="canonical" href="{DOMAIN}/{slug}">
<script async src="https://www.googletagmanager.com/gtag/js?id=G-NXJCSR0EX1"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){{dataLayer.push(arguments);}}
  gtag('js', new Date());
  gtag('config', 'G-NXJCSR0EX1');
</script>
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>{title}ツール一覧｜ありがとうツールズ</title>
<meta name="description" content="{escape(desc)}">
<meta property="og:title" content="{title}ツール一覧｜ありがとうツールズ">
<meta property="og:description" content="{escape(desc)}">
<meta property="og:url" content="{DOMAIN}/{slug}">
<meta property="og:image" content="{DOMAIN}/ogp-default.png">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=BIZ+UDPGothic:wght@400;700&display=swap" rel="stylesheet">
<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script>
<link rel="stylesheet" href="/common.css">
<style>
  .tool-desc {{
    background: var(--color-card);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-card);
    padding: 2px 2px;
    margin-bottom: 2px;
    font-size: var(--fs-s);
    line-height: 1.8;
    color: var(--color-text-sub);
    box-shadow: 0 1px 4px rgba(0,0,0,0.06);
  }}
  .tool-desc h2 {{ font-size: var(--fs-m); color: var(--color-text); margin-bottom: 2px; }}
  .tool-desc h3 {{ font-size: var(--fs-s); color: var(--color-text); margin: 2px 0 2px; }}
  .tool-desc p {{ margin-bottom: 2px; }}
  .update-item {{ display: flex; gap: 2px; padding: 2px 0; border-bottom: 1px solid var(--color-border); }}
  .update-item:last-child {{ border-bottom: none; }}
  .update-body {{ font-size: var(--fs-s); line-height: 1.8; color: var(--color-text-sub); }}
</style>
</head>
<body>
<div class="container">

  <div id="topNavSlot"></div>

  <header>
    <h1>{label}</h1>
    <p class="subtitle">{intro}</p>
  </header>

{guide_html}  <section class="tool-desc">
    <h2>{title}ツール一覧（{len(group)}件）</h2>
{chr(10).join(items)}
    <h3>ほかのカテゴリ</h3>
    <p>{others}　<a href="/">ツール一覧トップ</a></p>
  </section>

  <div id="shareAreaSlot"></div>
  <div id="resetBtnSlot"></div>
  <div id="bottomNavSlot"></div>
  <div id="adAreaSlot"></div>

</div>

<div id="qrModalSlot"></div>
<div id="footerSlot"></div>

<script src="/common.js"></script>

</body>
</html>
"""


def build_sitemap_xml(tools) -> str:
    lines = ['<?xml version="1.0" encoding="UTF-8"?>']
    lines.append('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">')
    lines.append(f"  <url><loc>{DOMAIN}/</loc></url>")
    for path in ["/updates", "/guide", "/about.html", "/privacy-policy.html", "/terms.html",
                 "/en/", "/en/util-wav-mp3", "/en/util-pdf-merge", "/en/image-editor", "/en/util-audio-cutter"]:
        lines.append(f"  <url><loc>{DOMAIN}{path}</loc></url>")
    for _cid, slug, _title, _intro in CATEGORY_PAGES:
        lines.append(f"  <url><loc>{DOMAIN}/{slug}</loc></url>")
    for t in tools:
        lines.append(f"  <url><loc>{escape(t['url'])}</loc></url>")
    lines.append("</urlset>")
    return "\n".join(lines) + "\n"


def main():
    tools = load_tools()
    DIST_DIR.mkdir(parents=True, exist_ok=True)

    index_html = build_index_html(tools)
    index_path = INDEX_HTML
    index_path.write_text(index_html, encoding="utf-8")
    print(f"✓ 生成しました: {index_path}  ({len(tools)}件のツールを掲載)")

    for cat_id, slug, title, intro in CATEGORY_PAGES:
        page_path = DIST_DIR / f"{slug}.html"
        page_path.write_text(build_category_page(cat_id, slug, title, intro, tools), encoding="utf-8")
        print(f"✓ 生成しました: {page_path}")

    sitemap_xml = build_sitemap_xml(tools)
    sitemap_path = DIST_DIR / "sitemap.xml"
    sitemap_path.write_text(sitemap_xml, encoding="utf-8")
    print(f"✓ 生成しました: {sitemap_path}  ({len(tools) + 1}件のURL)")


if __name__ == "__main__":
    main()
