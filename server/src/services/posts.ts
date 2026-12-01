import { z } from 'zod';
import type { AppContext } from '../context.js';
import { AppError, conflict, notFound, validationError, type ErrorDetail } from '../errors.js';
import type { MediaRow } from '../repos/media.js';
import { POST_TYPES, parseCollaborators, type PostStatus, type PostType, type PostWithMedia } from '../repos/posts.js';
import {
  LIMITS,
  validateCaption,
  validateCollaborators,
  validatePostMedia,
  validateScheduledAt,
} from '../validation/rules.js';

const asciiUrl = z
  .url({ message: 'URL no válida' })
  .refine((v) => /^https?:\/\//.test(v), { message: 'La URL debe ser http(s)' })
  .refine((v) => /^[\x21-\x7e]+$/.test(v), { message: 'La URL solo puede contener caracteres ASCII' });

const postFields = {
  accountId: z.string().min(1, 'Obligatorio'),
  type: z.enum(POST_TYPES as [PostType, ...PostType[]], { message: 'Tipo no válido' }),
  caption: z.string({ message: 'Debe ser texto' }),
  mediaIds: z.array(z.string().min(1)).max(LIMITS.carouselMax, `Máximo ${LIMITS.carouselMax} medios`),
  shareToFeed: z.boolean(),
  coverUrl: asciiUrl.nullable(),
  locationId: z
    .string()
    .regex(/^\d+$/, 'El ID de ubicación debe ser numérico')
    .nullable(),
  altText: z.string().max(LIMITS.altTextMaxChars, `Máximo ${LIMITS.altTextMaxChars} caracteres`).nullable(),
  collaborators: z.array(z.string()),
  scheduledAt: z.iso.datetime({ offset: true, message: 'Fecha ISO 8601 no válida' }).nullable(),
};

const ACTIONS = ['draft', 'schedule', 'publish_now'] as const;
export type PostAction = (typeof ACTIONS)[number];

export const createPostSchema = z.object({
  accountId: postFields.accountId,
  type: postFields.type,
  caption: postFields.caption.default(''),
  mediaIds: postFields.mediaIds.default([]),
  shareToFeed: postFields.shareToFeed.optional(),
  coverUrl: postFields.coverUrl.optional(),
  locationId: postFields.locationId.optional(),
  altText: postFields.altText.optional(),
  collaborators: postFields.collaborators.optional(),
  scheduledAt: postFields.scheduledAt.optional(),
  action: z.enum(ACTIONS, { message: 'Acción no válida (draft, schedule o publish_now)' }),
});

export const updatePostSchema = z.object({
  accountId: postFields.accountId.optional(),
  type: postFields.type.optional(),
  caption: postFields.caption.optional(),
  mediaIds: postFields.mediaIds.optional(),
  shareToFeed: postFields.shareToFeed.optional(),
  coverUrl: postFields.coverUrl.optional(),
  locationId: postFields.locationId.optional(),
  altText: postFields.altText.optional(),
  collaborators: postFields.collaborators.optional(),
  scheduledAt: postFields.scheduledAt.optional(),
  action: z.enum(ACTIONS, { message: 'Acción no válida (draft, schedule o publish_now)' }).optional(),
});

type Draft = {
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
};

/** Nivel de validación: borrador (laxo), publicar (completo) o programar (completo + fecha). */
type Level = 'draft' | 'publish' | 'schedule';

const EDITABLE: PostStatus[] = ['draft', 'scheduled', 'failed'];

const toIso = (v: string | null) => (v ? new Date(v).toISOString() : null);
const normalizeCollaborators = (list: string[]) => list.map((c) => c.trim().replace(/^@/, '')).filter(Boolean);

export class PostsService {
  constructor(private readonly ctx: AppContext) {}

  getOr404(id: string): PostWithMedia {
    const post = this.ctx.posts.get(id);
    if (!post) throw notFound('Publicación');
    return post;
  }

  /** Valida el conjunto completo de campos; lanza 422 con todos los errores. */
  private validate(d: Draft, level: Level, checkDate: boolean): MediaRow[] {
    const errors: ErrorDetail[] = [];
    const account = this.ctx.accounts.get(d.accountId);
    if (!account) errors.push({ field: 'accountId', message: 'La cuenta no existe' });
    const notReady =
      account && level !== 'draft' && (account.status === 'error' || account.status === 'unverified')
        ? account.status === 'error'
          ? `La cuenta está en error${account.last_error ? ` (${account.last_error})` : ''}: revisa el token y pulsa «Probar conexión»`
          : 'La cuenta aún no está verificada: pulsa «Probar conexión» en Cuentas antes de programar o publicar'
        : null;

    errors.push(...validateCaption(d.caption));

    const media = this.ctx.media.getMany(d.mediaIds);
    const found = new Set(media.map((m) => m.id));
    d.mediaIds.forEach((id, i) => {
      if (!found.has(id)) errors.push({ field: `mediaIds.${i}`, message: 'El medio no existe' });
    });
    if (new Set(d.mediaIds).size !== d.mediaIds.length) {
      errors.push({ field: 'mediaIds', message: 'Hay medios repetidos' });
    }
    media.forEach((m) => {
      if (m.deleted_at) {
        errors.push({
          field: `mediaIds.${d.mediaIds.indexOf(m.id)}`,
          message: 'El medio fue eliminado en una limpieza de almacenamiento: vuelve a subirlo',
        });
      }
      if (m.account_id && m.account_id !== d.accountId) {
        errors.push({ field: `mediaIds.${d.mediaIds.indexOf(m.id)}`, message: 'El medio pertenece a otra cuenta' });
      }
    });

    errors.push(...validateCollaborators(d.type, d.collaborators));
    if (d.altText && d.type !== 'image') {
      errors.push({ field: 'altText', message: 'El texto alternativo solo se admite en publicaciones de imagen' });
    }
    if (d.coverUrl && d.type !== 'reel') {
      errors.push({ field: 'coverUrl', message: 'La portada solo se admite en reels' });
    }
    if (d.locationId && d.type === 'story') {
      errors.push({ field: 'locationId', message: 'Las stories no admiten ubicación' });
    }

    if (level !== 'draft') {
      if (media.length === d.mediaIds.length) errors.push(...validatePostMedia(d.type, media));
      if (account && !account.access_token_enc) {
        errors.push({ field: 'accountId', message: 'La cuenta no tiene token de acceso' });
      }
    }
    if (level === 'schedule' && checkDate) {
      if (!d.scheduledAt) errors.push({ field: 'scheduledAt', message: 'Indica la fecha de publicación' });
      else errors.push(...validateScheduledAt(d.scheduledAt, this.ctx.now()));
    }

    if (errors.length > 0) throw validationError(errors);
    if (notReady) throw new AppError(422, 'ACCOUNT_NOT_READY', notReady, [{ field: 'accountId', message: notReady }]);
    return media;
  }

  create(body: z.infer<typeof createPostSchema>): PostWithMedia {
    const draft: Draft = {
      accountId: body.accountId,
      type: body.type,
      caption: body.caption,
      mediaIds: body.mediaIds,
      shareToFeed: body.type === 'reel' ? (body.shareToFeed ?? true) : false,
      coverUrl: body.coverUrl ?? null,
      locationId: body.locationId ?? null,
      altText: body.altText ?? null,
      collaborators: normalizeCollaborators(body.collaborators ?? []),
      scheduledAt: toIso(body.scheduledAt ?? null),
    };
    const level: Level = body.action === 'draft' ? 'draft' : body.action === 'schedule' ? 'schedule' : 'publish';
    const media = this.validate(draft, level, true);

    const status: PostStatus =
      body.action === 'draft' ? 'draft' : body.action === 'schedule' ? 'scheduled' : 'publishing';
    // Los medios sin dueño pasan a ser de la cuenta de la primera publicación que los usa.
    this.ctx.media.assignOwnerIfFree(
      media.map((m) => m.id),
      draft.accountId,
    );
    return this.ctx.posts.create({
      account_id: draft.accountId,
      type: draft.type,
      caption: draft.caption,
      share_to_feed: draft.shareToFeed,
      cover_url: draft.coverUrl,
      location_id: draft.locationId,
      alt_text: draft.altText,
      collaborators: draft.collaborators,
      // "Publicar ahora" no tiene fecha programada.
      scheduled_at: body.action === 'publish_now' ? null : draft.scheduledAt,
      status,
      media_ids: draft.mediaIds,
    });
  }

  update(id: string, body: z.infer<typeof updatePostSchema>): PostWithMedia {
    // better-sqlite3 es síncrono: todo este bloque es atómico frente al programador.
    return this.ctx.db.transaction(() => {
      const current = this.getOr404(id);
      if (!EDITABLE.includes(current.status)) {
        throw conflict('POST_NOT_EDITABLE', 'Solo se pueden editar publicaciones en borrador, programadas o fallidas');
      }
      const type = body.type ?? current.type;
      const draft: Draft = {
        accountId: body.accountId ?? current.account_id,
        type,
        caption: body.caption ?? current.caption,
        mediaIds: body.mediaIds ?? current.media_ids,
        shareToFeed: type === 'reel' ? (body.shareToFeed ?? current.share_to_feed === 1) : false,
        coverUrl: body.coverUrl !== undefined ? body.coverUrl : current.cover_url,
        locationId: body.locationId !== undefined ? body.locationId : current.location_id,
        altText: body.altText !== undefined ? body.altText : current.alt_text,
        collaborators:
          body.collaborators !== undefined
            ? normalizeCollaborators(body.collaborators)
            : parseCollaborators(current.collaborators),
        scheduledAt: body.scheduledAt !== undefined ? toIso(body.scheduledAt) : current.scheduled_at,
      };

      let status: PostStatus = current.status;
      let level: Level;
      if (body.action === 'draft') {
        status = 'draft';
        level = 'draft';
      } else if (body.action === 'schedule') {
        status = 'scheduled';
        level = 'schedule';
      } else if (body.action === 'publish_now') {
        status = 'publishing';
        level = 'publish';
      } else {
        level = current.status === 'draft' ? 'draft' : current.status === 'scheduled' ? 'schedule' : 'publish';
      }
      // Solo se exige la antelación mínima si la fecha cambia o se programa de nuevo.
      const checkDate =
        body.action === 'schedule' || current.status !== 'scheduled' || draft.scheduledAt !== current.scheduled_at;
      const media = this.validate(draft, level, checkDate);
      this.ctx.media.assignOwnerIfFree(
        media.map((m) => m.id),
        draft.accountId,
      );

      const leavingFailed = current.status === 'failed' && status !== 'failed';
      return this.ctx.posts.update(
        id,
        {
          account_id: draft.accountId,
          type: draft.type,
          caption: draft.caption,
          share_to_feed: draft.shareToFeed ? 1 : 0,
          cover_url: draft.coverUrl,
          location_id: draft.locationId,
          alt_text: draft.altText,
          collaborators: JSON.stringify(draft.collaborators),
          scheduled_at: status === 'publishing' ? null : draft.scheduledAt,
          status,
          next_attempt_at: null,
          ...(leavingFailed || status === 'publishing' ? { attempts: 0, last_error: null } : {}),
          ...(status === 'publishing' ? { locked_at: this.ctx.now().toISOString(), ig_container_id: null } : {}),
        },
        draft.mediaIds,
      )!;
    })();
  }

  /** Pasa a `publishing` para publicar ya (desde borrador, programada o fallida). */
  claimForImmediatePublish(id: string, allowed: PostStatus[]): PostWithMedia {
    return this.ctx.db.transaction(() => {
      const current = this.getOr404(id);
      if (!allowed.includes(current.status)) {
        throw conflict('INVALID_STATUS', `No se puede publicar una publicación en estado "${current.status}"`);
      }
      this.validate(
        {
          accountId: current.account_id,
          type: current.type,
          caption: current.caption,
          mediaIds: current.media_ids,
          shareToFeed: current.share_to_feed === 1,
          coverUrl: current.cover_url,
          locationId: current.location_id,
          altText: current.alt_text,
          collaborators: parseCollaborators(current.collaborators),
          scheduledAt: null,
        },
        'publish',
        false,
      );
      const claimed = this.ctx.posts.transition(id, allowed, {
        status: 'publishing',
        scheduled_at: null,
        locked_at: this.ctx.now().toISOString(),
        next_attempt_at: null,
        ig_container_id: null,
        attempts: 0,
        last_error: null,
      });
      if (!claimed) throw conflict('INVALID_STATUS', 'La publicación cambió de estado');
      return claimed;
    })();
  }

  cancel(id: string): PostWithMedia {
    const current = this.getOr404(id);
    const res = this.ctx.posts.transition(id, ['draft', 'scheduled', 'failed'], {
      status: 'cancelled',
      next_attempt_at: null,
    });
    if (!res) {
      throw conflict('INVALID_STATUS', `No se puede cancelar una publicación en estado "${current.status}"`);
    }
    return res;
  }

  delete(id: string): void {
    const current = this.getOr404(id);
    if (current.status === 'publishing') {
      throw conflict('POST_PUBLISHING', 'No se puede eliminar una publicación mientras se publica');
    }
    // Borrado condicional para no competir con el programador.
    const deleted = this.ctx.db
      .prepare("DELETE FROM posts WHERE id = ? AND status <> 'publishing'")
      .run(id).changes;
    if (deleted === 0) throw new AppError(409, 'POST_PUBLISHING', 'No se puede eliminar una publicación mientras se publica');
  }
}
