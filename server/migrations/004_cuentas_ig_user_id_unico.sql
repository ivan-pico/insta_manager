-- BUG-MC-1: una misma cuenta de Instagram no puede darse de alta dos veces.
-- Esta migración está protegida (ver MIGRATION_GUARDS en src/db/index.ts): si ya existen cuentas
-- con el mismo ig_user_id no falla; avisa en el log, no crea el índice y se reintenta en el próximo
-- arranque (cuando el dueño haya borrado o corregido los duplicados).
CREATE UNIQUE INDEX idx_accounts_ig_user_id ON accounts(ig_user_id);
