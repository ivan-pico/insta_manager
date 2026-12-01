import { readdir, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import type { AppContext } from '../context.js';
import type { CleanupCandidate } from '../repos/media.js';

export type StorageLevel = 'ok' | 'warning' | 'critical';

export type StorageInfo = {
  uploads: { bytes: number; files: number };
  disk: { totalBytes: number; freeBytes: number; freePercent: number };
  thresholds: { warnUploadsBytes: number; warnDiskFreePercent: number; criticalDiskFreePercent: number };
  level: StorageLevel;
  /** Motivos legibles del nivel (vacío si todo está bien). */
  reasons: string[];
};

const GB = 1024 ** 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Suma el tamaño y el número de archivos de la carpeta de medios (sin la subcarpeta temporal). */
export async function measureUploads(dir: string): Promise<{ bytes: number; files: number }> {
  let bytes = 0;
  let files = 0;
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return { bytes, files };
  }
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    try {
      bytes += (await stat(path.join(dir, entry.name))).size;
      files += 1;
    } catch {
      // desaparecido entre readdir y stat
    }
  }
  return { bytes, files };
}

export async function getStorageInfo(ctx: AppContext): Promise<StorageInfo> {
  const { config } = ctx;
  const uploadsDir = path.resolve(config.UPLOADS_DIR);
  const uploads = await measureUploads(uploadsDir);
  const fs = await statfs(uploadsDir);
  const totalBytes = fs.blocks * fs.bsize;
  const freeBytes = fs.bavail * fs.bsize;
  const freePercent = totalBytes > 0 ? (freeBytes / totalBytes) * 100 : 100;

  const thresholds = {
    warnUploadsBytes: Math.round(config.STORAGE_WARN_UPLOADS_GB * GB),
    warnDiskFreePercent: config.STORAGE_WARN_DISK_FREE_PERCENT,
    criticalDiskFreePercent: config.STORAGE_CRITICAL_DISK_FREE_PERCENT,
  };

  const reasons: string[] = [];
  let level: StorageLevel = 'ok';
  if (freePercent < thresholds.criticalDiskFreePercent) {
    level = 'critical';
    reasons.push(`Queda menos del ${thresholds.criticalDiskFreePercent}% de espacio libre en el disco`);
  } else if (freePercent < thresholds.warnDiskFreePercent) {
    level = 'warning';
    reasons.push(`Queda menos del ${thresholds.warnDiskFreePercent}% de espacio libre en el disco`);
  }
  if (uploads.bytes >= thresholds.warnUploadsBytes && thresholds.warnUploadsBytes > 0) {
    if (level === 'ok') level = 'warning';
    reasons.push(`Los medios superan ${config.STORAGE_WARN_UPLOADS_GB} GB`);
  }

  return {
    uploads,
    disk: { totalBytes, freeBytes, freePercent: Math.round(freePercent * 10) / 10 },
    thresholds,
    level,
    reasons,
  };
}

export type CleanupPreview = {
  olderThanDays: number;
  cutoff: string;
  items: (CleanupCandidate & { url: null })[];
  count: number;
  totalBytes: number;
};

function cutoffFor(ctx: AppContext, olderThanDays: number): string {
  return new Date(ctx.now().getTime() - olderThanDays * DAY_MS).toISOString();
}

export function previewCleanup(ctx: AppContext, olderThanDays: number): CleanupPreview {
  const cutoff = cutoffFor(ctx, olderThanDays);
  const items = ctx.media.cleanupCandidates(cutoff).map((c) => ({ ...c, url: null }));
  return {
    olderThanDays,
    cutoff,
    items,
    count: items.length,
    totalBytes: items.reduce((sum, i) => sum + i.sizeBytes, 0),
  };
}

export type CleanupResult = {
  deleted: number;
  freedBytes: number;
  /** Ids enviados que ya no eran candidatos (cambiaron de estado o no existen): no se tocan. */
  skipped: string[];
};

/** Borra los archivos de los ids que SIGUEN siendo candidatos (se revalida en el servidor). */
export async function runCleanup(ctx: AppContext, olderThanDays: number, mediaIds: string[]): Promise<CleanupResult> {
  const uploadsDir = path.resolve(ctx.config.UPLOADS_DIR);
  const candidates = new Map(ctx.media.cleanupCandidates(cutoffFor(ctx, olderThanDays)).map((c) => [c.id, c]));
  const unique = [...new Set(mediaIds)];
  const skipped: string[] = [];
  let deleted = 0;
  let freedBytes = 0;
  for (const id of unique) {
    const candidate = candidates.get(id);
    if (!candidate) {
      skipped.push(id);
      continue;
    }
    const file = path.join(uploadsDir, candidate.filename);
    let size = candidate.sizeBytes;
    try {
      size = (await stat(file)).size;
    } catch {
      // el archivo ya no estaba: se marca igualmente
    }
    await rm(file, { force: true });
    ctx.media.markDeleted(id, ctx.now().toISOString());
    deleted += 1;
    freedBytes += size;
  }
  ctx.logger.info({ deleted, freedBytes, olderThanDays }, 'Limpieza manual de medios');
  return { deleted, freedBytes, skipped };
}
