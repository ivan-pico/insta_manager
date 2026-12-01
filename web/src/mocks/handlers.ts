import { HttpResponse, delay, http, type HttpResponseResolver } from 'msw';
import type { Account, AccountInput, IgComment, Media, Post, PostInput, PostStatus, ValidationDetail } from '../api/types';
import { captionErrors, kindFromMime, mediaCountError, scheduleError } from '../lib/rules';
import { db, nextId } from './db';

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** Latencia artificial solo en el navegador (en tests, 0). */
const LATENCY = typeof window !== 'undefined' && import.meta.env.MODE !== 'test' ? 250 : 0;

function apiError(status: number, code: string, message: string, details?: ValidationDetail[]) {
  return HttpResponse.json({ error: { code, message, ...(details ? { details } : {}) } }, { status });
}

/** Envuelve un resolver exigiendo sesión y, si modifica, cabecera X-CSRF-Token válida. */
function authed(resolver: HttpResponseResolver): HttpResponseResolver {
  return async (info) => {
    if (LATENCY) await delay(LATENCY);
    if (!db.session) return apiError(401, 'UNAUTHORIZED', 'Debes iniciar sesión.');
    if (MUTATING.has(info.request.method) && info.request.headers.get('X-CSRF-Token') !== db.csrfToken)
      return apiError(403, 'CSRF_INVALID', 'Token CSRF no válido.');
    return resolver(info);
  };
}

const now = () => new Date().toISOString();

function findAccount(id: string) {
  return db.accounts.find((a) => a.id === id);
}
function findPost(id: string) {
  return db.posts.find((p) => p.id === id);
}

function validatePost(input: Partial<PostInput>, existing?: Post): ValidationDetail[] {
  const details: ValidationDetail[] = [];
  const type = input.type ?? existing?.type ?? 'image';
  const caption = input.caption ?? existing?.caption ?? '';
  const mediaIds = input.mediaIds ?? existing?.mediaIds ?? [];
  for (const message of captionErrors(caption)) details.push({ field: 'caption', message });
  const countErr = mediaCountError(type, mediaIds.length);
  if (countErr) details.push({ field: 'mediaIds', message: countErr });
  const missing = mediaIds.filter((id) => !db.media.some((m) => m.id === id));
  if (missing.length) details.push({ field: 'mediaIds', message: 'Algún medio no existe.' });
  if (input.action === 'schedule') {
    const at = input.scheduledAt ?? existing?.scheduledAt;
    if (!at) details.push({ field: 'scheduledAt', message: 'Indica la fecha de publicación.' });
    else {
      const err = scheduleError(at);
      if (err) details.push({ field: 'scheduledAt', message: err });
    }
  } else if (input.scheduledAt && !input.action) {
    const err = scheduleError(input.scheduledAt);
    if (err) details.push({ field: 'scheduledAt', message: err });
  }
  return details;
}

function statusFor(action: PostInput['action'] | undefined, fallback: PostStatus): PostStatus {
  if (action === 'draft') return 'draft';
  if (action === 'schedule') return 'scheduled';
  if (action === 'publish_now') return 'publishing';
  return fallback;
}

/** Simula el trabajo del programador: una publicación "publishing" pasa a "published". */
function simulatePublish(post: Post) {
  setTimeout(() => {
    const p = findPost(post.id);
    if (!p || p.status !== 'publishing') return;
    p.status = 'published';
    p.publishedAt = now();
    p.igMediaId = `179${Math.floor(Math.random() * 1e12)}`;
    p.permalink = `https://www.instagram.com/p/EJEMPLO${p.id.toUpperCase()}/`;
    p.updatedAt = now();
    const q = db.quota[p.accountId];
    if (q) q.quotaUsage += 1;
  }, LATENCY ? 2500 : 0);
}

