import type { Account, CleanupItem, IgComment, InstagramPost, Media, Post, StorageInfo } from '../api/types';

/** Base de datos en memoria para la API simulada (desarrollo y tests). */
export type MockDb = {
  users: { id: string; username: string; password: string }[];
  session: { userId: string } | null;
  csrfToken: string;
  accounts: Account[];
  secrets: Record<string, { appSecret: string; accessToken: string }>;
  media: Media[];
  posts: Post[];
  /** Publicaciones de Instagram ya sincronizadas y las que traería la próxima sincronización. */
  instagramMedia: InstagramPost[];
  instagramRemote: InstagramPost[];
  /** Comentarios por origen: `instagram-media:<id>` o `posts:<id>`. */
  comments: Record<string, IgComment[]>;
  /** Almacenamiento simulado y medios que la limpieza considera candidatos. */
  storage: StorageInfo;
  cleanupItems: CleanupItem[];
  quota: Record<string, { quotaUsage: number; quotaTotal: number }>;
  seq: number;
};

export const MOCK_USER = { username: 'admin', password: 'admin1234' };

function placeholder(color: string, text: string, w = 1080, h = 1080): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="50%" fill="white" font-family="sans-serif" font-size="${Math.round(w / 10)}" text-anchor="middle" dominant-baseline="middle">${text}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const H = 60 * 60 * 1000;
const D = 24 * H;

function igPost(id: string, caption: string, publishedAt: string, color: string): InstagramPost {
  return {
    id,
    source: 'instagram',
    accountId: 'acc_1',
    igMediaId: `${id}_media`,
    type: 'image',
    mediaType: 'IMAGE',
    mediaProductType: 'FEED',
    caption,
    permalink: `https://www.instagram.com/p/${id}/`,
    mediaUrl: placeholder(color, id),
    thumbnailUrl: placeholder(color, id, 200, 200),
    children: [],
    likeCount: 3,
    commentsCount: 1,
    status: 'published',
    publishedAt,
    syncedAt: new Date().toISOString(),
  };
}

export function createSeed(): MockDb {
  const created = iso(-30 * D);
  const accounts: Account[] = [
    {
      id: 'acc_1',
      label: 'Cuenta principal',
      igUserId: '17841400000000001',
      username: 'mi_cuenta',
      profilePictureUrl: placeholder('#7c3aed', 'MC', 200, 200),
      followersCount: 12840,
      appId: '1234567890',
      hasAppSecret: true,
      hasAccessToken: true,
      tokenExpiresAt: iso(45 * D),
      timezone: 'Europe/Madrid',
      apiMode: 'instagram_login',
      status: 'ok',
      lastError: null,
      lastSyncAt: null,
      lastSyncError: null,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: 'acc_2',
      label: 'Tienda',
      igUserId: '17841400000000002',
      username: 'mi_tienda',
      profilePictureUrl: null,
      followersCount: 980,
      appId: '9876543210',
      hasAppSecret: true,
      hasAccessToken: true,
      tokenExpiresAt: iso(3 * D),
      timezone: 'Atlantic/Canary',
      apiMode: 'instagram_login',
      status: 'token_expiring',
      lastError: null,
      lastSyncAt: null,
      lastSyncError: null,
      createdAt: created,
      updatedAt: created,
    },
  ];
  const media: Media[] = [
    ['med_1', '#db2777', 'Foto 1'],
    ['med_2', '#2563eb', 'Foto 2'],
    ['med_3', '#059669', 'Foto 3'],
    ['med_4', '#d97706', 'Foto 4'],
  ].map(([id, color, text]) => ({
    id: id as string,
    accountId: 'acc_1',
    kind: 'image',
    mimeType: 'image/jpeg',
    sizeBytes: 350_000,
    width: 1080,
    height: 1080,
    durationSec: null,
    url: placeholder(color as string, text as string),
    createdAt: created,
    deletedAt: null,
  }));

  const base = {
    accountId: 'acc_1',
    shareToFeed: false,
    coverUrl: null,
    locationId: null,
    altText: null,
    collaborators: [],
    attempts: 0,
    lastError: null,
    igMediaId: null,
    permalink: null,
    publishedAt: null,
    createdAt: created,
    updatedAt: created,
  };
  const posts: Post[] = [
    { ...base, id: 'post_1', type: 'image', caption: 'Atardecer en la playa #viajes #verano', mediaIds: ['med_1'], scheduledAt: iso(1 * D + 2 * H), status: 'scheduled' },
    { ...base, id: 'post_2', type: 'carousel', caption: 'Nuestra selección de la semana 📸', mediaIds: ['med_2', 'med_3'], scheduledAt: iso(3 * D), status: 'scheduled' },
    { ...base, id: 'post_3', type: 'image', caption: 'Borrador sin fecha', mediaIds: ['med_4'], scheduledAt: null, status: 'draft' },
    { ...base, id: 'post_4', type: 'image', caption: 'Publicada ayer #novedades', mediaIds: ['med_1'], scheduledAt: iso(-1 * D), status: 'published', publishedAt: iso(-1 * D), igMediaId: '1790000000001', permalink: 'https://www.instagram.com/p/EJEMPLO1/' },
    { ...base, id: 'post_5', type: 'image', caption: 'Esta falló', mediaIds: ['med_2'], scheduledAt: iso(-2 * D), status: 'failed', attempts: 3, lastError: 'La imagen no tiene una relación de aspecto válida.' },
    { ...base, id: 'post_6', type: 'image', caption: 'Cancelada', mediaIds: ['med_3'], scheduledAt: iso(-3 * D), status: 'cancelled' },
  ];

  return {
    users: [{ id: 'usr_1', username: MOCK_USER.username, password: MOCK_USER.password }],
    session: null,
    csrfToken: 'csrf-mock-token',
    accounts,
    secrets: {
      acc_1: { appSecret: 'secreto-app', accessToken: 'token-largo' },
      acc_2: { appSecret: 'secreto-app-2', accessToken: 'token-largo-2' },
    },
    media,
    posts,
    instagramMedia: [],
    instagramRemote: [
      igPost('ig_1', 'Foto antigua del perfil #recuerdo', iso(-10 * D), '#0ea5e9'),
      igPost('ig_2', 'Otra publicación previa', iso(-20 * D), '#f59e0b'),
    ],
    storage: {
      uploads: { bytes: 4_200_000, files: 12 },
      disk: { totalBytes: 20_000_000_000, freeBytes: 14_000_000_000, freePercent: 70 },
      thresholds: { warnUploadsBytes: 5 * 1024 ** 3, warnDiskFreePercent: 15, criticalDiskFreePercent: 5 },
      level: 'ok',
      reasons: [],
    },
    cleanupItems: [],
    comments: {},
    // La cuota la fija Meta (p. ej. 50/24 h): se devuelve tal cual, nunca se asume 100.
    quota: { acc_1: { quotaUsage: 7, quotaTotal: 50 }, acc_2: { quotaUsage: 0, quotaTotal: 50 } },
    seq: 100,
  };
}

export const db: MockDb = createSeed();

/** Restaura los datos iniciales (útil entre tests). */
export function resetDb(overrides: Partial<MockDb> = {}): void {
  Object.assign(db, createSeed(), overrides);
}

export function nextId(prefix: string): string {
  db.seq += 1;
  return `${prefix}_${db.seq}`;
}
