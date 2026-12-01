import type { AppContext } from '../context.js';
import { AppError, conflict, notFound } from '../errors.js';
import type { InstagramComment } from '../instagram/client.js';
import { InstagramApiError, InstagramUnsupportedError, describeError } from '../instagram/errors.js';
import type { AccountRow } from '../repos/accounts.js';
import type { InstagramMediaRow } from '../repos/instagram-media.js';
import type { PostWithMedia } from '../repos/posts.js';

/** Texto que hay que enviar en el cuerpo para confirmar un borrado en Instagram. */
export const DELETE_CONFIRM = 'BORRAR';

export type CommentTarget = { account: AccountRow; igMediaId: string; instagramMediaId: string | null; postId: string | null };

export type DeleteMediaResult = {
  deleted: true;
  igMediaId: string;
  /** Método con el que Meta aceptó el borrado (DELETE o, si no se admitía, POST + method=delete). */
  via: 'DELETE' | 'POST';
  /** La publicación ya no existía en Instagram (solo se limpió lo local). */
  alreadyGone: boolean;
  /** Publicaciones de la app que quedan marcadas con `deletedOnInstagramAt`. */
  postIds: string[];
};

type Op = 'delete_media' | 'comments';

const PERMISSION_TEXT: Record<Op, (mode: AccountRow['api_mode']) => string> = {
  delete_media: () =>
    'Falta el permiso instagram_manage_contents en la app de Meta; añádelo y genera un token nuevo',
  comments: (mode) =>
    mode === 'facebook_login'
      ? 'Falta el permiso instagram_manage_comments (y pages_read_engagement) en la app de Meta; añádelo y genera un token nuevo'
      : 'Falta el permiso instagram_business_manage_comments en la app de Meta; añádelo y genera un token nuevo',
};

/** Borrado de publicaciones en Instagram y gestión de comentarios (ver docs/API.md, «Borrar de Instagram»). */
export class InstagramContentService {
  constructor(private readonly ctx: AppContext) {}

  // ------------------------------------------------------------------ utilidades

  private accountOr404(id: string): AccountRow {
    const account = this.ctx.accounts.get(id);
    if (!account) throw notFound('Cuenta');
    return account;
  }

  private token(account: AccountRow): string {
    if (!account.access_token_enc) {
      throw new AppError(422, 'MISSING_ACCESS_TOKEN', 'La cuenta no tiene token de acceso');
    }
    return this.ctx.box.decrypt(account.access_token_enc);
  }

  /** Traduce los errores de la Graph API a errores de la aplicación con un mensaje útil. */
  private translate(err: unknown, account: AccountRow, op: Op): AppError {
    if (err instanceof AppError) return err;
    if (err instanceof InstagramUnsupportedError) return new AppError(422, 'DELETE_UNSUPPORTED_MODE', err.message);
    if (err instanceof InstagramApiError) {
      if (err.isPermissionError) {
        return new AppError(403, 'INSTAGRAM_PERMISSION_MISSING', PERMISSION_TEXT[op](account.api_mode));
      }
      if (err.isMediaTypeNotSupported) {
        return new AppError(
          422,
          'MEDIA_NOT_DELETABLE',
          'Instagram no permite borrar este elemento (un elemento suelto de un carrusel o una publicación de anuncio). ' +
            'Para un carrusel hay que borrarlo entero.',
        );
      }
      if (err.isRateLimit || err.isDailyLimit) {
        return new AppError(429, 'INSTAGRAM_RATE_LIMITED', `Instagram ha limitado las peticiones: ${describeError(err)}`);
      }
      if (err.isAuthError) {
        this.ctx.accounts.update(account.id, { status: 'error', last_error: describeError(err) });
      }
    }
    return new AppError(502, 'INSTAGRAM_ERROR', describeError(err));
  }

  private requireDeleteMode(account: AccountRow): void {
    if (account.api_mode !== 'facebook_login') {
      throw new AppError(
        422,
        'DELETE_UNSUPPORTED_MODE',
        'Con Instagram Login la API de Instagram no permite borrar publicaciones. ' +
          'Solo se puede borrar desde cuentas conectadas con Facebook Login.',
      );
    }
  }

  // ------------------------------------------------------------------ borrar publicaciones

  /** Borra en Instagram y limpia lo local: fila de `instagram_media` y marca de las publicaciones de la app enlazadas. */
  private async deleteRemote(account: AccountRow, igMediaId: string, context: Record<string, unknown>): Promise<DeleteMediaResult> {
    this.requireDeleteMode(account);
    const token = this.token(account);
    let via: 'DELETE' | 'POST' = 'DELETE';
    let alreadyGone = false;
    this.ctx.logger.info({ accountId: account.id, igMediaId, ...context }, 'Borrando publicación en Instagram');
    try {
      via = (await this.ctx.igClient(account.api_mode).deleteMedia(igMediaId, token)).method;
    } catch (err) {
      if (err instanceof InstagramApiError && err.isObjectMissing) alreadyGone = true;
      else {
        this.ctx.logger.warn({ accountId: account.id, igMediaId, err: describeError(err) }, 'No se pudo borrar en Instagram');
        throw this.translate(err, account, 'delete_media');
      }
    }
    const now = this.ctx.now().toISOString();
    const postIds = this.ctx.db.transaction(() => {
      const row = this.ctx.instagramMedia.findByIgId(account.id, igMediaId);
      if (row) this.ctx.instagramMedia.delete(row.id);
      return this.ctx.posts.markDeletedOnInstagram(account.id, igMediaId, now);
    })();
    this.ctx.logger.info(
      { accountId: account.id, igMediaId, via, alreadyGone, postIds, ...context },
      'Publicación borrada de Instagram',
    );
    return { deleted: true, igMediaId, via, alreadyGone, postIds };
  }

