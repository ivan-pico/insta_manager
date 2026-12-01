import { randomUUID } from 'node:crypto';
import type { DB } from '../db/index.js';

export type PostType = 'image' | 'carousel' | 'reel' | 'story';
export type PostStatus = 'draft' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'cancelled';

export const POST_TYPES: readonly PostType[] = ['image', 'carousel', 'reel', 'story'];
export const POST_STATUSES: readonly PostStatus[] = [
  'draft',
  'scheduled',
  'publishing',
  'published',
  'failed',
  'cancelled',
];

export type PostRow = {
  id: string;
  account_id: string;
  type: PostType;
  caption: string;
  share_to_feed: number;
  cover_url: string | null;
  location_id: string | null;
  alt_text: string | null;
  collaborators: string;
  scheduled_at: string | null;
  status: PostStatus;
  attempts: number;
  next_attempt_at: string | null;
  locked_at: string | null;
  ig_container_id: string | null;
  last_error: string | null;
  ig_media_id: string | null;
  permalink: string | null;
  published_at: string | null;
  deleted_on_instagram_at: string | null;
  created_at: string;
  updated_at: string;
};

export type PostDto = {
  id: string;
  /** Origen: creada desde la app (siempre "app" en este endpoint). */
  source: 'app';
  accountId: string;
  type: PostType;
  caption: string;
  mediaIds: string[];
  shareToFeed: boolean;
  coverUrl: string | null;
  locationId: string | null;
  altText: string | null;
  collaborators: string[];
  scheduledAt: string | null;
  status: PostStatus;
  attempts: number;
  lastError: string | null;
  igMediaId: string | null;
  permalink: string | null;
  publishedAt: string | null;
  /** Si no es null, la publicación se borró de Instagram desde la app (el estado sigue siendo `published`). */
  deletedOnInstagramAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PostWithMedia = PostRow & { media_ids: string[] };

export function toPostDto(row: PostWithMedia): PostDto {
  return {
    id: row.id,
    source: 'app',
    accountId: row.account_id,
    type: row.type,
    caption: row.caption,
    mediaIds: row.media_ids,
    shareToFeed: row.share_to_feed === 1,
    coverUrl: row.cover_url,
    locationId: row.location_id,
    altText: row.alt_text,
    collaborators: parseCollaborators(row.collaborators),
    scheduledAt: row.scheduled_at,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    igMediaId: row.ig_media_id,
    permalink: row.permalink,
    publishedAt: row.published_at,
    deletedOnInstagramAt: row.deleted_on_instagram_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function parseCollaborators(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export type PostInput = {
  account_id: string;
  type: PostType;
  caption: string;
  share_to_feed: boolean;
  cover_url: string | null;
  location_id: string | null;
  alt_text: string | null;
  collaborators: string[];
  scheduled_at: string | null;
  status: PostStatus;
  media_ids: string[];
};

export type PostFilters = {
  accountId?: string;
  statuses?: PostStatus[];
  from?: string;
  to?: string;
};

type Patchable = Partial<
  Pick<
    PostRow,
    | 'account_id'
    | 'caption'
    | 'cover_url'
    | 'location_id'
    | 'alt_text'
    | 'collaborators'
    | 'scheduled_at'
    | 'status'
    | 'attempts'
    | 'next_attempt_at'
    | 'locked_at'
    | 'ig_container_id'
    | 'last_error'
    | 'ig_media_id'
    | 'permalink'
    | 'published_at'
    | 'deleted_on_instagram_at'
    | 'type'
  > & { share_to_feed: number }
>;

const PATCHABLE: (keyof Patchable)[] = [
  'account_id',
  'caption',
  'cover_url',
  'location_id',
  'alt_text',
  'collaborators',
  'scheduled_at',
  'status',
  'attempts',
  'next_attempt_at',
  'locked_at',
  'ig_container_id',
  'last_error',
  'ig_media_id',
  'permalink',
  'published_at',
  'deleted_on_instagram_at',
  'type',
  'share_to_feed',
];

export class PostsRepo {
  constructor(private readonly db: DB) {}

  private mediaIdsFor(postId: string): string[] {
    return (
      this.db
        .prepare('SELECT media_id FROM post_media WHERE post_id = ? ORDER BY position ASC')
        .all(postId) as { media_id: string }[]
    ).map((r) => r.media_id);
  }

  private withMedia(row: PostRow | undefined): PostWithMedia | undefined {
    return row ? { ...row, media_ids: this.mediaIdsFor(row.id) } : undefined;
  }

  get(id: string): PostWithMedia | undefined {
    return this.withMedia(this.db.prepare('SELECT * FROM posts WHERE id = ?').get(id) as PostRow | undefined);
  }

  list(filters: PostFilters = {}): PostWithMedia[] {
    const where: string[] = [];
    const params: Record<string, unknown> = {};
    if (filters.accountId) {
      where.push('account_id = @accountId');
      params.accountId = filters.accountId;
    }
    if (filters.statuses && filters.statuses.length > 0) {
      const keys = filters.statuses.map((s, i) => {
        params[`st${i}`] = s;
        return `@st${i}`;
      });
      where.push(`status IN (${keys.join(', ')})`);
    }
    if (filters.from || filters.to) {
      const cond = (col: string) => {
        const parts: string[] = [`${col} IS NOT NULL`];
        if (filters.from) parts.push(`${col} >= @from`);
        if (filters.to) parts.push(`${col} <= @to`);
        return `(${parts.join(' AND ')})`;
      };
      if (filters.from) params.from = filters.from;
      if (filters.to) params.to = filters.to;
      where.push(`(${cond('scheduled_at')} OR ${cond('published_at')})`);
    }
    const sql = `SELECT * FROM posts ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY COALESCE(scheduled_at, published_at, created_at) DESC, created_at DESC`;
    const rows = this.db.prepare(sql).all(params) as PostRow[];
    return rows.map((r) => this.withMedia(r)!);
  }

  create(input: PostInput): PostWithMedia {
    const now = new Date().toISOString();
    const id = randomUUID();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO posts (id, account_id, type, caption, share_to_feed, cover_url, location_id, alt_text, collaborators, scheduled_at, status, created_at, updated_at)
           VALUES (@id, @account_id, @type, @caption, @share_to_feed, @cover_url, @location_id, @alt_text, @collaborators, @scheduled_at, @status, @now, @now)`,
        )
        .run({
          id,
          account_id: input.account_id,
          type: input.type,
          caption: input.caption,
          share_to_feed: input.share_to_feed ? 1 : 0,
          cover_url: input.cover_url,
          location_id: input.location_id,
          alt_text: input.alt_text,
          collaborators: JSON.stringify(input.collaborators),
          scheduled_at: input.scheduled_at,
          status: input.status,
          now,
        });
      this.replaceMedia(id, input.media_ids);
    })();
    return this.get(id)!;
  }

  replaceMedia(postId: string, mediaIds: string[]): void {
    this.db.prepare('DELETE FROM post_media WHERE post_id = ?').run(postId);
    const insert = this.db.prepare('INSERT INTO post_media (post_id, media_id, position) VALUES (?, ?, ?)');
    mediaIds.forEach((mediaId, i) => insert.run(postId, mediaId, i));
  }

  update(id: string, patch: Patchable, mediaIds?: string[]): PostWithMedia | undefined {
    this.db.transaction(() => {
      const entries = Object.entries(patch).filter(
        ([k, v]) => v !== undefined && PATCHABLE.includes(k as keyof Patchable),
      );
      const sets = entries.map(([k]) => `${k} = @${k}`);
      this.db
        .prepare(`UPDATE posts SET ${[...sets, 'updated_at = @updated_at'].join(', ')} WHERE id = @id`)
        .run({ ...Object.fromEntries(entries), updated_at: new Date().toISOString(), id });
      if (mediaIds) this.replaceMedia(id, mediaIds);
    })();
    return this.get(id);
  }

  /**
   * Actualización condicional: solo se aplica si el estado actual está en `fromStatuses`.
   * Es atómica (una sola sentencia UPDATE), así que sirve como bloqueo optimista.
   */
  transition(id: string, fromStatuses: PostStatus[], patch: Patchable): PostWithMedia | undefined {
    const entries = Object.entries(patch).filter(
      ([k, v]) => v !== undefined && PATCHABLE.includes(k as keyof Patchable),
    );
    const params: Record<string, unknown> = {
      ...Object.fromEntries(entries),
      updated_at: new Date().toISOString(),
      id,
    };
    const fromKeys = fromStatuses.map((s, i) => {
      params[`from${i}`] = s;
      return `@from${i}`;
    });
    const sets = [...entries.map(([k]) => `${k} = @${k}`), 'updated_at = @updated_at'];
    const res = this.db
      .prepare(`UPDATE posts SET ${sets.join(', ')} WHERE id = @id AND status IN (${fromKeys.join(', ')})`)
      .run(params);
    return res.changes > 0 ? this.get(id) : undefined;
  }

  /**
   * Toma de forma atómica la siguiente publicación vencida y la pasa a `publishing`.
   * La subconsulta y el UPDATE van en una sola sentencia: dos llamadas concurrentes
   * nunca pueden reclamar la misma fila.
   */
  claimNextDue(now: string, excludeAccountIds: string[] = []): PostWithMedia | undefined {
    // Nunca se reclaman publicaciones de cuentas excluidas (ocupadas) ni de cuentas en pausa.
    const params: Record<string, string> = { now };
    const excluded = excludeAccountIds.map((id, i) => {
      params[`ex${i}`] = id;
      return `@ex${i}`;
    });
    const exclusion = excluded.length ? `AND account_id NOT IN (${excluded.join(', ')})` : '';
    const row = this.db
      .prepare(
        `UPDATE posts
         SET status = 'publishing', locked_at = @now, updated_at = @now
         WHERE id = (
           SELECT id FROM posts
           WHERE status = 'scheduled'
             AND (scheduled_at IS NULL OR scheduled_at <= @now)
             AND (next_attempt_at IS NULL OR next_attempt_at <= @now)
             AND account_id NOT IN (SELECT id FROM accounts WHERE paused_until IS NOT NULL AND paused_until > @now)
             ${exclusion}
           ORDER BY COALESCE(next_attempt_at, scheduled_at, created_at) ASC
           LIMIT 1
         ) AND status = 'scheduled'
         RETURNING *`,
      )
      .get(params) as PostRow | undefined;
    return this.withMedia(row);
  }

  listByStatus(status: PostStatus): PostWithMedia[] {
    return (this.db.prepare('SELECT * FROM posts WHERE status = ?').all(status) as PostRow[]).map(
      (r) => this.withMedia(r)!,
    );
  }

  /** Publicaciones de la app enlazadas con un medio de Instagram (misma cuenta e ig_media_id). */
  listByIgMedia(accountId: string, igMediaId: string): PostWithMedia[] {
    return (
      this.db
        .prepare('SELECT * FROM posts WHERE account_id = ? AND ig_media_id = ?')
        .all(accountId, igMediaId) as PostRow[]
    ).map((r) => this.withMedia(r)!);
  }

  /** Marca como borradas de Instagram las publicaciones enlazadas (siguen `published`: se conserva el historial). */
  markDeletedOnInstagram(accountId: string, igMediaId: string, at: string): string[] {
    const ids = (
      this.db
        .prepare('SELECT id FROM posts WHERE account_id = ? AND ig_media_id = ? AND deleted_on_instagram_at IS NULL')
        .all(accountId, igMediaId) as { id: string }[]
    ).map((r) => r.id);
    this.db
      .prepare(
        'UPDATE posts SET deleted_on_instagram_at = ?, updated_at = ? WHERE account_id = ? AND ig_media_id = ? AND deleted_on_instagram_at IS NULL',
      )
      .run(at, at, accountId, igMediaId);
    return ids;
  }

  /** Resumen de las publicaciones de una cuenta (para avisar antes de borrarla). */
  usageByAccount(accountId: string): { total: number; pending: number; published: number } {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(CASE WHEN status IN ('draft', 'scheduled', 'publishing', 'failed') THEN 1 ELSE 0 END), 0) AS pending,
                COALESCE(SUM(CASE WHEN status = 'published' THEN 1 ELSE 0 END), 0) AS published
           FROM posts WHERE account_id = ?`,
      )
      .get(accountId) as { total: number; pending: number; published: number };
    return row;
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM posts WHERE id = ?').run(id).changes > 0;
  }

  countByAccountAndStatus(accountId: string, status: PostStatus): number {
    return (
      this.db
        .prepare('SELECT COUNT(*) AS n FROM posts WHERE account_id = ? AND status = ?')
        .get(accountId, status) as { n: number }
    ).n;
  }
}
