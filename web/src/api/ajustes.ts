import { useQuery } from '@tanstack/react-query';
import { apiRequest } from './client';

/** Respuesta de GET /api/system/info (solo lectura, sin secretos). */
export type SystemInfo = {
  version: string;
  health: { status: 'ok' | 'error'; database: boolean };
  defaultTimezone: string;
  basePath: string;
  publicBaseUrl: string;
  scheduler: { enabled: boolean; intervalMs: number };
  sync: { intervalMin: number };
  storageThresholds: { warnUploadsGb: number; warnDiskFreePercent: number; criticalDiskFreePercent: number };
  backups: { dir: string; keep: number };
  ffprobeAvailable: boolean;
};

export const systemApi = {
  info: () => apiRequest<SystemInfo>('/api/system/info'),
};

export function useSystemInfo() {
  return useQuery({ queryKey: ['system', 'info'] as const, queryFn: systemApi.info, retry: false, staleTime: 30_000 });
}
