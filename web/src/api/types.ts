// Tipos del contrato de la API (docs/API.md v0.1).

export type User = { id: string; username: string };

export type MeResponse = { user: User; csrfToken: string };

export type AccountStatus = 'unverified' | 'ok' | 'token_expiring' | 'error';

export type ApiMode = 'instagram_login' | 'facebook_login';

export type Account = {
  id: string;
  label: string;
  igUserId: string;
  username: string | null;
  profilePictureUrl: string | null;
  followersCount: number | null;
  appId: string;
  hasAppSecret: boolean;
  hasAccessToken: boolean;
  tokenExpiresAt: string | null;
  timezone: string;
  apiMode: ApiMode;
  status: AccountStatus;
  lastError: string | null;
  /** Última sincronización de publicaciones de Instagram (null = nunca). */
  lastSyncAt: string | null;
  lastSyncError: string | null;
  /** Si es una fecha futura, el programador no publica en la cuenta (rate limit o cuota agotada). */
  pausedUntil?: string | null;
  pauseReason?: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Lo que se perdería al borrar una cuenta (`GET /api/accounts/:id/usage`). */
export type AccountUsage = {
  pendingPosts: number;
  publishedPosts: number;
  totalPosts: number;
  mediaCount: number;
  mediaSizeBytes: number;
  instagramMediaCount: number;
};

export type AccountInput = {
  label: string;
  igUserId: string;
  appId: string;
  appSecret?: string;
  accessToken?: string;
  timezone?: string;
  apiMode?: ApiMode;
};

export type PublishingLimit = { quotaUsage: number; quotaTotal: number };

export type MediaKind = 'image' | 'video';

export type Media = {
  id: string;
  accountId: string | null;
  kind: MediaKind;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  /** URL pública; null si el archivo se eliminó en una limpieza de almacenamiento. */
  url: string | null;
  createdAt: string;
  /** Fecha de eliminación del archivo (la fila se conserva para el historial). */
  deletedAt: string | null;
};

export type StorageLevel = 'ok' | 'warning' | 'critical';

export type StorageInfo = {
  uploads: { bytes: number; files: number };
  disk: { totalBytes: number; freeBytes: number; freePercent: number };
  thresholds: { warnUploadsBytes: number; warnDiskFreePercent: number; criticalDiskFreePercent: number };
  level: StorageLevel;
  reasons: string[];
};

export type CleanupItem = {
  id: string;
  kind: MediaKind;
  filename: string;
  sizeBytes: number;
  createdAt: string;
  reason: 'orphan' | 'old_post';
  referenceAt: string;
};

export type CleanupPreview = {
  olderThanDays: number;
  cutoff: string;
  items: CleanupItem[];
  count: number;
  totalBytes: number;
};

export type CleanupResult = { deleted: number; freedBytes: number; skipped: string[] };

export type PostType = 'image' | 'carousel' | 'reel' | 'story';
export type PostStatus = 'draft' | 'scheduled' | 'publishing' | 'published' | 'failed' | 'cancelled';
export type PostAction = 'draft' | 'schedule' | 'publish_now';

export type Post = {
  id: string;
  /** Creada desde la app. */
  source?: 'app';
  accountId: string;
  type: PostType;
  caption: string;
  mediaIds: string[];
  shareToFeed: boolean;
  coverUrl: string | null;
  locationId: string | null;
  /** Texto alternativo (solo imágenes, máx. 1000 caracteres). */
  altText: string | null;
  /** Usernames de colaboradores sin @ (máx. 3; no en stories). */
  collaborators: string[];
  scheduledAt: string | null;
  status: PostStatus;
  attempts: number;
  lastError: string | null;
  igMediaId: string | null;
  permalink: string | null;
  publishedAt: string | null;
  /** Fecha en que se borró de Instagram desde la app (el estado sigue siendo `published`). */
  deletedOnInstagramAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Publicación que ya existía en el perfil de Instagram (solo lectura). */
export type InstagramPost = {
  id: string;
  source: 'instagram';
  accountId: string;
  igMediaId: string;
  type: PostType;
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

export type SourceFilter = 'app' | 'instagram';

export type SyncResult = {
  fetched: number;
  created: number;
  updated: number;
  linked: number;
  stopped: 'complete' | 'known' | 'limit' | 'rate_limited' | 'error';
  error: string | null;
};

export type PostInput = {
  accountId: string;
  type: PostType;
  caption: string;
  mediaIds: string[];
  shareToFeed?: boolean;
  coverUrl?: string | null;
  locationId?: string | null;
  altText?: string | null;
  collaborators?: string[];
  scheduledAt?: string | null;
  action: PostAction;
};

export type PostFilters = {
  accountId?: string;
  /** Uno o varios estados (el servidor admite una lista separada por comas). */
  status?: PostStatus | PostStatus[];
  from?: string;
  to?: string;
};

export type ValidationDetail = { field: string; message: string };

export type ApiErrorBody = {
  error: { code: string; message: string; details?: ValidationDetail[] };
};

/** Comentario de una publicación de Instagram (con sus respuestas). */
export type IgComment = {
  id: string;
  text: string;
  username: string | null;
  timestamp: string | null;
  likeCount: number | null;
  hidden: boolean;
  replies: IgComment[];
};

export type CommentsPage = { comments: IgComment[]; nextAfter: string | null };

/** De dónde cuelgan los comentarios: una publicación sincronizada o un post publicado desde la app. */
export type CommentSource = { kind: 'instagram-media' | 'posts'; id: string };

export type DeleteOnInstagramResult = {
  deleted: true;
  igMediaId: string;
  via: 'DELETE' | 'POST';
  alreadyGone: boolean;
  postIds: string[];
};
