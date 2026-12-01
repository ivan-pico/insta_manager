// Copia de seguridad de la base de datos SQLite (API .backup() de better-sqlite3, consistente con el
// servidor en marcha) comprimida con gzip y con rotación. Uso: `npm run backup -w server`
// o `node server/dist/scripts/backup.js`. Lee DATABASE_PATH, BACKUP_DIR y BACKUP_KEEP del entorno/.env.
import Database from 'better-sqlite3';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { loadDotEnv } from '../env.js';

export const BACKUP_PREFIX = 'insta-manager-';
export const BACKUP_SUFFIX = '.sqlite.gz';
const BACKUP_RE = /^insta-manager-\d{8}-\d{6}\.sqlite\.gz$/;

/** Nombre con fecha (UTC) ordenable alfabéticamente: insta-manager-20261201-033000.sqlite.gz */
export function backupFileName(date: Date): string {
  const iso = date.toISOString(); // 2026-12-01T03:30:00.000Z
  const stamp = `${iso.slice(0, 10).replaceAll('-', '')}-${iso.slice(11, 19).replaceAll(':', '')}`;
  return `${BACKUP_PREFIX}${stamp}${BACKUP_SUFFIX}`;
}

/** Conserva solo las `keep` copias más recientes (por nombre). Devuelve las eliminadas. */
export async function rotateBackups(dir: string, keep: number): Promise<string[]> {
  const files = (await readdir(dir)).filter((f) => BACKUP_RE.test(f)).sort();
  const toDelete = files.slice(0, Math.max(0, files.length - Math.max(1, keep)));
  for (const f of toDelete) await rm(path.join(dir, f), { force: true });
  return toDelete;
}

export type BackupOptions = { databasePath: string; backupDir: string; keep: number; now?: Date };
export type BackupResult = { file: string; bytes: number; removed: string[] };

export async function runBackup(opts: BackupOptions): Promise<BackupResult> {
  await mkdir(opts.backupDir, { recursive: true });
  const final = path.join(opts.backupDir, backupFileName(opts.now ?? new Date()));
  const rawTmp = `${final}.tmp.sqlite`;
  const gzTmp = `${final}.tmp`;
  const db = new Database(opts.databasePath, { readonly: true, fileMustExist: true });
  try {
    await db.backup(rawTmp);
  } finally {
    db.close();
  }
  try {
    await pipeline(createReadStream(rawTmp), createGzip({ level: 9 }), createWriteStream(gzTmp));
    // Se renombra al final: nunca queda una copia a medias con un nombre válido.
    await rename(gzTmp, final);
  } finally {
    await rm(rawTmp, { force: true });
    await rm(gzTmp, { force: true });
  }
  const removed = await rotateBackups(opts.backupDir, opts.keep);
  return { file: final, bytes: (await stat(final)).size, removed };
}

function envConfig(env: NodeJS.ProcessEnv): BackupOptions {
  const databasePath = path.resolve(env.DATABASE_PATH || './data/insta-manager.sqlite');
  const backupDir = path.resolve(env.BACKUP_DIR || path.join(path.dirname(databasePath), 'backups'));
  const keep = Number(env.BACKUP_KEEP || 7);
  if (!Number.isInteger(keep) || keep < 1) throw new Error('BACKUP_KEEP debe ser un entero >= 1');
  return { databasePath, backupDir, keep };
}

async function main(): Promise<void> {
  loadDotEnv();
  const result = await runBackup(envConfig(process.env));
  console.log(
    `[backup] ${result.file} (${(result.bytes / 1024).toFixed(1)} KB)` +
      (result.removed.length ? ` · eliminadas ${result.removed.length} antiguas` : ''),
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((err: unknown) => {
    console.error('[backup] Error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
