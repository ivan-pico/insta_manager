-- Publicaciones ya existentes en el perfil de Instagram (solo lectura), sincronizadas desde la Graph API.
-- Las URLs de media_url / thumbnail_url caducan: se refrescan en cada sincronización; nunca se descargan.
CREATE TABLE instagram_media (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ig_media_id TEXT NOT NULL,
  media_type TEXT,
  media_product_type TEXT,
  caption TEXT,
  permalink TEXT,
  media_url TEXT,
  thumbnail_url TEXT,
  timestamp TEXT,
  like_count INTEGER,
  comments_count INTEGER,
  children TEXT NOT NULL DEFAULT '[]', -- JSON
  synced_at TEXT NOT NULL,
  UNIQUE (account_id, ig_media_id)
);
CREATE INDEX idx_instagram_media_account_ts ON instagram_media(account_id, timestamp);

ALTER TABLE accounts ADD COLUMN last_sync_at TEXT;
ALTER TABLE accounts ADD COLUMN last_sync_error TEXT;
