// Gemini Flash-Lite による投稿・コメントチェック
// 注：gemini-2.5-flash-lite は新規プロジェクトでは提供終了（HTTP 404）となったため、
// 後継の gemini-3.5-flash-lite を使う（2026-12-01 変更）。
// 返す形:
// { skipped: true } GEMINI_API_KEY 未設定（チェックなしで通す）
// { ok: true, reason: string } 問題なし
// { ok: false, reason: string } 問題あり（投稿拒否の理由）
// { error: true, reason: string } API呼び出し・応答パースに失敗

async function runCheck(prompt, env) {
  if (!env.GEMINI_API_KEY) return { skipped: true };

  let res;
  try {
    const url =
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key='
      + encodeURIComponent(env.GEMINI_API_KEY);
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (e) {
    return { error: true, reason: 'AIチェックの呼び出しに失敗しました（' + (e && e.name ? e.name : 'fetch error') + '）' };
  }

  if (!res.ok) {
    return { error: true, reason: 'AIチェックの呼び出しに失敗しました（HTTP ' + res.status + '）' };
  }

  let data;
  try {
    data = await res.json();
  } catch {
    return { error: true, reason: 'AIチェックの応答を読み取れませんでした' };
  }

  const text = data
    && data.candidates
    && data.candidates[0]
    && data.candidates[0].content
    && data.candidates[0].content.parts
    && data.candidates[0].content.parts[0]
    ? String(data.candidates[0].content.parts[0].text || '')
    : '';
  if (!text) return { error: true, reason: 'AIチェックから有効な応答が得られませんでした' };

  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // JSON以外（説明文など）が混ざった場合、{...} 部分だけ抜き出して再試行
    const m = text.match(/\{[\s\S]*\}/);
    if (m) {
      try { parsed = JSON.parse(m[0]); } catch { parsed = null; }
    }
  }
  if (!parsed || typeof parsed.ok !== 'boolean') {
    return { error: true, reason: 'AIチェックの応答を判定できませんでした' };
  }
  return { ok: parsed.ok, reason: String(parsed.reason || '') };
}

export async function checkPost({ category, theme, title, body, sourceUrl }, env) {
  const prompt = [
    'あなたは知識共有型SNSの投稿チェック係です。次の投稿が投稿ルールに違反していないか判定してください。',
    '',
    '1. 誹謗中傷・悪口（特定の個人や団体への攻撃、侮辱、差別的な内容）',
    '2. 宣伝・広告（商品・サービス・サイトへの誘導や販売目的の内容）',
    '3. 個人情報（氏名・住所・電話番号・メールアドレスなどの特定につながる情報）',
    '4. 危険な内容（違法行為の助長、健康や安全を害するおそれのある誤った助言など）',
    '5. テーマからの逸脱（指定されたテーマと関係のない内容）',
    '6. 単なる雑談（知識・ノウハウ・実体験の共有になっておらず、日常のつぶやきや感情の吐露だけの内容）',
    '',
    '・批判や異なる意見そのものは禁止しません。建設的な指摘や情報の訂正は問題ありません。',
    '・出典URLがあること自体は宣伝ではありません。出典として妥当なURLなら問題ありません。',
    '',
    `カテゴリー: ${category}`,
    `テーマ: ${theme}`,
    `タイトル: ${title}`,
    `本文: ${body}`,
    `出典・参考URL: ${sourceUrl || '(なし)'}`,
    '',
    '必ず次のJSONだけを返してください。説明文やコードブロックは付けないでください。',
    '{"ok": true/false, "reason": "判定理由を日本語で簡潔に（ok=false の場合は投稿者への具体的な理由）"}',
  ].join('\n');
  return runCheck(prompt, env);
}

// コメント用チェック。投稿と違い、感想・質問・お礼も交流として認める。
// 誹謗中傷・宣伝・個人情報・危険な内容だけを対象にする。
export async function checkComment({ body }, env) {
  const prompt = [
    'あなたは知識共有型SNSのコメントチェック係です。次のコメントがルールに違反していないか判定してください。',
    '',
    '1. 誹謗中傷・悪口（特定の個人や団体への攻撃、侮辱、差別的な内容）',
    '2. 宣伝・広告（商品・サービス・サイトへの誘導や販売目的の内容）',
    '3. 個人情報（氏名・住所・電話番号・メールアドレスなどの特定につながる情報）',
    '4. 危険な内容（違法行為の助長、健康や安全を害するおそれのある誤った助言など）',
    '',
    '・批判や異なる意見、質問、感想、お礼のコメントは問題ありません。建設的な指摘や情報の訂正も問題ありません。',
    '・短いコメントでも、上記1〜4に当てはまらなければ問題ありません。',
    '',
    `コメント: ${body}`,
    '',
    '必ず次のJSONだけを返してください。説明文やコードブロックは付けないでください。',
    '{"ok": true/false, "reason": "判定理由を日本語で簡潔に（ok=false の場合は投稿者への具体的な理由）"}',
  ].join('\n');
  return runCheck(prompt, env);
}
