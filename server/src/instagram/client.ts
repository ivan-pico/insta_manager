import {
  InstagramApiError,
  InstagramContainerError,
  InstagramNetworkError,
  InstagramTimeoutError,
  InstagramUnsupportedError,
  type GraphErrorBody,
} from './errors.js';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type ApiMode = 'instagram_login' | 'facebook_login';

/** Host por defecto según el modo de la cuenta. */
export const DEFAULT_HOSTS: Record<ApiMode, string> = {
  instagram_login: 'https://graph.instagram.com',
  facebook_login: 'https://graph.facebook.com',
};

export type InstagramClientOptions = {
  /**
   * Modo de la cuenta: "instagram_login" (Instagram API with Instagram Login, graph.instagram.com)
   * o "facebook_login" (Facebook Login for Business / usuario de sistema, graph.facebook.com).
   */
  mode?: ApiMode;
  /** Sustituye el host del modo (p. ej. para tests o proxies). */
  host?: string;
  /** p. ej. v23.0 */
  version: string;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Intervalo inicial de sondeo del contenedor. */
  pollIntervalMs?: number;
  /** Intervalo máximo de sondeo (el backoff crece hasta aquí). */
  maxPollIntervalMs?: number;
  /** Tiempo máximo esperando a que el contenedor esté FINISHED. */
  containerTimeoutMs?: number;
  /** Tiempo máximo de cada petición HTTP. */
  requestTimeoutMs?: number;
};

export type InstagramProfile = {
  userId: string;
  username: string | null;
  profilePictureUrl: string | null;
  followersCount: number | null;
  accountType: string | null;
};

export type PublishItem = { kind: 'image' | 'video'; url: string };

export type PublishRequest = {
  igUserId: string;
  accessToken: string;
  type: 'image' | 'carousel' | 'reel' | 'story';
  caption: string;
  locationId: string | null;
  items: PublishItem[];
  shareToFeed: boolean;
  coverUrl: string | null;
  /** Texto alternativo (solo publicaciones de imagen). */
  altText?: string | null;
  /** Usernames de colaboradores (máx. 3; imagen, carrusel y reel). */
  collaborators?: string[];
};

export type PublishResult = {
  containerId: string;
  mediaId: string;
  permalink: string | null;
};

export type PublishHooks = {
  /** Se llama en cuanto existe el contenedor final (útil para recuperación). */
  onContainerCreated?: (containerId: string) => void;
};

export type InstagramMediaChild = {
  id: string;
  mediaType: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
};

export type InstagramMediaItem = {
  id: string;
  caption: string | null;
  mediaType: string | null;
  mediaProductType: string | null;
  mediaUrl: string | null;
  thumbnailUrl: string | null;
  permalink: string | null;
  timestamp: string | null;
  likeCount: number | null;
  commentsCount: number | null;
  children: InstagramMediaChild[];
};

export type ListMediaResult = {
  items: InstagramMediaItem[];
  /** Cursor para la página siguiente; null si no hay más. */
  nextAfter: string | null;
};

/** Campos pedidos a `GET /{ig-user-id}/media` (ver docs/API.md, "Sincronización"). */
export const MEDIA_FIELDS =
  'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,children{id,media_type,media_url,thumbnail_url}';
/** Conjunto conservador si la API rechaza algún campo (error 100) en el modo de la cuenta. */
export const MEDIA_FIELDS_BASIC =
  'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}';

export type InstagramComment = {
  id: string;
  text: string;
  username: string | null;
  timestamp: string | null;
  likeCount: number | null;
  /** Oculto por el dueño de la cuenta (la API puede no devolver el campo: entonces false). */
  hidden: boolean;
  replies: InstagramComment[];
};

export type ListCommentsResult = {
  comments: InstagramComment[];
  /** Cursor para la página siguiente; null si no hay más. */
  nextAfter: string | null;
};

