import Database from 'better-sqlite3';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type DB = Database.Database;

/** Carpeta con las migraciones SQL versionadas (`NNN_nombre.sql`). */
export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');

export function openDatabase(filePath: string): DB {
  if (filePath !== ':memory:') {
    mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  }
  const db = new Database(filePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  return db;
}

export type MigrationLogger = { warn: (obj: object, msg: string) => void };

/**
 * Comprobaciones previas de migraciones delicadas. Si devuelven un texto, la migración NO se aplica
 * (ni falla el arranque): se avisa en el log y se reintenta en el siguiente arranque.
 */
export const MIGRATION_GUARDS: Record<string, (db: DB) => string | null> = {
  '004_cuentas_ig_user_id_unico': (db) => {
    const dups = db
      .prepare('SELECT ig_user_id, COUNT(*) AS n FROM accounts GROUP BY ig_user_id HAVING COUNT(*) > 1')
      .all() as { ig_user_id: string; n: number }[];
    return dups.length === 0
      ? null
      : `Hay cuentas duplicadas (mismo igUserId: ${dups.map((d) => `${d.ig_user_id} x${d.n}`).join(', ')}). ` +
          'No se crea el índice único; borra o corrige los duplicados y reinicia.';
  },
};

/** Aplica, en orden y dentro de una transacción cada una, las migraciones pendientes. */
export function runMigrations(db: DB, dir = MIGRATIONS_DIR, logger?: MigrationLogger): string[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);
  const applied = new Set(
    db
      .prepare('SELECT version FROM schema_migrations')
      .all()
      .map((r) => (r as { version: string }).version),
  );
  const files = readdirSync(dir)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  const newlyApplied: string[] = [];
  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    if (applied.has(version)) continue;
    const blocked = MIGRATION_GUARDS[version]?.(db);
    if (blocked) {
      (logger ?? console).warn({ migration: version }, `Migración ${version} omitida: ${blocked}`);
      continue;
    }
    const sql = readFileSync(path.join(dir, file), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        version,
        new Date().toISOString(),
      );
    })();
    newlyApplied.push(version);
  }
  return newlyApplied;
}
