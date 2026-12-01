import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { getStorageInfo, previewCleanup, runCleanup } from '../services/storage.js';
import { parse } from './util.js';

const days = z.coerce.number().int().min(1, 'Mínimo 1 día').max(3650, 'Máximo 3650 días');

const previewQuery = z.object({ olderThanDays: days });
const cleanupBody = z.object({
  olderThanDays: days,
  mediaIds: z.array(z.string().min(1)).min(1, 'Selecciona al menos un medio').max(5000),
});

export async function storageRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/storage', async () => getStorageInfo(ctx));

  app.get('/api/storage/cleanup-preview', async (request) => {
    const { olderThanDays } = parse(previewQuery, request.query);
    return previewCleanup(ctx, olderThanDays);
  });

  app.post('/api/storage/cleanup', async (request) => {
    const { olderThanDays, mediaIds } = parse(cleanupBody, request.body);
    return runCleanup(ctx, olderThanDays, mediaIds);
  });
}
