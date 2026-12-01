-- BUG-MC-3: pausa por cuenta tras un rate limit o al agotar la cuota diaria.
ALTER TABLE accounts ADD COLUMN paused_until TEXT;
ALTER TABLE accounts ADD COLUMN pause_reason TEXT;

-- Fase 2: publicación creada en la app que se borró después de Instagram (se conserva el historial).
ALTER TABLE posts ADD COLUMN deleted_on_instagram_at TEXT;
