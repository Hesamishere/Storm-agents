CREATE TABLE IF NOT EXISTS telegram_sessions (
  chat_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL DEFAULT 'general',
  mode TEXT NOT NULL DEFAULT 'solo' CHECK (mode IN ('solo', 'council')),
  history_json TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_telegram_sessions_updated_at
ON telegram_sessions(updated_at);