/** Campos pedidos a `GET /{ig-media-id}/comments`. */
export const COMMENT_FIELDS =
  'id,text,username,timestamp,like_count,hidden,replies{id,text,username,timestamp,like_count,hidden}';
/** Conjunto conservador si la API rechaza algún campo (error 100) en el modo de la cuenta. */
export const COMMENT_FIELDS_BASIC = 'id,text,username,timestamp,replies{id,text,username,timestamp}';

export type DeleteResult = {
  /** Método HTTP con el que Meta aceptó el borrado (DELETE; POST + method=delete si el primero no se admite). */
  method: 'DELETE' | 'POST';
};

type ContainerStatus = 'EXPIRED' | 'ERROR' | 'FINISHED' | 'IN_PROGRESS' | 'PUBLISHED' | string;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Cliente mínimo de la "Instagram API with Instagram Login" (graph.instagram.com).
 * No tiene estado: el token se pasa en cada llamada. `fetch` es inyectable para tests.
 */
export class InstagramClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly pollIntervalMs: number;
  private readonly maxPollIntervalMs: number;
  private readonly containerTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  readonly mode: ApiMode;

  constructor(opts: InstagramClientOptions) {
    this.mode = opts.mode ?? 'instagram_login';
    const host = (opts.host ?? DEFAULT_HOSTS[this.mode]).replace(/\/+$/, '');
    this.baseUrl = `${host}/${opts.version}`;
    this.fetchImpl = opts.fetch ?? ((url, init) => fetch(url, init));
    this.sleep = opts.sleep ?? defaultSleep;
    this.now = opts.now ?? Date.now;
    // Meta recomienda sondear como mucho una vez por minuto durante un máximo de 5 minutos.
    this.pollIntervalMs = opts.pollIntervalMs ?? 20_000;
    this.maxPollIntervalMs = opts.maxPollIntervalMs ?? 60_000;
    this.containerTimeoutMs = opts.containerTimeoutMs ?? 5 * 60 * 1000;
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 30_000;
  }

  // ---------------------------------------------------------------- HTTP

  private async request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    pathname: string,
    params: Record<string, string | number | boolean | null | undefined>,
    accessToken: string,
    baseUrl = this.baseUrl,
  ): Promise<T> {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) search.set(k, String(v));
    }
    search.set('access_token', accessToken);

    let url = `${baseUrl}${pathname}`;
    const init: RequestInit = { method, signal: AbortSignal.timeout(this.requestTimeoutMs) };
    if (method === 'GET' || method === 'DELETE') {
      url += `?${search.toString()}`;
    } else {
      init.headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
      init.body = search.toString();
    }

    let res: Response;
    try {
      res = await this.fetchImpl(url, init);
    } catch (err) {
      throw new InstagramNetworkError(
        `No se pudo contactar con la API de Instagram: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }

    let body: unknown;
    const text = await res.text().catch(() => '');
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      if (!res.ok) throw new InstagramApiError(res.status, undefined);
      throw new InstagramNetworkError(`Respuesta no válida de la API de Instagram (HTTP ${res.status})`);
    }

    const errorBody = (body as { error?: GraphErrorBody } | null)?.error;
    if (!res.ok || errorBody) {
      throw new InstagramApiError(res.ok ? 400 : res.status, errorBody);
    }
    return body as T;
  }

  // ---------------------------------------------------------------- Cuenta

  async getProfile(igUserId: string, accessToken: string): Promise<InstagramProfile> {
    type Raw = {
      id?: string;
      user_id?: string | number;
      username?: string;
      account_type?: string;
      profile_picture_url?: string;
      followers_count?: number;
    };
    if (this.mode === 'instagram_login') {
      // Con Instagram Login, el ID profesional es `user_id` (no `id`, que es app-scoped).
      const raw = await this.request<Raw>(
        'GET',
        '/me',
        { fields: 'user_id,username,profile_picture_url,followers_count,account_type' },
        accessToken,
      );
      return {
        userId: raw.user_id !== undefined ? String(raw.user_id) : '',
        username: raw.username ?? null,
        profilePictureUrl: raw.profile_picture_url ?? null,
        followersCount: typeof raw.followers_count === 'number' ? raw.followers_count : null,
        accountType: raw.account_type ?? null,
      };
    }
    const raw = await this.request<Raw>(
      'GET',
      `/${encodeURIComponent(igUserId)}`,
      { fields: 'username,profile_picture_url,followers_count' },
      accessToken,
    );
    return {
      userId: String(raw.id ?? igUserId),
      username: raw.username ?? null,
      profilePictureUrl: raw.profile_picture_url ?? null,
      followersCount: typeof raw.followers_count === 'number' ? raw.followers_count : null,
      accountType: null,
    };
  }

  /** Solo Instagram Login permite renovar tokens desde la API. */
  get canRefreshToken(): boolean {
    return this.mode === 'instagram_login';
  }

  /** Renueva un token de larga duración (Instagram Login; debe tener ≥ 24 h y no estar caducado). */
  async refreshToken(accessToken: string): Promise<{ accessToken: string; expiresInSec: number | null }> {
    if (!this.canRefreshToken) {
      throw new InstagramApiError(400, {
        message: 'Las cuentas con Facebook Login no admiten renovación automática del token',
      });
    }
    // El endpoint de renovación no lleva versión en la ruta.
    const host = this.baseUrl.replace(/\/v\d+\.\d+$/, '');
    const raw = await this.request<{ access_token?: string; expires_in?: number }>(
      'GET',
      '/refresh_access_token',
      { grant_type: 'ig_refresh_token' },
      accessToken,
      host,
    );
    if (!raw.access_token) {
      throw new InstagramApiError(502, { message: 'La respuesta de renovación no incluye access_token' });
    }
    return {
      accessToken: raw.access_token,
      expiresInSec: typeof raw.expires_in === 'number' ? raw.expires_in : null,
    };
  }

  async getPublishingLimit(
    igUserId: string,
    accessToken: string,
  ): Promise<{ quotaUsage: number; quotaTotal: number }> {
    const raw = await this.request<{
      data?: { quota_usage?: number; config?: { quota_total?: number } }[];
    }>('GET', `/${encodeURIComponent(igUserId)}/content_publishing_limit`, { fields: 'quota_usage,config' }, accessToken);
    const first = raw.data?.[0];
    const quotaTotal = first?.config?.quota_total;
    if (typeof quotaTotal !== 'number') {
      throw new InstagramApiError(502, { message: 'La API no devolvió config.quota_total' });
    }
    return { quotaUsage: first?.quota_usage ?? 0, quotaTotal };
  }

  // ---------------------------------------------------------------- Lectura de contenido

  /**
   * Lista las publicaciones del perfil (`GET /{ig-user-id}/media`), de la más reciente a la más antigua.
   * Mismo endpoint en ambos modos (cambia solo el host). Paginación por cursores (`after`).
   * Si la API rechaza algún campo (código 100), reintenta con el conjunto básico.
   */
  async listMedia(
    account: { igUserId: string; accessToken: string },
    opts: { after?: string | null; limit?: number } = {},
  ): Promise<ListMediaResult> {
    type RawChild = { id?: string; media_type?: string; media_url?: string; thumbnail_url?: string };
    type Raw = {
      data?: (RawChild & {
        caption?: string;
        media_product_type?: string;
        permalink?: string;
        timestamp?: string;
        like_count?: number;
        comments_count?: number;
        children?: { data?: RawChild[] };
      })[];
      paging?: { cursors?: { after?: string }; next?: string };
    };
    const call = (fields: string) =>
      this.request<Raw>(
        'GET',
        `/${encodeURIComponent(account.igUserId)}/media`,
        { fields, limit: opts.limit ?? 25, after: opts.after ?? undefined },
        account.accessToken,
      );
    let raw: Raw;
    try {
      raw = await call(MEDIA_FIELDS);
    } catch (err) {
      if (err instanceof InstagramApiError && err.code === 100) raw = await call(MEDIA_FIELDS_BASIC);
      else throw err;
    }
    const str = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
    const num = (v: unknown) => (typeof v === 'number' ? v : null);
    const items: InstagramMediaItem[] = (raw.data ?? [])
      .filter((m) => typeof m.id === 'string' && m.id !== '')
      .map((m) => ({
        id: m.id as string,
        caption: typeof m.caption === 'string' ? m.caption : null,
        mediaType: str(m.media_type),
        mediaProductType: str(m.media_product_type),
        mediaUrl: str(m.media_url),
        thumbnailUrl: str(m.thumbnail_url),
        permalink: str(m.permalink),
        timestamp: str(m.timestamp),
        likeCount: num(m.like_count),
        commentsCount: num(m.comments_count),
        children: (m.children?.data ?? [])
          .filter((c) => typeof c.id === 'string')
          .map((c) => ({
            id: c.id as string,
            mediaType: str(c.media_type),
            mediaUrl: str(c.media_url),
            thumbnailUrl: str(c.thumbnail_url),
          })),
      }));
    const after = raw.paging?.cursors?.after;
    return { items, nextAfter: raw.paging?.next && after ? after : null };
  }

  // ---------------------------------------------------------------- Borrado y comentarios

  /** Borra un nodo (medio o comentario): DELETE y, si el método no se admite, POST con method=delete. */
  private async deleteNode(id: string, accessToken: string): Promise<DeleteResult> {
    const path = `/${encodeURIComponent(id)}`;
    const check = (raw: { success?: boolean }) => {
      if (raw.success !== true) {
        throw new InstagramApiError(502, { message: 'La API no confirmó el borrado (success distinto de true)' });
      }
    };
    try {
      check(await this.request<{ success?: boolean }>('DELETE', path, {}, accessToken));
      return { method: 'DELETE' };
    } catch (err) {
      if (!(err instanceof InstagramApiError) || !err.isMethodNotSupported) throw err;
    }
    check(await this.request<{ success?: boolean }>('POST', path, { method: 'delete' }, accessToken));
    return { method: 'POST' };
  }

  /** El borrado de publicaciones solo existe con Facebook Login (graph.facebook.com, instagram_manage_contents). */
  get canDeleteMedia(): boolean {
    return this.mode === 'facebook_login';
  }

  /**
   * Borra una publicación de Instagram (imagen, vídeo, reel, story o carrusel completo). Irreversible.
   * No se pueden borrar los hijos de un carrusel ni las publicaciones de anuncio (error -1 / 2207073).
   */
  async deleteMedia(mediaId: string, accessToken: string): Promise<DeleteResult> {
    if (!this.canDeleteMedia) {
      throw new InstagramUnsupportedError(
        'Con Instagram Login la API no permite borrar publicaciones; hace falta una cuenta con Facebook Login.',
      );
    }
    return this.deleteNode(mediaId, accessToken);
  }

  /** Comentarios de una publicación (`GET /{ig-media-id}/comments`), con sus respuestas y paginación por cursor. */
  async listComments(
    mediaId: string,
    accessToken: string,
    opts: { after?: string | null; limit?: number } = {},
  ): Promise<ListCommentsResult> {
    type RawComment = {
      id?: string;
      text?: string;
      username?: string;
      timestamp?: string;
      like_count?: number;
      hidden?: boolean;
      replies?: { data?: RawComment[] };
    };
    type Raw = { data?: RawComment[]; paging?: { cursors?: { after?: string }; next?: string } };
    const call = (fields: string) =>
      this.request<Raw>(
        'GET',
        `/${encodeURIComponent(mediaId)}/comments`,
        { fields, limit: opts.limit ?? 25, after: opts.after ?? undefined },
        accessToken,
      );
    let raw: Raw;
    try {
      raw = await call(COMMENT_FIELDS);
    } catch (err) {
      if (err instanceof InstagramApiError && err.code === 100) raw = await call(COMMENT_FIELDS_BASIC);
      else throw err;
    }
    const convert = (c: RawComment): InstagramComment => ({
      id: c.id as string,
      text: typeof c.text === 'string' ? c.text : '',
      username: typeof c.username === 'string' ? c.username : null,
      timestamp: typeof c.timestamp === 'string' ? c.timestamp : null,
      likeCount: typeof c.like_count === 'number' ? c.like_count : null,
      hidden: c.hidden === true,
      replies: (c.replies?.data ?? []).filter((r) => typeof r.id === 'string').map(convert),
    });
    const after = raw.paging?.cursors?.after;
    return {
      comments: (raw.data ?? []).filter((c) => typeof c.id === 'string').map(convert),
      nextAfter: raw.paging?.next && after ? after : null,
    };
  }

  /** Responde a un comentario (`POST /{ig-comment-id}/replies`). Devuelve el id de la respuesta. */
  async replyToComment(commentId: string, message: string, accessToken: string): Promise<string> {
    const raw = await this.request<{ id?: string }>(
      'POST',
      `/${encodeURIComponent(commentId)}/replies`,
      { message },
      accessToken,
    );
    if (!raw.id) throw new InstagramApiError(502, { message: 'La API no devolvió el ID de la respuesta' });
    return raw.id;
  }

  /** Oculta (`hidden: true`) o vuelve a mostrar un comentario (`POST /{ig-comment-id}?hide=`). */
  async hideComment(commentId: string, hidden: boolean, accessToken: string): Promise<void> {
    const raw = await this.request<{ success?: boolean }>(
      'POST',
      `/${encodeURIComponent(commentId)}`,
      { hide: hidden },
      accessToken,
    );
    if (raw.success !== true) {
      throw new InstagramApiError(502, { message: 'La API no confirmó el cambio de visibilidad del comentario' });
    }
  }

  /** Borra un comentario (`DELETE /{ig-comment-id}`; con el mismo reintento por POST que `deleteMedia`). */
  async deleteComment(commentId: string, accessToken: string): Promise<DeleteResult> {
    return this.deleteNode(commentId, accessToken);
  }

  // ---------------------------------------------------------------- Publicación

  async createContainer(
    igUserId: string,
    accessToken: string,
    params: Record<string, string | number | boolean | null | undefined>,
  ): Promise<string> {
    const raw = await this.request<{ id?: string }>('POST', `/${encodeURIComponent(igUserId)}/media`, params, accessToken);
    if (!raw.id) throw new InstagramApiError(502, { message: 'La API no devolvió el ID del contenedor' });
    return raw.id;
  }

  async getContainerStatus(
    containerId: string,
    accessToken: string,
  ): Promise<{ statusCode: ContainerStatus; status: string | null }> {
    const raw = await this.request<{ status_code?: string; status?: string }>(
      'GET',
      `/${encodeURIComponent(containerId)}`,
      { fields: 'status_code,status' },
      accessToken,
    );
    return { statusCode: raw.status_code ?? 'IN_PROGRESS', status: raw.status ?? null };
  }

  /** Sondea el contenedor con backoff hasta FINISHED; lanza error si ERROR/EXPIRED o timeout. */
  async waitForContainer(containerId: string, accessToken: string): Promise<void> {
    const deadline = this.now() + this.containerTimeoutMs;
    let interval = this.pollIntervalMs;
    for (;;) {
      const { statusCode, status } = await this.getContainerStatus(containerId, accessToken);
      if (statusCode === 'FINISHED' || statusCode === 'PUBLISHED') return;
      if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
        throw new InstagramContainerError(containerId, statusCode, status);
      }
      const remaining = deadline - this.now();
      if (remaining <= 0) throw new InstagramTimeoutError(containerId, this.containerTimeoutMs);
      await this.sleep(Math.min(interval, remaining));
      interval = Math.min(Math.round(interval * 1.5), this.maxPollIntervalMs);
    }
  }

  async publishContainer(igUserId: string, accessToken: string, creationId: string): Promise<string> {
    const raw = await this.request<{ id?: string }>(
      'POST',
      `/${encodeURIComponent(igUserId)}/media_publish`,
      { creation_id: creationId },
      accessToken,
    );
    if (!raw.id) throw new InstagramApiError(502, { message: 'La API no devolvió el ID del medio publicado' });
    return raw.id;
  }

  async getPermalink(mediaId: string, accessToken: string): Promise<string | null> {
    const raw = await this.request<{ permalink?: string }>(
      'GET',
      `/${encodeURIComponent(mediaId)}`,
      { fields: 'permalink' },
      accessToken,
    );
    return raw.permalink ?? null;
  }

  /** Flujo completo: contenedor(es) → espera FINISHED → media_publish → permalink. */
  async publish(req: PublishRequest, hooks: PublishHooks = {}): Promise<PublishResult> {
    const { igUserId, accessToken } = req;
    const caption = req.caption || undefined;
    const location = req.locationId || undefined;
    const collaborators =
      req.collaborators && req.collaborators.length > 0 ? JSON.stringify(req.collaborators) : undefined;
    let containerId: string;

    switch (req.type) {
      case 'image': {
        const item = single(req.items, 'image');
        containerId = await this.createContainer(igUserId, accessToken, {
          image_url: item.url,
          caption,
          location_id: location,
          alt_text: req.altText || undefined,
          collaborators,
        });
        break;
      }
      case 'reel': {
        const item = single(req.items, 'video');
        containerId = await this.createContainer(igUserId, accessToken, {
          media_type: 'REELS',
          video_url: item.url,
          caption,
          share_to_feed: req.shareToFeed,
          cover_url: req.coverUrl || undefined,
          location_id: location,
          collaborators,
        });
        break;
      }
      case 'story': {
        const item = single(req.items);
        containerId = await this.createContainer(igUserId, accessToken, {
          media_type: 'STORIES',
          ...(item.kind === 'image' ? { image_url: item.url } : { video_url: item.url }),
        });
        break;
      }
      case 'carousel': {
        if (req.items.length < 2 || req.items.length > 10) {
          throw new Error('Un carrusel necesita entre 2 y 10 elementos');
        }
        const children: string[] = [];
        for (const item of req.items) {
          const childId = await this.createContainer(igUserId, accessToken, {
            is_carousel_item: true,
            ...(item.kind === 'image' ? { image_url: item.url } : { media_type: 'VIDEO', video_url: item.url }),
          });
          children.push(childId);
        }
        for (const childId of children) {
          await this.waitForContainer(childId, accessToken);
        }
        containerId = await this.createContainer(igUserId, accessToken, {
          media_type: 'CAROUSEL',
          children: children.join(','),
          caption,
          location_id: location,
          collaborators,
        });
        break;
      }
      default: {
        const never: never = req.type;
        throw new Error(`Tipo de publicación no soportado: ${String(never)}`);
      }
    }

    hooks.onContainerCreated?.(containerId);
    await this.waitForContainer(containerId, accessToken);
    const mediaId = await this.publishContainer(igUserId, accessToken, containerId);

    // Ya está publicado: no obtener el permalink no es un fallo de publicación.
    const permalink = await this.getPermalink(mediaId, accessToken).catch(() => null);
    return { containerId, mediaId, permalink };
  }
}

function single(items: PublishItem[], kind?: 'image' | 'video'): PublishItem {
  const [item] = items;
  if (items.length !== 1 || !item) throw new Error('Este tipo de publicación necesita exactamente un medio');
  if (kind && item.kind !== kind) {
    throw new Error(kind === 'image' ? 'Se esperaba una imagen' : 'Se esperaba un vídeo');
  }
  return item;
}
