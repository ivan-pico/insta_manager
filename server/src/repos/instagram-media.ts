import { randomUUID } from 'node:crypto';
import type { DB } from '../db/index.js';
import type { InstagramMediaItem } from '../instagram/client.js';

export type InstagramMediaRow = {
  id: string;
  account_id: string;
  ig_media_id: string;
  media_type: string | null;
  media_product_type: string | null;
  caption: string | null;
  permalink: string | null;
  media_url: string | null;
  thumbnail_url: string | null;
  timestamp: string | null;
  like_count: number | null;
  comments_count: number | null;
  children: string;
  synced_at: string;
};

export type InstagramMediaDto = {
  id: string;
  source: 'instagram';
  accountId: string;
  igMediaId: string;
  /** Tipo normalizado al de las publicaciones de la app cuando se puede deducir. */
  type: 'image' | 'carousel' | 'reel' | 'story';
  mediaType: string | null;
  mediaProductType: string | null;
  caption: string;
  permalink: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  children: { id: string; mediaType: string | null; mediaUrl: string | null; thumbnailUrl: string | null }[];
  likeCount: number | null;
  commentsCount: number | null;
  status: 'published';
  publishedAt: string | null;
  syncedAt: string;
};

export function inferType(mediaType: string | null, productType: string | null): InstagramMediaDto['type'] {
  if (productType === 'STORY') return 'story';
  if (productType === 'REELS') return 'reel';
  if (mediaType === 'CAROUSEL_ALBUM') return 'carousel';
  if (mediaType === 'VIDEO' && productType !== 'FEED') return 'reel';
  return 'image';
}

function parseChildren(raw: string): InstagramMediaDto['children'] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v as InstagramMediaDto['children']) : [];
  } catch {
    return [];
  }
}

export function toInstagramMediaDto(row: InstagramMediaRow): InstagramMediaDto {
  return {
    id: row.id,
    source: 'instagram',
    accountId: row.account_id,
    igMediaId: row.ig_media_id,
    type: inferType(row.media_type, row.media_product_type),
    mediaType: row.media_type,
    mediaProductType: row.media_product_type,
    caption: row.caption ?? '',
    permalink: row.permalink,
    mediaUrl: row.media_url,
    thumbnailUrl: row.thumbnail_url ?? (row.media_type === 'VIDEO' ? null : row.media_url),
    children: parseChildren(row.children),
    likeCount: row.like_count,
    commentsCount: row.comments_count,
    status: 'published',
    publishedAt: row.timestamp,
    syncedAt: row.synced_at,
  };
}

export type InstagramMediaFilters = { accountId?: string; from?: string; to?: string };

export class InstagramMediaRepo {
  constructor(private readonly db: DB) {}

