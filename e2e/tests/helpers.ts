import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { media } from '../global-setup';

export const ADMIN = { username: 'admin', password: 'e2e-password-123' };
export const SIM_URL = `http://127.0.0.1:${process.env.E2E_SIM_PORT ?? 3101}`;
export const TZ = 'Europe/Madrid';

export const files = {
  image: media('image-square.jpg'),
  image2: media('image-square-2.jpg'),
  image3: media('image-square-3.jpg'),
  story: media('image-story.jpg'),
  wide: media('image-wide-invalid.jpg'),
  reel: media('video-reel.mp4'),
  short: media('video-short.mp4'),
  long: media('video-long.mp4'),
};

// ---------------------------------------------------------------- Simulador de Instagram

export type SimRule = {
  op: 'profile' | 'refresh' | 'limit' | 'create_container' | 'container_status' | 'media_publish' | 'permalink' | 'list_media' | 'delete_media' | 'list_comments' | 'comment_write';
  match?: Record<string, string>;
  times?: number;
  http?: number;
  error?: { message: string; code?: number; error_subcode?: number; is_transient?: boolean };
  statusCode?: string;
  detail?: string;
};

export type SimComment = {
  id: string;
  text: string;
  username: string;
  hidden: boolean;
  replies?: { data: SimComment[] };
};

export type SimState = {
  containers: { id: string; params: Record<string, string>; status: string }[];
  published: {
    id: string;
    permalink: string;
    params: Record<string, string>;
    children: Record<string, string>[];
  }[];
  requests: { method: string; path: string; token: string; params: Record<string, string> }[];
  /** Borrados aceptados por el simulador (publicaciones y comentarios) y el método HTTP usado. */
  deleted: { id: string; kind: 'media' | 'comment'; method: string }[];
  comments: Record<string, SimComment[]>;
  quotaUsage: number;
  refreshes: number;
};

export const sim = {
  async reset() {
    await fetch(`${SIM_URL}/__sim/reset`, { method: 'POST' });
  },
  async rules(...rules: SimRule[]) {
    await fetch(`${SIM_URL}/__sim/rules`, { method: 'POST', body: JSON.stringify({ rules }) });
  },
  /** Siembra publicaciones previas en el perfil simulado de una cuenta (más recientes primero). */
  async seedProfile(igUserId: string, items: { caption: string; media_type?: string; media_product_type?: string; daysAgo?: number; children?: number }[]) {
    await fetch(`${SIM_URL}/__sim/profile-media`, { method: 'POST', body: JSON.stringify({ igUserId, items }) });
  },
  /** Siembra comentarios (con respuestas opcionales) en una publicación del perfil simulado. */
  async seedComments(mediaId: string, items: { text: string; username?: string; hidden?: boolean; replies?: { text: string; username?: string }[] }[]) {
    await fetch(`${SIM_URL}/__sim/comments`, { method: 'POST', body: JSON.stringify({ mediaId, items }) });
  },
  /** Adelanta el reloj del servidor (offset absoluto respecto al reloj real). */
  async clock(offsetMs: number) {
    await fetch(`${SIM_URL}/__sim/clock`, { method: 'POST', body: JSON.stringify({ offsetMs }) });
  },
  async state(): Promise<SimState> {
    return (await fetch(`${SIM_URL}/__sim/state`)).json() as Promise<SimState>;
  },
};

// ---------------------------------------------------------------- API interna (con la sesión del navegador)

let seq = 0;
export const uniqueId = () => `${Date.now().toString().slice(-8)}${String(++seq).padStart(3, '0')}`;

export type ApiAccount = { id: string; igUserId: string; username: string | null; label: string; [k: string]: unknown };

export async function csrf(request: APIRequestContext): Promise<string> {
  const res = await request.get('/api/auth/me');
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { csrfToken: string }).csrfToken;
}

export async function apiSend<T = unknown>(
  request: APIRequestContext,
  method: 'POST' | 'PATCH' | 'DELETE',
  url: string,
  data?: unknown,
): Promise<{ status: number; body: T }> {
  const res = await request.fetch(url, {
    method,
    data,
    headers: { 'X-CSRF-Token': await csrf(request) },
  });
  const text = await res.text();
  return { status: res.status(), body: (text ? JSON.parse(text) : undefined) as T };
}

export type TestAccount = ApiAccount & { token: string; igUsername: string };

