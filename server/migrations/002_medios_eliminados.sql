-- Limpieza manual de medios: la fila se conserva (para que el historial de publicaciones no se rompa)
-- y se marca con la fecha de borrado del archivo.
ALTER TABLE media ADD COLUMN deleted_at TEXT;