  /**
   * Inserta o actualiza (por cuenta + ig_media_id) las publicaciones recibidas.
   * Refresca también las URLs caducables. Si el id coincide con una publicación creada en la
   * app, completa su permalink (si faltaba) y se cuenta como enlazada (`list` no la devuelve,
   * así no sale duplicada en los listados).
   */
  upsertMany(
    accountId: string,
    items: InstagramMediaItem[],
    syncedAt: string,
  ): { created: number; updated: number; linked: number } {
    const existing = this.db.prepare('SELECT 1 FROM instagram_media WHERE account_id = ? AND ig_media_id = ?');
    const upsert = this.db.prepare(
      `INSERT INTO instagram_media (id, account_id, ig_media_id, media_type, media_product_type, caption, permalink,
         media_url, thumbnail_url, timestamp, like_count, comments_count, children, synced_at)
       VALUES (@id, @account_id, @ig_media_id, @media_type, @media_product_type, @caption, @permalink,
         @media_url, @thumbnail_url, @timestamp, @like_count, @comments_count, @children, @synced_at)
       ON CONFLICT (account_id, ig_media_id) DO UPDATE SET
         media_type = excluded.media_type,
         media_product_type = COALESCE(excluded.media_product_type, media_product_type),
         caption = excluded.caption,
         permalink = COALESCE(excluded.permalink, permalink),
         media_url = excluded.media_url,
         thumbnail_url = excluded.thumbnail_url,
         timestamp = COALESCE(excluded.timestamp, timestamp),
         like_count = excluded.like_count,
         comments_count = excluded.comments_count,
         children = excluded.children,
         synced_at = excluded.synced_at`,
    );
    const fillPermalink = this.db.prepare(
      'UPDATE posts SET permalink = @permalink WHERE account_id = @account_id AND ig_media_id = @ig_media_id AND permalink IS NULL',
    );
    const isApp = this.db.prepare('SELECT 1 FROM posts WHERE account_id = ? AND ig_media_id = ?');
    let created = 0;
    let updated = 0;
    let linked = 0;
    this.db.transaction(() => {
      for (const item of items) {
        if (existing.get(accountId, item.id)) updated += 1;
        else created += 1;
        upsert.run({
          id: randomUUID(),
          account_id: accountId,
          ig_media_id: item.id,
          media_type: item.mediaType,
          media_product_type: item.mediaProductType,
          caption: item.caption,
          permalink: item.permalink,
          media_url: item.mediaUrl,
          thumbnail_url: item.thumbnailUrl,
          timestamp: item.timestamp ? new Date(item.timestamp).toISOString() : null,
          like_count: item.likeCount,
          comments_count: item.commentsCount,
          children: JSON.stringify(item.children),
          synced_at: syncedAt,
        });
        if (item.permalink) {
          fillPermalink.run({ permalink: item.permalink, account_id: accountId, ig_media_id: item.id });
        }
        if (isApp.get(accountId, item.id)) linked += 1;
      }
    })();
    return { created, updated, linked };
  }

  get(id: string): InstagramMediaRow | undefined {
    return this.db.prepare('SELECT * FROM instagram_media WHERE id = ?').get(id) as InstagramMediaRow | undefined;
  }

  /** Fila de una publicación de Instagram por cuenta + id de Instagram (con o sin post enlazado de la app). */
  findByIgId(accountId: string, igMediaId: string): InstagramMediaRow | undefined {
    return this.db
      .prepare('SELECT * FROM instagram_media WHERE account_id = ? AND ig_media_id = ?')
      .get(accountId, igMediaId) as InstagramMediaRow | undefined;
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM instagram_media WHERE id = ?').run(id).changes > 0;
  }

  knownIds(accountId: string, igMediaIds: string[]): Set<string> {
    if (igMediaIds.length === 0) return new Set();
    const marks = igMediaIds.map(() => '?').join(',');
    const rows = this.db
      .prepare(`SELECT ig_media_id FROM instagram_media WHERE account_id = ? AND ig_media_id IN (${marks})`)
      .all(accountId, ...igMediaIds) as { ig_media_id: string }[];
    return new Set(rows.map((r) => r.ig_media_id));
  }

  count(accountId: string): number {
    return (
      this.db.prepare('SELECT COUNT(*) AS n FROM instagram_media WHERE account_id = ?').get(accountId) as { n: number }
    ).n;
  }

  /** Publicaciones de Instagram sin equivalente creado en la app (las enlazadas se omiten). */
  list(filters: InstagramMediaFilters = {}): InstagramMediaRow[] {
    const where = [
      `NOT EXISTS (SELECT 1 FROM posts p WHERE p.account_id = m.account_id AND p.ig_media_id = m.ig_media_id)`,
    ];
    const params: Record<string, string> = {};
    if (filters.accountId) {
      where.push('m.account_id = @accountId');
      params.accountId = filters.accountId;
    }
    if (filters.from) {
      where.push('m.timestamp IS NOT NULL AND m.timestamp >= @from');
      params.from = filters.from;
    }
    if (filters.to) {
      where.push('m.timestamp IS NOT NULL AND m.timestamp <= @to');
      params.to = filters.to;
    }
    return this.db
      .prepare(`SELECT m.* FROM instagram_media m WHERE ${where.join(' AND ')} ORDER BY m.timestamp DESC, m.id`)
      .all(params) as InstagramMediaRow[];
  }
}
