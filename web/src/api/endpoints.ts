import { ApiError, absoluteUrl, apiRequest, ensureCsrfToken, notifyUnauthorized } from './client';
import type {
  Account,
  AccountInput,
  AccountUsage,
  CleanupPreview,
  CleanupResult,
  CommentSource,
  CommentsPage,
  DeleteOnInstagramResult,
  InstagramPost,
  SyncResult,
  Media,
  Post,
  PostFilters,
  PostInput,
  PublishingLimit,
  StorageInfo,
  User,
} from './types';

// --- Autenticación ---
export const authApi = {
  login: (username: string, password: string) =>
    apiRequest<{ user: User }>('/api/auth/login', { method: 'POST', body: { username, password } }),
  logout: () => apiRequest<void>('/api/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiRequest<void>('/api/auth/password', { method: 'POST', body: { currentPassword, newPassword } }),
};

// --- Cuentas ---
export const accountsApi = {
  list: () => apiRequest<{ accounts: Account[] }>('/api/accounts').then((r) => r.accounts),
  create: (input: AccountInput) =>
    apiRequest<{ account: Account }>('/api/accounts', { method: 'POST', body: input }).then((r) => r.account),
  update: (id: string, input: Partial<AccountInput>) =>
    apiRequest<{ account: Account }>(`/api/accounts/${id}`, { method: 'PATCH', body: input }).then((r) => r.account),
  remove: (id: string) => apiRequest<void>(`/api/accounts/${id}`, { method: 'DELETE' }),
  verify: (id: string) =>
    apiRequest<{ account: Account }>(`/api/accounts/${id}/verify`, { method: 'POST' }).then((r) => r.account),
  refreshToken: (id: string) =>
    apiRequest<{ account: Account }>(`/api/accounts/${id}/refresh-token`, { method: 'POST' }).then((r) => r.account),
  syncMedia: (id: string) =>
    apiRequest<{ account: Account; sync: SyncResult }>(`/api/accounts/${id}/sync-media`, { method: 'POST' }),
  publishingLimit: (id: string) => apiRequest<PublishingLimit>(`/api/accounts/${id}/publishing-limit`),
  usage: (id: string) => apiRequest<AccountUsage>(`/api/accounts/${id}/usage`),
};

// --- Publicaciones ---
export const postsApi = {
  list: ({ status, ...rest }: PostFilters) =>
    apiRequest<{ posts: Post[] }>('/api/posts', {
      query: { ...rest, status: Array.isArray(status) ? status.join(',') : status },
    }).then((r) => r.posts),
  get: (id: string) => apiRequest<{ post: Post; media: Media[] }>(`/api/posts/${id}`),
  create: (input: PostInput) =>
    apiRequest<{ post: Post }>('/api/posts', { method: 'POST', body: input }).then((r) => r.post),
  update: (id: string, input: Partial<PostInput>) =>
    apiRequest<{ post: Post }>(`/api/posts/${id}`, { method: 'PATCH', body: input }).then((r) => r.post),
  publish: (id: string) =>
    apiRequest<{ post: Post }>(`/api/posts/${id}/publish`, { method: 'POST' }).then((r) => r.post),
  cancel: (id: string) =>
    apiRequest<{ post: Post }>(`/api/posts/${id}/cancel`, { method: 'POST' }).then((r) => r.post),
  /** Borra la publicación en Instagram (irreversible). Solo cuentas con Facebook Login. */
  deleteOnInstagram: (id: string) =>
    apiRequest<DeleteOnInstagramResult & { post: Post }>(`/api/posts/${id}/delete-on-instagram`, {
      method: 'POST',
      body: { confirm: 'BORRAR' },
    }),
  retry: (id: string) =>
    apiRequest<{ post: Post }>(`/api/posts/${id}/retry`, { method: 'POST' }).then((r) => r.post),
  remove: (id: string) => apiRequest<void>(`/api/posts/${id}`, { method: 'DELETE' }),
};

// --- Publicaciones ya existentes en Instagram (solo lectura) ---
export const instagramMediaApi = {
  get: (id: string) => apiRequest<{ media: InstagramPost }>(`/api/instagram-media/${id}`).then((r) => r.media),
  list: (filters: { accountId?: string; from?: string; to?: string }) =>
    apiRequest<{ media: InstagramPost[] }>('/api/instagram-media', { query: filters }).then((r) => r.media),
  /** Borra la publicación en Instagram (irreversible). Solo cuentas con Facebook Login. */
  remove: (id: string) =>
    apiRequest<DeleteOnInstagramResult>(`/api/instagram-media/${id}`, { method: 'DELETE', body: { confirm: 'BORRAR' } }),
};

// --- Comentarios de una publicación ---
const commentsBase = (src: CommentSource) => `/api/${src.kind}/${src.id}/comments`;
export const commentsApi = {
  list: (src: CommentSource, after?: string | null) =>
    apiRequest<CommentsPage>(commentsBase(src), { query: { after: after ?? undefined } }),
  reply: (src: CommentSource, commentId: string, message: string) =>
    apiRequest<{ id: string }>(`${commentsBase(src)}/${commentId}/replies`, { method: 'POST', body: { message } }),
  setHidden: (src: CommentSource, commentId: string, hidden: boolean) =>
    apiRequest<{ id: string; hidden: boolean }>(`${commentsBase(src)}/${commentId}`, { method: 'PATCH', body: { hidden } }),
  remove: (src: CommentSource, commentId: string) =>
    apiRequest<void>(`${commentsBase(src)}/${commentId}`, { method: 'DELETE' }),
};

// --- Medios ---
export const mediaApi = {
  get: (id: string) => apiRequest<{ media: Media }>(`/api/media/${id}`).then((r) => r.media),
  remove: (id: string) => apiRequest<void>(`/api/media/${id}`, { method: 'DELETE' }),
};

// --- Almacenamiento ---
export const storageApi = {
  info: () => apiRequest<StorageInfo>('/api/storage'),
  preview: (olderThanDays: number) =>
    apiRequest<CleanupPreview>('/api/storage/cleanup-preview', { query: { olderThanDays: String(olderThanDays) } }),
  cleanup: (olderThanDays: number, mediaIds: string[]) =>
    apiRequest<CleanupResult>('/api/storage/cleanup', { method: 'POST', body: { olderThanDays, mediaIds } }),
};

export type UploadHandle = { promise: Promise<Media>; abort: () => void };

/**
 * Sube un archivo con XMLHttpRequest para poder informar del progreso (0-100).
 * Campos multipart: `accountId` (cuenta dueña del medio) y `file`.
 */
export function uploadMedia(file: File, onProgress?: (percent: number) => void, accountId?: string): UploadHandle {
  const xhr = new XMLHttpRequest();
  const promise = (async () => {
    const token = await ensureCsrfToken();
    return new Promise<Media>((resolve, reject) => {
      xhr.open('POST', absoluteUrl('/api/media'));
      xhr.withCredentials = true;
      xhr.setRequestHeader('Accept', 'application/json');
      if (token) xhr.setRequestHeader('X-CSRF-Token', token);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));
      };
      xhr.onload = () => {
        let body: unknown;
        try {
          body = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          body = null;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          onProgress?.(100);
          resolve((body as { media: Media }).media);
          return;
        }
        if (xhr.status === 401) notifyUnauthorized();
        const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
        const fallback =
          xhr.status === 413 ? 'El archivo es demasiado grande.' : 'No se ha podido subir el archivo.';
        reject(new ApiError(xhr.status, error?.code ?? `HTTP_${xhr.status}`, error?.message ?? fallback));
      };
      xhr.onerror = () => reject(new ApiError(0, 'NETWORK_ERROR', 'Error de red al subir el archivo.'));
      xhr.onabort = () => reject(new ApiError(0, 'ABORTED', 'Subida cancelada.'));
      const form = new FormData();
      // El servidor liga el medio a la cuenta: solo esa cuenta podrá usarlo en publicaciones.
      if (accountId) form.append('accountId', accountId);
      form.append('file', file);
      xhr.send(form);
    });
  })();
  return { promise, abort: () => xhr.abort() };
}
