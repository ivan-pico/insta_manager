import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { AppError, conflict, notFound } from '../errors.js';
import { API_MODES, toAccountDto, type AccountRow, type ApiMode } from '../repos/accounts.js';
import { AccountsService } from '../services/accounts.js';
import { SyncService, syncHttpError } from '../services/sync.js';
import { parse } from './util.js';

const timezone = z.string().refine(
  (tz) => {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  },
  { message: 'Zona horaria IANA no válida' },
);

const fields = {
  label: z.string().trim().min(1, 'Obligatorio').max(100, 'Máximo 100 caracteres'),
  igUserId: z.string().trim().regex(/^\d{1,30}$/, 'El ID de Instagram debe ser numérico'),
  appId: z.string().trim().min(1, 'Obligatorio').max(100),
  appSecret: z.string().max(500),
  accessToken: z.string().max(2000),
  timezone,
  apiMode: z.enum(API_MODES as [ApiMode, ...ApiMode[]], {
    message: 'Modo no válido (instagram_login o facebook_login)',
  }),
};

const createSchema = z.object({
  label: fields.label,
  igUserId: fields.igUserId,
  appId: fields.appId,
  appSecret: fields.appSecret.optional(),
  accessToken: fields.accessToken.trim().min(1, 'Obligatorio'),
  timezone: fields.timezone.optional(),
  apiMode: fields.apiMode.optional(),
});

const updateSchema = z.object({
  label: fields.label.optional(),
  igUserId: fields.igUserId.optional(),
  appId: fields.appId.optional(),
  appSecret: fields.appSecret.optional().nullable(),
  accessToken: fields.accessToken.optional().nullable(),
  timezone: fields.timezone.optional(),
  apiMode: fields.apiMode.optional(),
});

const idParams = z.object({ id: z.string().min(1) });

const duplicateError = (other: AccountRow) =>
  new AppError(
    409,
    'ACCOUNT_DUPLICATE',
    `Ya existe una cuenta con ese ID de Instagram («${other.label}»). Una misma cuenta de Instagram solo puede darse de alta una vez.`,
    [{ field: 'igUserId', message: `Ya está en uso por la cuenta «${other.label}»` }],
  );

export async function accountRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const service = new AccountsService(ctx);
  const sync = new SyncService(ctx);
  const dto = (row: AccountRow) => ({ account: toAccountDto(row) });

  app.get('/api/accounts', async () => ({ accounts: ctx.accounts.list().map(toAccountDto) }));

  app.post('/api/accounts', async (request, reply) => {
    const body = parse(createSchema, request.body);
    const other = ctx.accounts.findByIgUserId(body.igUserId);
    if (other) throw duplicateError(other);
    const row = ctx.accounts.create({
      label: body.label,
      ig_user_id: body.igUserId,
      api_mode: body.apiMode ?? 'facebook_login',
      app_id: body.appId,
      app_secret_enc: body.appSecret ? ctx.box.encrypt(body.appSecret) : null,
      access_token_enc: ctx.box.encrypt(body.accessToken),
      timezone: body.timezone ?? ctx.config.DEFAULT_TIMEZONE,
    });
    return reply.status(201).send(dto(row));
  });

  app.get('/api/accounts/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    return dto(service.getOr404(id));
  });

  app.patch('/api/accounts/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const body = parse(updateSchema, request.body);
    const current = service.getOr404(id);
    if (body.igUserId !== undefined && body.igUserId !== current.ig_user_id) {
      const other = ctx.accounts.findByIgUserId(body.igUserId, id);
      if (other) throw duplicateError(other);
    }
    const now = ctx.now().toISOString();
    const newToken = body.accessToken?.trim() ? body.accessToken.trim() : null;
    const newSecret = body.appSecret ? body.appSecret : null;
    const identityChanged =
      (body.igUserId !== undefined && body.igUserId !== current.ig_user_id) ||
      (body.apiMode !== undefined && body.apiMode !== current.api_mode) ||
      newToken !== null;
    const row = ctx.accounts.update(id, {
      label: body.label,
      ig_user_id: body.igUserId,
      api_mode: body.apiMode,
      app_id: body.appId,
      timezone: body.timezone,
      // Secretos vacíos = no cambiar.
      ...(newSecret ? { app_secret_enc: ctx.box.encrypt(newSecret) } : {}),
      ...(newToken
        ? { access_token_enc: ctx.box.encrypt(newToken), token_expires_at: null, token_updated_at: now }
        : {}),
      ...(identityChanged ? { status: 'unverified' as const, last_error: null } : {}),
    });
    return dto(row!);
  });

  app.delete('/api/accounts/:id', async (request, reply) => {
    const { id } = parse(idParams, request.params);
    if (!ctx.accounts.get(id)) throw notFound('Cuenta');
    if (ctx.posts.countByAccountAndStatus(id, 'publishing') > 0) {
      throw conflict('ACCOUNT_BUSY', 'La cuenta tiene una publicación en curso; espera a que termine');
    }
    // Se borran también sus medios (los de publicaciones pendientes caen con ellas): no quedan
    // archivos huérfanos que otra cuenta pueda reutilizar.
    const uploadsDir = path.resolve(ctx.config.UPLOADS_DIR);
    const mediaRows = ctx.media.forAccountDeletion(id);
    ctx.db.transaction(() => {
      ctx.accounts.delete(id);
      for (const m of mediaRows) ctx.media.delete(m.id);
    })();
    for (const m of mediaRows) await rm(path.join(uploadsDir, m.filename), { force: true });
    request.log.info({ accountId: id, mediaDeleted: mediaRows.length }, 'Cuenta borrada');
    return reply.status(204).send();
  });

  // Qué se perdería al borrar la cuenta (la web lo muestra en la confirmación).
  app.get('/api/accounts/:id/usage', async (request) => {
    const { id } = parse(idParams, request.params);
    service.getOr404(id);
    const posts = ctx.posts.usageByAccount(id);
    const media = ctx.media.forAccountDeletion(id).filter((m) => !m.deleted_at);
    return {
      pendingPosts: posts.pending,
      publishedPosts: posts.published,
      totalPosts: posts.total,
      mediaCount: media.length,
      mediaSizeBytes: media.reduce((n, m) => n + m.size_bytes, 0),
      instagramMediaCount: ctx.instagramMedia.count(id),
    };
  });

  app.post('/api/accounts/:id/verify', async (request) => {
    const { id } = parse(idParams, request.params);
    return dto(await service.verify(id));
  });

  app.post('/api/accounts/:id/refresh-token', async (request) => {
    const { id } = parse(idParams, request.params);
    return dto(await service.refreshToken(id));
  });

  // Trae las publicaciones existentes del perfil de Instagram (solo lectura).
  app.post('/api/accounts/:id/sync-media', async (request) => {
    const { id } = parse(idParams, request.params);
    const result = await sync.syncAccount(id);
    const failure = syncHttpError(result);
    if (failure) throw failure;
    return { account: toAccountDto(service.getOr404(id)), sync: result };
  });

  app.get('/api/accounts/:id/publishing-limit', async (request) => {
    const { id } = parse(idParams, request.params);
    return service.publishingLimit(id);
  });
}