/** Respuesta de error si la cuenta no puede borrar (Instagram Login) o falta el permiso (simulado con `db.secrets`). */
function deleteDenied(accountId: string) {
  const account = findAccount(accountId);
  if (!account || account.apiMode !== 'facebook_login')
    return apiError(422, 'DELETE_UNSUPPORTED_MODE', 'Con Instagram Login la API de Instagram no permite borrar publicaciones.');
  if (db.secrets[accountId]?.accessToken === 'sin-permiso')
    return apiError(
      403,
      'INSTAGRAM_PERMISSION_MISSING',
      'Falta el permiso instagram_manage_contents en la app de Meta; añádelo y genera un token nuevo',
    );
  return null;
}

function markPostsDeleted(accountId: string, igMediaId: string): string[] {
  const ids: string[] = [];
  for (const p of db.posts) {
    if (p.accountId === accountId && p.igMediaId === igMediaId && !p.deletedOnInstagramAt) {
      p.deletedOnInstagramAt = now();
      ids.push(p.id);
    }
  }
  return ids;
}

type CommentKind = 'instagram-media' | 'posts';

/** Comentarios de un origen, agrupados bajo la clave `<kind>:<id>`. */
function commentList(kind: CommentKind, id: string) {
  return (db.comments[`${kind}:${id}`] ??= []);
}

function findComment(list: IgComment[], commentId: string): IgComment | undefined {
  for (const c of list) {
    if (c.id === commentId) return c;
    const r = findComment(c.replies, commentId);
    if (r) return r;
  }
  return undefined;
}

function removeComment(list: IgComment[], commentId: string): boolean {
  const i = list.findIndex((c) => c.id === commentId);
  if (i >= 0) {
    list.splice(i, 1);
    return true;
  }
  return list.some((c) => removeComment(c.replies, commentId));
}

function commentHandlers(kind: CommentKind) {
  const base = `/api/${kind}/:id/comments`;
  const exists = (id: string) => (kind === 'posts' ? Boolean(findPost(id)) : db.instagramMedia.some((m) => m.id === id));
  return [
    http.get(
      base,
      authed(({ params }) => {
        const id = params.id as string;
        if (!exists(id)) return apiError(404, 'NOT_FOUND', 'Publicación no encontrada.');
        return HttpResponse.json({ comments: commentList(kind, id), nextAfter: null });
      }),
    ),
    http.post(
      `${base}/:commentId/replies`,
      authed(async ({ request, params }) => {
        const list = commentList(kind, params.id as string);
        const parent = findComment(list, params.commentId as string);
        if (!parent) return apiError(404, 'COMMENT_NOT_FOUND', 'El comentario ya no existe en Instagram.');
        const { message } = (await request.json()) as { message: string };
        const reply: IgComment = {
          id: nextId('rep'),
          text: message,
          username: 'mi_cuenta',
          timestamp: now(),
          likeCount: 0,
          hidden: false,
          replies: [],
        };
        parent.replies.push(reply);
        return HttpResponse.json({ id: reply.id }, { status: 201 });
      }),
    ),
    http.patch(
      `${base}/:commentId`,
      authed(async ({ request, params }) => {
        const c = findComment(commentList(kind, params.id as string), params.commentId as string);
        if (!c) return apiError(404, 'COMMENT_NOT_FOUND', 'El comentario ya no existe en Instagram.');
        const { hidden } = (await request.json()) as { hidden: boolean };
        c.hidden = hidden;
        return HttpResponse.json({ id: c.id, hidden });
      }),
    ),
    http.delete(
      `${base}/:commentId`,
      authed(({ params }) => {
        const ok = removeComment(commentList(kind, params.id as string), params.commentId as string);
        return ok ? new HttpResponse(null, { status: 204 }) : apiError(404, 'COMMENT_NOT_FOUND', 'El comentario ya no existe en Instagram.');
      }),
    ),
  ];
}

