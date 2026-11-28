-- Esquema inicial de Insta Manager.
-- Todas las fechas se guardan como texto ISO 8601 en UTC (toISOString), comparables como cadenas.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,                 -- sha256 del token de la cookie
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  ig_user_id TEXT NOT NULL,
  username TEXT,
  profile_picture_url TEXT,
  followers_count INTEGER,
  api_mode TEXT NOT NULL DEFAULT 'instagram_login'
    CHECK (api_mode IN ('instagram_login', 'facebook_login')),
  app_id TEXT NOT NULL,
  app_secret_enc TEXT,
  access_token_enc TEXT,
  token_expires_at TEXT,
  token_updated_at TEXT,
  timezone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (status IN ('unverified', 'ok', 'token_expiring', 'error')),
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  duration_sec REAL,
  filename TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('image', 'carousel', 'reel', 'story')),
  caption TEXT NOT NULL DEFAULT '',
  share_to_feed INTEGER NOT NULL DEFAULT 0,
  cover_url TEXT,
  location_id TEXT,
  alt_text TEXT,
  collaborators TEXT NOT NULL DEFAULT '[]', -- JSON: array de usernames
  scheduled_at TEXT,
  status TEXT NOT NULL
    CHECK (status IN ('draft', 'scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,               -- reintento automático pendiente (backoff)
  locked_at TEXT,                     -- momento en que pasó a 'publishing'
  ig_container_id TEXT,               -- contenedor creado en Instagram (para recuperación)
  last_error TEXT,
  ig_media_id TEXT,
  permalink TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_posts_due ON posts(status, scheduled_at, next_attempt_at);
CREATE INDEX idx_posts_account ON posts(account_id);

CREATE TABLE post_media (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (post_id, position)
);
CREATE INDEX idx_post_media_media ON post_media(media_id);
