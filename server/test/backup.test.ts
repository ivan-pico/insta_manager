import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backupFileName, rotateBackups, runBackup } from '../src/scripts/backup.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'im-backup-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const name = (day: number) => backupFileName(new Date(Date.UTC(2026, 11, day, 3, 30, 0)));

describe('backupFileName', () => {
  it('lleva la fecha y se ordena cronológicamente', () => {
    expect(name(1)).toBe('insta-manager-20261201-033000.sqlite.gz');
    expect([name(10), name(2), name(21)].sort()).toEqual([name(2), name(10), name(21)]);
  });
});

describe('rotateBackups', () => {
  it('conserva solo las últimas N y no toca otros archivos', async () => {
    for (let d = 1; d <= 10; d++) writeFileSync(path.join(dir, name(d)), 'x');
    writeFileSync(path.join(dir, 'notas.txt'), 'x');
    const removed = await rotateBackups(dir, 7);
    expect(removed).toEqual([name(1), name(2), name(3)]);
    expect(readdirSync(dir).sort()).toEqual([...[4, 5, 6, 7, 8, 9, 10].map(name), 'notas.txt']);
  });

  it('no borra nada si hay menos de N', async () => {
    writeFileSync(path.join(dir, name(1)), 'x');
    expect(await rotateBackups(dir, 7)).toEqual([]);
  });
});

describe('runBackup', () => {
  it('copia la base de datos, la comprime y rota', async () => {
    const dbPath = path.join(dir, 'datos.sqlite');
    const db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('hola')");
    const backupDir = path.join(dir, 'backups');

    for (let d = 1; d <= 4; d++) {
      await runBackup({ databasePath: dbPath, backupDir, keep: 3, now: new Date(Date.UTC(2026, 11, d, 3, 30)) });
    }
    db.close();

    // Solo las 3 últimas y sin restos temporales
    expect(readdirSync(backupDir).sort()).toEqual([name(2), name(3), name(4)]);

    const restored = path.join(dir, 'restaurada.sqlite');
    writeFileSync(restored, gunzipSync(readFileSync(path.join(backupDir, name(4)))));
    const check = new Database(restored, { readonly: true });
    expect(check.prepare('SELECT v FROM t').get()).toEqual({ v: 'hola' });
    check.close();
    expect(existsSync(`${path.join(backupDir, name(4))}.tmp`)).toBe(false);
  });

  it('falla si la base de datos no existe', async () => {
    await expect(
      runBackup({ databasePath: path.join(dir, 'no.sqlite'), backupDir: path.join(dir, 'b'), keep: 7 }),
    ).rejects.toThrow();
  });
});