/** Crea una cuenta por API con un token que el simulador acepta. */
export async function createAccount(
  request: APIRequestContext,
  opts: { apiMode?: 'instagram_login' | 'facebook_login'; tokenKind?: 'igt' | 'fbt' | 'igx'; verify?: boolean; label?: string; timezone?: string } = {},
): Promise<TestAccount> {
  const apiMode = opts.apiMode ?? 'instagram_login';
  const kind = opts.tokenKind ?? (apiMode === 'instagram_login' ? 'igt' : 'fbt');
  const igUserId = `17841${uniqueId()}`;
  const igUsername = `e2e_${uniqueId()}`;
  const token = `${kind}_${igUserId}_${igUsername}`;
  const { status, body } = await apiSend<{ account: ApiAccount }>(request, 'POST', '/api/accounts', {
    label: opts.label ?? `Cuenta ${igUsername}`,
    igUserId,
    appId: '123456789',
    appSecret: 'secreto-de-la-app-e2e',
    accessToken: token,
    apiMode,
    timezone: opts.timezone ?? TZ,
  });
  expect(status).toBe(201);
  if (opts.verify !== false) {
    const v = await apiSend(request, 'POST', `/api/accounts/${body.account.id}/verify`);
    expect(v.status).toBe(200);
  }
  return { ...body.account, token, igUsername };
}

export type ApiPost = {
  id: string;
  status: string;
  type: string;
  attempts: number;
  lastError: string | null;
  permalink: string | null;
  scheduledAt: string | null;
  publishedAt: string | null;
  igMediaId?: string | null;
  deletedOnInstagramAt?: string | null;
  altText: string | null;
  collaborators: string[];
  caption: string;
  mediaIds: string[];
};

export async function getPost(request: APIRequestContext, id: string): Promise<ApiPost> {
  const res = await request.get(`/api/posts/${id}`);
  expect(res.ok()).toBeTruthy();
  return ((await res.json()) as { post: ApiPost }).post;
}

export async function waitForStatus(request: APIRequestContext, id: string, status: string | string[], timeout = 30_000) {
  const wanted = Array.isArray(status) ? status : [status];
  await expect
    .poll(async () => wanted.includes((await getPost(request, id)).status), { timeout, intervals: [250, 500, 1000], message: `la publicación no llegó a ${wanted.join(' o ')}` })
    .toBe(true);
  return getPost(request, id);
}

/** Sube un archivo por API (multipart) y devuelve el medio. */
export async function uploadMediaApi(request: APIRequestContext, file: string, accountId?: string) {
  const { readFileSync } = await import('node:fs');
  const path = await import('node:path');
  const res = await request.post('/api/media', {
    headers: { 'X-CSRF-Token': await csrf(request) },
    multipart: {
      file: { name: path.basename(file), mimeType: file.endsWith('.mp4') ? 'video/mp4' : 'image/jpeg', buffer: readFileSync(file) },
      ...(accountId ? { accountId } : {}),
    },
  });
  return { status: res.status(), body: (await res.json()) as { media: { id: string; [k: string]: unknown }; error?: { code: string } } };
}

// ---------------------------------------------------------------- Fechas (zona de la cuenta: Europe/Madrid)

/** Fecha y hora "de pared" en una zona (Madrid por defecto): { date: 'yyyy-MM-dd', time: 'HH:mm' }. */
export function madridParts(d: Date, timeZone: string = TZ): { date: string; time: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export const inMinutes = (min: number) => new Date(Date.now() + min * 60_000);
export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);

// ---------------------------------------------------------------- Interfaz

/** Selecciona la cuenta activa antes de cargar la aplicación. */
export async function useAccount(page: Page, accountId: string) {
  await page.addInitScript((id) => {
    try {
      localStorage.setItem('im.activeAccountId', id);
    } catch {
      /* sin almacenamiento */
    }
  }, accountId);
}

/** Sube archivos en el editor y espera a que terminen. */
export async function attach(page: Page, paths: string | string[]) {
  const list = Array.isArray(paths) ? paths : [paths];
  const before = await page.getByTestId(/^media-item-/).count();
  await page.getByTestId('media-input').setInputFiles(list);
  await expect(page.getByTestId(/^media-item-/)).toHaveCount(before + list.length);
  await expect(page.getByTestId(/^media-progress-/)).toHaveCount(0, { timeout: 30_000 });
}

export async function fillSchedule(page: Page, when: Date, timeZone: string = TZ) {
  const { date, time } = madridParts(when, timeZone);
  await page.getByTestId('editor-date').fill(date);
  await page.getByTestId('editor-time').fill(time);
}

export async function confirmPublishNow(page: Page) {
  await page.getByTestId('editor-publish-now').click();
  await page.getByTestId('publish-confirm-dialog').getByTestId('confirm-accept').click();
}

/** Id de publicación a partir de la fila más reciente de la tabla (data-testid="post-row-<id>"). */
export async function lastPostId(request: APIRequestContext, accountId: string): Promise<string> {
  const res = await request.get(`/api/posts?accountId=${accountId}`);
  const { posts } = (await res.json()) as { posts: ApiPost[] };
  expect(posts.length).toBeGreaterThan(0);
  return posts[0]!.id;
}
