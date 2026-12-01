import { execFile } from 'node:child_process';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { VERSION } from '../app.js';
import type { AppContext } from '../context.js';

/** Comprueba si ffprobe responde. Solo se devuelve el booleano, nunca la ruta configurada. */
function ffprobeAvailable(ffprobePath: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(ffprobePath, ['-version'], { timeout: 5000 }, (err) => resolve(!err));
  });
}

/** Información de configuración en solo lectura. Nunca incluye secretos, tokens ni rutas de claves. */
export async function systemRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { config } = ctx;
  let ffprobeCache: { at: number; value: boolean } | null = null;

  app.get('/api/system/info', async () => {
    let dbOk = true;
    try {
      ctx.db.prepare('SELECT 1').get();
    } catch {
      dbOk = false;
    }
    if (!ffprobeCache || Date.now() - ffprobeCache.at > 60_000) {
      ffprobeCache = { at: Date.now(), value: await ffprobeAvailable(config.FFPROBE_PATH) };
    }
    const databasePath = path.resolve(config.DATABASE_PATH);
    return {
      version: VERSION,
      health: { status: dbOk ? 'ok' : 'error', database: dbOk },
      defaultTimezone: config.DEFAULT_TIMEZONE,
      basePath: config.BASE_PATH,
      publicBaseUrl: config.PUBLIC_BASE_URL,
      scheduler: { enabled: config.SCHEDULER_ENABLED, intervalMs: config.SCHEDULER_INTERVAL_MS },
      sync: { intervalMin: config.IG_SYNC_INTERVAL_MIN },
      storageThresholds: {
        warnUploadsGb: config.STORAGE_WARN_UPLOADS_GB,
        warnDiskFreePercent: config.STORAGE_WARN_DISK_FREE_PERCENT,
        criticalDiskFreePercent: config.STORAGE_CRITICAL_DISK_FREE_PERCENT,
      },
      backups: {
        dir: path.resolve(config.BACKUP_DIR || path.join(path.dirname(databasePath), 'backups')),
        keep: config.BACKUP_KEEP,
      },
      ffprobeAvailable: ffprobeCache.value,
    };
  });
}
