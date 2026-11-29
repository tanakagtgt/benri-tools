-- 知識共有型SNS（第1段階試作） D1スキーマ
-- 適用方法: wrangler d1 execute CHISHIKI_DB --file=schema.sql
-- ※キー類の値はこのファイルに書かないこと

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE,
  email TEXT,
  nickname TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT,
  expires_at TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT,
  nickname TEXT,
  category TEXT,
  theme TEXT,
  title TEXT,
  body TEXT,
  source_url TEXT,
  ai_status TEXT DEFAULT 'skipped',
  ai_reason TEXT,
  created_at TEXT,
  deleted INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_posts_user_created ON posts(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_posts_deleted_id ON posts(deleted, id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
