import { HttpResponse, http } from 'msw';
import type { SystemInfo } from '../api/ajustes';
import { db } from './db';

export const systemInfoFixture: SystemInfo = {
  version: '0.2.0',
  health: { status: 'ok', database: true },
  defaultTimezone: 'Europe/Madrid',
  basePath: '/insta',
  publicBaseUrl: 'https://ejemplo.com/insta',
  scheduler: { enabled: true, intervalMs: 30_000 },
  sync: { intervalMin: 360 },
  storageThresholds: { warnUploadsGb: 5, warnDiskFreePercent: 15, criticalDiskFreePercent: 5 },
  backups: { dir: '/var/lib/insta/backups', keep: 7 },
  ffprobeAvailable: false,
};

/** Manejador de GET /api/system/info para los tests de Ajustes (se añade con server.use). */
export const systemInfoHandler = http.get('/api/system/info', () =>
  db.session
    ? HttpResponse.json(systemInfoFixture)
    : HttpResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Debes iniciar sesión.' } }, { status: 401 }),
);
