import { randomUUID } from 'node:crypto';
import type { DB } from '../db/index.js';

export type MediaKind = 'image' | 'video';

export type MediaRow = {
  id: string;
  account_id: string | null;
  kind: MediaKind;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  filename: string;
  created_at: string;
  /** Fecha en que se borró el archivo en una limpieza manual (la fila se conserva). */
  deleted_at: string | null;
};

export type MediaDto = {
  id: string;
  accountId: string | null;
  kind: MediaKind;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  /** URL pública; null si el medio fue eliminado. */
  url: string | null;
  createdAt: string;
  deletedAt: string | null;
};

export function mediaPublicUrl(publicBaseUrl: string, filename: string): string {
  return `${publicBaseUrl}/media/${filename}`;
}

export function toMediaDto(row: MediaRow, publicBaseUrl: string): MediaDto {
  return {
    id: row.id,
    accountId: row.account_id,
    kind: row.kind,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    width: row.width,
    height: row.height,
    durationSec: row.duration_sec,
    url: row.deleted_at ? null : mediaPublicUrl(publicBaseUrl, row.filename),
    createdAt: row.created_at,
    deletedAt: row.deleted_at,
  };
}

/** Estados de publicación en los que un medio se considera "en uso". */
export const PENDING_POST_STATUSES = ['draft', 'scheduled', 'publishing', 'failed'] as const;

export class MediaRepo {
  constructor(private readonly db: DB) {}

  create(input: Omit<MediaRow, 'id' | 'created_at' | 'deleted_at'>): MediaRow {
    const row: MediaRow = { id: randomUUID(), created_at: new Date().toISOString(), deleted_at: null, ...input };
    this.db
      .prepare(
        `INSERT INTO media (id, account_id, kind, mime_type, size_bytes, width, height, duration_sec, filename, created_at, deleted_at)
         VALUES (@id, @account_id, @kind, @mime_type, @size_bytes, @width, @height, @duration_sec, @filename, @created_at, @deleted_at)`,
      )
      .run(row);
    return row;
  }

  get(id: string): MediaRow | undefined {
    return this.db.prepare('SELECT * FROM media WHERE id = ?').get(id) as MediaRow | undefined;
  }

  getMany(ids: string[]): MediaRow[] {
    if (ids.length === 0) return [];
    const rows = this.db
      .prepare(`SELECT * FROM media WHERE id IN (${ids.map(() => '?').join(', ')})`)
      .all(...ids) as MediaRow[];
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => byId.get(id)).filter((r): r is MediaRow => !!r);
  }

  isUsedByPendingPost(id: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 FROM post_media pm JOIN posts p ON p.id = pm.post_id
         WHERE pm.media_id = ? AND p.status IN (${PENDING_POST_STATUSES.map(() => '?').join(', ')})
         LIMIT 1`,
      )
      .get(id, ...PENDING_POST_STATUSES);
    return !!row;
  }

  /** Asigna dueño a los medios que aún no lo tienen (se quedan con la cuenta de la primera publicación que los use). */
  assignOwnerIfFree(ids: string[], accountId: string): void {
    if (ids.length === 0) return;
    this.db
      .prepare(`UPDATE media SET account_id = ? WHERE account_id IS NULL AND id IN (${ids.map(() => '?').join(', ')})`)
      .run(accountId, ...ids);
  }

  /**
   * Medios que desaparecen con una cuenta: los suyos (`account_id`) y los sin dueño que solo usan
   * publicaciones de esa cuenta. Los sin dueño compartidos con publicaciones de otras cuentas se conservan.
   */
  forAccountDeletion(accountId: string): MediaRow[] {
    return this.db
      .prepare(
        `SELECT m.* FROM media m
          WHERE m.account_id = @id
             OR (m.account_id IS NULL
                 AND EXISTS (SELECT 1 FROM post_media pm JOIN posts p ON p.id = pm.post_id
                              WHERE pm.media_id = m.id AND p.account_id = @id)
                 AND NOT EXISTS (SELECT 1 FROM post_media pm JOIN posts p ON p.id = pm.post_id
                                  WHERE pm.media_id = m.id AND p.account_id <> @id))`,
      )
      .all({ id: accountId }) as MediaRow[];
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM media WHERE id = ?').run(id).changes > 0;
  }

  markDeleted(id: string, at: string): void {
    this.db.prepare('UPDATE media SET deleted_at = ? WHERE id = ?').run(at, id);
  }

  /**
   * Medios que se pueden borrar en una limpieza: no eliminados aún y
   * - con publicaciones, todas en `published`/`cancelled` y la más reciente (publishedAt/updatedAt)
   *   anterior a `cutoffIso`; o
   * - huérfanos (sin publicación) creados antes de `cutoffIso`.
   * Nunca incluye medios usados por borrador, programada, publicando o fallida.
   */
  cleanupCandidates(cutoffIso: string): CleanupCandidate[] {
    const rows = this.db
      .prepare(
        `SELECT m.*,
                COUNT(p.id) AS post_count,
                MAX(COALESCE(p.published_at, p.updated_at)) AS last_post_at
           FROM media m
           LEFT JOIN post_media pm ON pm.media_id = m.id
           LEFT JOIN posts p ON p.id = pm.post_id
          WHERE m.deleted_at IS NULL
          GROUP BY m.id
         HAVING (COUNT(p.id) = 0 AND m.created_at < @cutoff)
             OR (COUNT(p.id) > 0
                 AND SUM(CASE WHEN p.status IN ('published', 'cancelled') THEN 0 ELSE 1 END) = 0
                 AND MAX(COALESCE(p.published_at, p.updated_at)) < @cutoff)
          ORDER BY m.created_at ASC`,
      )
      .all({ cutoff: cutoffIso }) as (MediaRow & { post_count: number; last_post_at: string | null })[];
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      filename: r.filename,
      sizeBytes: r.size_bytes,
      createdAt: r.created_at,
      reason: r.post_count === 0 ? 'orphan' : 'old_post',
      referenceAt: r.post_count === 0 ? r.created_at : (r.last_post_at as string),
    }));
  }
}

export type CleanupCandidate = {
  id: string;
  kind: MediaKind;
  filename: string;
  sizeBytes: number;
  createdAt: string;
  /** `orphan`: sin publicación; `old_post`: solo publicaciones publicadas/canceladas antiguas. */
  reason: 'orphan' | 'old_post';
  /** Fecha usada para decidir la antigüedad. */
  referenceAt: string;
};
