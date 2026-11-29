import type { AccountStatus, PostStatus, PostType } from '../api/types';

export const POST_STATUS_LABEL: Record<PostStatus, string> = {
  draft: 'Borrador',
  scheduled: 'Programada',
  publishing: 'Publicando',
  published: 'Publicada',
  failed: 'Fallida',
  cancelled: 'Cancelada',
};

export const POST_STATUSES: PostStatus[] = ['draft', 'scheduled', 'publishing', 'published', 'failed', 'cancelled'];

export const POST_TYPE_LABEL: Record<PostType, string> = {
  image: 'Imagen',
  carousel: 'Carrusel',
  reel: 'Reel',
  story: 'Story',
};

export const ACCOUNT_STATUS_LABEL: Record<AccountStatus, string> = {
  unverified: 'Sin verificar',
  ok: 'Conectada',
  token_expiring: 'Token a punto de caducar',
  error: 'Error',
};

export const EDITABLE_STATUSES: PostStatus[] = ['draft', 'scheduled', 'failed'];

export function formatNumber(n: number | null | undefined): string {
  if (n == null) return '—';
  return new Intl.NumberFormat('es-ES').format(n);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