  /** `DELETE /api/instagram-media/:id`: publicación sincronizada (con o sin post enlazado de la app). */
  async deleteInstagramMedia(id: string): Promise<DeleteMediaResult> {
    const row = this.ctx.instagramMedia.get(id);
    if (!row) throw notFound('Publicación de Instagram');
    const account = this.accountOr404(row.account_id);
    return this.deleteRemote(account, row.ig_media_id, { instagramMediaId: id });
  }

  /** `POST /api/posts/:id/delete-on-instagram`: publicación creada en la app y ya publicada. */
  async deletePostOnInstagram(postId: string): Promise<{ post: PostWithMedia; result: DeleteMediaResult }> {
    const post = this.ctx.posts.get(postId);
    if (!post) throw notFound('Publicación');
    if (post.status !== 'published' || !post.ig_media_id) {
      throw conflict('POST_NOT_PUBLISHED', 'Solo se pueden borrar de Instagram las publicaciones ya publicadas');
    }
    if (post.deleted_on_instagram_at) {
      throw conflict('ALREADY_DELETED_ON_INSTAGRAM', 'Esta publicación ya se borró de Instagram');
    }
    const account = this.accountOr404(post.account_id);
    const result = await this.deleteRemote(account, post.ig_media_id, { postId });
    return { post: this.ctx.posts.get(postId)!, result };
  }

  // ------------------------------------------------------------------ comentarios

  /** Resuelve la publicación de Instagram a partir de una fila sincronizada. */
  targetFromInstagramMedia(id: string): CommentTarget {
    const row: InstagramMediaRow | undefined = this.ctx.instagramMedia.get(id);
    if (!row) throw notFound('Publicación de Instagram');
    return { account: this.accountOr404(row.account_id), igMediaId: row.ig_media_id, instagramMediaId: row.id, postId: null };
  }

  /** Resuelve la publicación de Instagram a partir de un post de la app ya publicado. */
  targetFromPost(id: string): CommentTarget {
    const post = this.ctx.posts.get(id);
    if (!post) throw notFound('Publicación');
    if (post.status !== 'published' || !post.ig_media_id) {
      throw conflict('POST_NOT_PUBLISHED', 'Solo las publicaciones ya publicadas tienen comentarios');
    }
    if (post.deleted_on_instagram_at) {
      throw conflict('ALREADY_DELETED_ON_INSTAGRAM', 'Esta publicación se borró de Instagram');
    }
    return { account: this.accountOr404(post.account_id), igMediaId: post.ig_media_id, instagramMediaId: null, postId: id };
  }

  private async comments<T>(target: CommentTarget, action: string, ids: Record<string, unknown>, fn: (token: string) => Promise<T>): Promise<T> {
    const token = this.token(target.account);
    this.ctx.logger.info({ accountId: target.account.id, igMediaId: target.igMediaId, action, ...ids }, 'Comentarios de Instagram');
    try {
      return await fn(token);
    } catch (err) {
      if (err instanceof InstagramApiError && err.isObjectMissing) {
        throw new AppError(404, 'COMMENT_NOT_FOUND', 'El comentario o la publicación ya no existen en Instagram');
      }
      this.ctx.logger.warn({ accountId: target.account.id, action, err: describeError(err) }, 'Error en comentarios de Instagram');
      throw this.translate(err, target.account, 'comments');
    }
  }

  list(target: CommentTarget, opts: { after?: string | null; limit?: number }): Promise<{ comments: InstagramComment[]; nextAfter: string | null }> {
    const client = this.ctx.igClient(target.account.api_mode);
    return this.comments(target, 'list', {}, (token) => client.listComments(target.igMediaId, token, opts));
  }

  async reply(target: CommentTarget, commentId: string, message: string): Promise<{ id: string }> {
    const client = this.ctx.igClient(target.account.api_mode);
    const id = await this.comments(target, 'reply', { commentId }, (token) => client.replyToComment(commentId, message, token));
    return { id };
  }

  async setHidden(target: CommentTarget, commentId: string, hidden: boolean): Promise<void> {
    const client = this.ctx.igClient(target.account.api_mode);
    await this.comments(target, hidden ? 'hide' : 'unhide', { commentId }, (token) => client.hideComment(commentId, hidden, token));
  }

  async remove(target: CommentTarget, commentId: string): Promise<{ via: 'DELETE' | 'POST' }> {
    const client = this.ctx.igClient(target.account.api_mode);
    const res = await this.comments(target, 'delete', { commentId }, (token) => client.deleteComment(commentId, token));
    return { via: res.method };
  }
}
