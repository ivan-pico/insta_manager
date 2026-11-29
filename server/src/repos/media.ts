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
  url: string;
  createdAt: string;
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
    url: mediaPublicUrl(publicBaseUrl, row.filename),
    createdAt: row.created_at,
  };
}

/** Estados de publicación en los que un medio se considera "en uso". */
export const PENDING_POST_STATUSES = ['draft', 'scheduled', 'publishing', 'failed'] as const;

export class MediaRepo {
  constructor(private readonly db: DB) {}

  create(input: Omit<MediaRow, 'id' | 'created_at'>): MediaRow {
    const row: MediaRow = { id: randomUUID(), created_at: new Date().toISOString(), ...input };
    this.db
      .prepare(
        `INSERT INTO media (id, account_id, kind, mime_type, size_bytes, width, height, duration_sec, filename, created_at)
         VALUES (@id, @account_id, @kind, @mime_type, @size_bytes, @width, @height, @duration_sec, @filename, @created_at)`,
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

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM media WHERE id = ?').run(id).changes > 0;
  }
}