export const handlers = [
  ...commentHandlers('instagram-media'),
  ...commentHandlers('posts'),
  http.get('/api/health', () => HttpResponse.json({ status: 'ok', version: '0.1.0-mock' })),

  // --- Autenticación ---
  http.post('/api/auth/login', async ({ request }) => {
    if (LATENCY) await delay(LATENCY);
    const body = (await request.json()) as { username?: string; password?: string };
    const user = db.users.find((u) => u.username === body.username && u.password === body.password);
    if (!user) return apiError(401, 'INVALID_CREDENTIALS', 'Usuario o contraseña incorrectos.');
    db.session = { userId: user.id };
    return HttpResponse.json({ user: { id: user.id, username: user.username } });
  }),
  http.get('/api/auth/me', () => {
    const user = db.session && db.users.find((u) => u.id === db.session?.userId);
    if (!user) return apiError(401, 'UNAUTHORIZED', 'Debes iniciar sesión.');
    return HttpResponse.json({ user: { id: user.id, username: user.username }, csrfToken: db.csrfToken });
  }),
  http.post(
    '/api/auth/logout',
    authed(() => {
      db.session = null;
      return new HttpResponse(null, { status: 204 });
    }),
  ),
  http.post(
    '/api/auth/password',
    authed(async ({ request }) => {
      const body = (await request.json()) as { currentPassword: string; newPassword: string };
      const user = db.users.find((u) => u.id === db.session?.userId);
      if (!user || user.password !== body.currentPassword)
        return apiError(400, 'INVALID_PASSWORD', 'La contraseña actual no es correcta.');
      if (!body.newPassword || body.newPassword.length < 8)
        return apiError(422, 'VALIDATION_ERROR', 'Datos no válidos.', [
          { field: 'newPassword', message: 'Debe tener al menos 8 caracteres.' },
        ]);
      user.password = body.newPassword;
      return new HttpResponse(null, { status: 204 });
    }),
  ),

  // --- Cuentas ---
  http.get('/api/accounts', authed(() => HttpResponse.json({ accounts: db.accounts }))),
  http.post(
    '/api/accounts',
    authed(async ({ request }) => {
      const body = (await request.json()) as AccountInput;
      const details: ValidationDetail[] = [];
      if (!body.label) details.push({ field: 'label', message: 'Obligatorio.' });
      if (!body.igUserId) details.push({ field: 'igUserId', message: 'Obligatorio.' });
      if (!body.appId) details.push({ field: 'appId', message: 'Obligatorio.' });
      if (!body.appSecret) details.push({ field: 'appSecret', message: 'Obligatorio.' });
      if (!body.accessToken) details.push({ field: 'accessToken', message: 'Obligatorio.' });
      if (details.length) return apiError(422, 'VALIDATION_ERROR', 'Revisa los campos marcados.', details);
      const dup = db.accounts.find((a) => a.igUserId === body.igUserId);
      if (dup)
        return apiError(
          409,
          'ACCOUNT_DUPLICATE',
          `Ya existe una cuenta con ese ID de Instagram («${dup.label}»). Una misma cuenta de Instagram solo puede darse de alta una vez.`,
          [{ field: 'igUserId', message: `Ya está en uso por la cuenta «${dup.label}»` }],
        );
      const account: Account = {
        id: nextId('acc'),
        label: body.label,
        igUserId: body.igUserId,
        username: null,
        profilePictureUrl: null,
        followersCount: null,
        appId: body.appId,
        hasAppSecret: true,
        hasAccessToken: true,
        tokenExpiresAt: body.apiMode === 'facebook_login' ? null : new Date(Date.now() + 60 * 864e5).toISOString(),
        timezone: body.timezone ?? 'Europe/Madrid',
        apiMode: body.apiMode ?? 'facebook_login',
        status: 'unverified',
        lastError: null,
        lastSyncAt: null,
        lastSyncError: null,
        createdAt: now(),
        updatedAt: now(),
      };
      db.accounts.push(account);
      db.secrets[account.id] = { appSecret: body.appSecret ?? '', accessToken: body.accessToken ?? '' };
      db.quota[account.id] = { quotaUsage: 0, quotaTotal: 50 };
      return HttpResponse.json({ account }, { status: 201 });
    }),
  ),
  http.patch(
    '/api/accounts/:id',
    authed(async ({ request, params }) => {
      const account = findAccount(params.id as string);
      if (!account) return apiError(404, 'NOT_FOUND', 'Cuenta no encontrada.');
      const body = (await request.json()) as Partial<AccountInput>;
      const { appSecret, accessToken, ...rest } = body;
      Object.assign(account, rest, { updatedAt: now() });
      const secrets = (db.secrets[account.id] ??= { appSecret: '', accessToken: '' });
      if (appSecret) secrets.appSecret = appSecret;
      if (accessToken) {
        secrets.accessToken = accessToken;
        account.status = 'unverified';
      }
      account.hasAppSecret = Boolean(secrets.appSecret);
      account.hasAccessToken = Boolean(secrets.accessToken);
      return HttpResponse.json({ account });
    }),
  ),
  http.get(
    '/api/accounts/:id/usage',
    authed(({ params }) => {
      const id = params.id as string;
      if (!findAccount(id)) return apiError(404, 'NOT_FOUND', 'Cuenta no encontrada.');
      const posts = db.posts.filter((p) => p.accountId === id);
      const media = db.media.filter((m) => m.accountId === id);
      return HttpResponse.json({
        pendingPosts: posts.filter((p) => ['draft', 'scheduled', 'publishing', 'failed'].includes(p.status)).length,
        publishedPosts: posts.filter((p) => p.status === 'published').length,
        totalPosts: posts.length,
        mediaCount: media.length,
        mediaSizeBytes: media.reduce((n, m) => n + m.sizeBytes, 0),
        instagramMediaCount: db.instagramMedia.filter((m) => m.accountId === id).length,
      });
    }),
  ),
  http.delete(
    '/api/accounts/:id',
    authed(({ params }) => {
      db.accounts = db.accounts.filter((a) => a.id !== params.id);
      db.posts = db.posts.filter((p) => p.accountId !== params.id);
      db.media = db.media.filter((m) => m.accountId !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
  ),
  http.post(
    '/api/accounts/:id/verify',
    authed(({ params }) => {
      const account = findAccount(params.id as string);
      if (!account) return apiError(404, 'NOT_FOUND', 'Cuenta no encontrada.');
      if (db.secrets[account.id]?.accessToken === 'invalido') {
        account.status = 'error';
        account.lastError = 'El token de acceso no es válido.';
        return apiError(502, 'INSTAGRAM_ERROR', 'Instagram ha rechazado el token de acceso.');
      }
      account.username ??= `cuenta_${account.id}`;
      account.followersCount ??= 0;
      account.status = 'ok';
      account.lastError = null;
      account.updatedAt = now();
      return HttpResponse.json({ account });
    }),
  ),
  http.post(
    '/api/accounts/:id/refresh-token',
    authed(({ params }) => {
      const account = findAccount(params.id as string);
      if (!account) return apiError(404, 'NOT_FOUND', 'Cuenta no encontrada.');
      if (account.apiMode === 'facebook_login')
        return apiError(400, 'NOT_SUPPORTED', 'Este tipo de conexión no necesita renovar el token.');
      account.tokenExpiresAt = new Date(Date.now() + 60 * 864e5).toISOString();
      account.status = 'ok';
      account.updatedAt = now();
      return HttpResponse.json({ account });
    }),
  ),
  http.post(
    '/api/accounts/:id/sync-media',
    authed(({ params }) => {
      const account = findAccount(params.id as string);
      if (!account) return apiError(404, 'NOT_FOUND', 'Cuenta no encontrada.');
      const incoming = db.instagramRemote.filter((m) => m.accountId === account.id);
      let created = 0;
      for (const m of incoming) {
        if (!db.instagramMedia.some((x) => x.id === m.id)) {
          db.instagramMedia.push(m);
          created += 1;
        }
      }
      account.lastSyncAt = now();
      account.lastSyncError = null;
      return HttpResponse.json({
        account,
        sync: { fetched: incoming.length, created, updated: incoming.length - created, linked: 0, stopped: 'complete', error: null },
      });
    }),
  ),
  http.get(
    '/api/instagram-media',
    authed(({ request }) => {
      const url = new URL(request.url);
      const accountId = url.searchParams.get('accountId');
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      const media = db.instagramMedia.filter((m) => {
        if (accountId && m.accountId !== accountId) return false;
        if (from && (!m.publishedAt || m.publishedAt < from)) return false;
        if (to && (!m.publishedAt || m.publishedAt > to)) return false;
        return true;
      });
      return HttpResponse.json({ media });
    }),
  ),
  http.get(
    '/api/instagram-media/:id',
    authed(({ params }) => {
      const media = db.instagramMedia.find((m) => m.id === params.id);
      return media ? HttpResponse.json({ media }) : apiError(404, 'NOT_FOUND', 'Publicación de Instagram no encontrada.');
    }),
  ),
  http.delete(
    '/api/instagram-media/:id',
    authed(async ({ request, params }) => {
      const media = db.instagramMedia.find((m) => m.id === params.id);
      if (!media) return apiError(404, 'NOT_FOUND', 'Publicación de Instagram no encontrada.');
      const body = (await request.json().catch(() => ({}))) as { confirm?: unknown };
      if (body.confirm !== 'BORRAR') return apiError(422, 'CONFIRMATION_REQUIRED', 'Falta la confirmación BORRAR.');
      const denied = deleteDenied(media.accountId);
      if (denied) return denied;
      db.instagramMedia = db.instagramMedia.filter((m) => m.id !== media.id);
      const postIds = markPostsDeleted(media.accountId, media.igMediaId);
      return HttpResponse.json({ deleted: true, igMediaId: media.igMediaId, via: 'DELETE', alreadyGone: false, postIds });
    }),
  ),
  http.get(
    '/api/accounts/:id/publishing-limit',
    authed(({ params }) =>
      HttpResponse.json(db.quota[params.id as string] ?? { quotaUsage: 0, quotaTotal: 50 }),
    ),
  ),

  // --- Medios ---
  http.post(
    '/api/media',
    authed(async ({ request }) => {
      const form = await request.formData();
      const file = form.get('file');
      const accountId = form.get('accountId');
      if (!(file instanceof File)) return apiError(400, 'UNSUPPORTED_MEDIA', 'Falta el archivo.');
      const kind = kindFromMime(file.type);
      if (!kind || !['image/jpeg', 'video/mp4', 'video/quicktime'].includes(file.type))
        return apiError(400, 'UNSUPPORTED_MEDIA', 'Formato no admitido. Usa JPEG, MP4 o MOV.');
      if (file.size > 300 * 1024 * 1024) return apiError(413, 'FILE_TOO_LARGE', 'El archivo es demasiado grande.');
      let url = `/media/${file.name}`;
      try {
        if (typeof URL.createObjectURL === 'function') url = URL.createObjectURL(file);
      } catch {
        // entorno sin createObjectURL (tests)
      }
      const media: Media = {
        id: nextId('med'),
        accountId: typeof accountId === 'string' && accountId ? accountId : null,
        kind,
        mimeType: file.type,
        sizeBytes: file.size,
        width: null,
        height: null,
        durationSec: null,
        url,
        createdAt: now(),
        deletedAt: null,
      };
      db.media.push(media);
      return HttpResponse.json({ media }, { status: 201 });
    }),
  ),
  http.get(
    '/api/media/:id',
    authed(({ params }) => {
      const media = db.media.find((m) => m.id === params.id);
      return media ? HttpResponse.json({ media }) : apiError(404, 'NOT_FOUND', 'Medio no encontrado.');
    }),
  ),
  http.delete(
    '/api/media/:id',
    authed(({ params }) => {
      const inUse = db.posts.some(
        (p) => p.mediaIds.includes(params.id as string) && ['scheduled', 'publishing'].includes(p.status),
      );
      if (inUse) return apiError(409, 'MEDIA_IN_USE', 'El medio lo usa una publicación pendiente.');
      db.media = db.media.filter((m) => m.id !== params.id);
      return new HttpResponse(null, { status: 204 });
    }),
  ),

  // --- Almacenamiento ---
  http.get('/api/storage', authed(() => HttpResponse.json(db.storage))),
  http.get(
    '/api/storage/cleanup-preview',
    authed(({ request }) => {
      const days = Number(new URL(request.url).searchParams.get('olderThanDays'));
      if (!Number.isInteger(days) || days < 1)
        return apiError(422, 'VALIDATION_ERROR', 'Datos no válidos', [{ field: 'olderThanDays', message: 'Mínimo 1 día' }]);
      const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
      const items = db.cleanupItems.filter((i) => i.referenceAt < cutoff);
      return HttpResponse.json({
        olderThanDays: days,
        cutoff,
        items,
        count: items.length,
        totalBytes: items.reduce((n, i) => n + i.sizeBytes, 0),
      });
    }),
  ),
  http.post(
    '/api/storage/cleanup',
    authed(async ({ request }) => {
      const body = (await request.json()) as { olderThanDays: number; mediaIds: string[] };
      const cutoff = new Date(Date.now() - body.olderThanDays * 86_400_000).toISOString();
      const ok = db.cleanupItems.filter((i) => body.mediaIds.includes(i.id) && i.referenceAt < cutoff);
      const okIds = new Set(ok.map((i) => i.id));
      db.cleanupItems = db.cleanupItems.filter((i) => !okIds.has(i.id));
      for (const m of db.media) if (okIds.has(m.id)) Object.assign(m, { url: null, deletedAt: now() });
      return HttpResponse.json({
        deleted: ok.length,
        freedBytes: ok.reduce((n, i) => n + i.sizeBytes, 0),
        skipped: body.mediaIds.filter((id) => !okIds.has(id)),
      });
    }),
  ),

  // --- Publicaciones ---
  http.get(
    '/api/posts',
    authed(({ request }) => {
      const url = new URL(request.url);
      const accountId = url.searchParams.get('accountId');
      const status = url.searchParams.get('status');
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      const posts = db.posts.filter((p) => {
        if (accountId && p.accountId !== accountId) return false;
        if (status && !status.split(',').includes(p.status)) return false;
        const date = p.publishedAt ?? p.scheduledAt;
        if ((from || to) && !date) return false;
        if (from && date && date < from) return false;
        if (to && date && date > to) return false;
        return true;
      });
      return HttpResponse.json({ posts });
    }),
  ),
  http.get(
    '/api/posts/:id',
    authed(({ params }) => {
      const post = findPost(params.id as string);
      if (!post) return apiError(404, 'NOT_FOUND', 'Publicación no encontrada.');
      const media = post.mediaIds.map((id) => db.media.find((m) => m.id === id)).filter(Boolean);
      return HttpResponse.json({ post, media });
    }),
  ),
  http.post(
    '/api/posts',
    authed(async ({ request }) => {
      const body = (await request.json()) as PostInput;
      const details = validatePost(body);
      const owner = findAccount(body.accountId);
      if (!owner) details.push({ field: 'accountId', message: 'La cuenta no existe.' });
      body.mediaIds.forEach((id, i) => {
        const m = db.media.find((x) => x.id === id);
        if (m?.accountId && m.accountId !== body.accountId)
          details.push({ field: `mediaIds.${i}`, message: 'El medio pertenece a otra cuenta' });
      });
      if (details.length) return apiError(422, 'VALIDATION_ERROR', 'Revisa los campos marcados.', details);
      if (owner && body.action !== 'draft' && (owner.status === 'error' || owner.status === 'unverified'))
        return apiError(422, 'ACCOUNT_NOT_READY', 'La cuenta no está lista: pulsa «Probar conexión» en Cuentas.', [
          { field: 'accountId', message: 'La cuenta no está lista' },
        ]);
      const post: Post = {
        id: nextId('post'),
        accountId: body.accountId,
        type: body.type,
        caption: body.caption,
        mediaIds: body.mediaIds,
        shareToFeed: body.type === 'reel' ? Boolean(body.shareToFeed) : false,
        coverUrl: body.coverUrl ?? null,
        locationId: body.locationId ?? null,
        altText: body.altText ?? null,
        collaborators: body.collaborators ?? [],
        scheduledAt: body.action === 'schedule' ? (body.scheduledAt ?? null) : null,
        status: statusFor(body.action, 'draft'),
        attempts: 0,
        lastError: null,
        igMediaId: null,
        permalink: null,
        publishedAt: null,
        createdAt: now(),
        updatedAt: now(),
      };
      db.posts.push(post);
      if (post.status === 'publishing') simulatePublish(post);
      return HttpResponse.json({ post }, { status: 201 });
    }),
  ),
  http.patch(
    '/api/posts/:id',
    authed(async ({ request, params }) => {
      const post = findPost(params.id as string);
      if (!post) return apiError(404, 'NOT_FOUND', 'Publicación no encontrada.');
      if (!['draft', 'scheduled', 'failed'].includes(post.status))
        return apiError(409, 'INVALID_STATE', 'Esta publicación ya no se puede editar.');
      const body = (await request.json()) as Partial<PostInput>;
      const details = validatePost(body, post);
      if (details.length) return apiError(422, 'VALIDATION_ERROR', 'Revisa los campos marcados.', details);
      const { action, ...fields } = body;
      Object.assign(post, fields, { updatedAt: now() });
      if (action === 'draft') post.scheduledAt = null;
      post.status = statusFor(action, post.status === 'failed' && post.scheduledAt ? 'scheduled' : post.status);
      return HttpResponse.json({ post });
    }),
  ),
  http.post(
    '/api/posts/:id/publish',
    authed(({ params }) => {
      const post = findPost(params.id as string);
      if (!post) return apiError(404, 'NOT_FOUND', 'Publicación no encontrada.');
      post.status = 'publishing';
      post.updatedAt = now();
      simulatePublish(post);
      return HttpResponse.json({ post }, { status: 202 });
    }),
  ),
  http.post(
    '/api/posts/:id/delete-on-instagram',
    authed(async ({ request, params }) => {
      const post = findPost(params.id as string);
      if (!post) return apiError(404, 'NOT_FOUND', 'Publicación no encontrada.');
      const body = (await request.json().catch(() => ({}))) as { confirm?: unknown };
      if (body.confirm !== 'BORRAR') return apiError(422, 'CONFIRMATION_REQUIRED', 'Falta la confirmación BORRAR.');
      if (post.status !== 'published' || !post.igMediaId)
        return apiError(409, 'POST_NOT_PUBLISHED', 'Solo se pueden borrar de Instagram las publicaciones ya publicadas.');
      const denied = deleteDenied(post.accountId);
      if (denied) return denied;
      db.instagramMedia = db.instagramMedia.filter((m) => !(m.accountId === post.accountId && m.igMediaId === post.igMediaId));
      const postIds = markPostsDeleted(post.accountId, post.igMediaId);
      return HttpResponse.json({ post, deleted: true, igMediaId: post.igMediaId, via: 'DELETE', alreadyGone: false, postIds });
    }),
  ),
  http.post(
    '/api/posts/:id/cancel',
    authed(({ params }) => {
      const post = findPost(params.id as string);
      if (!post) return apiError(404, 'NOT_FOUND', 'Publicación no encontrada.');
      if (!['scheduled', 'draft', 'failed'].includes(post.status))
        return apiError(409, 'INVALID_STATE', 'No se puede cancelar en este estado.');
      post.status = 'cancelled';
      post.updatedAt = now();
      return HttpResponse.json({ post });
    }),
  ),
  http.post(
    '/api/posts/:id/retry',
    authed(({ params }) => {
      const post = findPost(params.id as string);
      if (!post) return apiError(404, 'NOT_FOUND', 'Publicación no encontrada.');
      if (post.status !== 'failed') return apiError(409, 'INVALID_STATE', 'Solo se reintentan las fallidas.');
      post.status = 'publishing';
      post.attempts += 1;
      post.lastError = null;
      post.updatedAt = now();
      simulatePublish(post);
      return HttpResponse.json({ post }, { status: 202 });
    }),
  ),
  http.delete(
    '/api/posts/:id',
    authed(({ params }) => {
      const post = findPost(params.id as string);
      if (!post) return apiError(404, 'NOT_FOUND', 'Publicación no encontrada.');
      if (post.status === 'publishing')
        return apiError(409, 'INVALID_STATE', 'No se puede eliminar mientras se publica.');
      db.posts = db.posts.filter((p) => p.id !== post.id);
      return new HttpResponse(null, { status: 204 });
    }),
  ),
];
