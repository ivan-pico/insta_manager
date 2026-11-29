import { existsSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { ZodError } from 'zod';
import { ensureAdminUser, loadSession, requireAuth } from './auth.js';
import type { Config } from './config.js';
import { createContext, type AppContext, type ContextOverrides } from './context.js';
import { openDatabase, runMigrations, type DB } from './db/index.js';
import { AppError } from './errors.js';
import { accountRoutes } from './routes/accounts.js';
import { authRoutes } from './routes/auth.js';
import { mediaRoutes } from './routes/media.js';
import { postRoutes } from './routes/posts.js';
import { zodIssuesToDetails } from './routes/util.js';
import { Scheduler, type SchedulerOptions } from './scheduler/index.js';
import { LIMITS } from './validation/rules.js';

export const VERSION: string = (
  JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8')) as { version: string }
).version;

export type BuildOptions = ContextOverrides & {
  db?: DB;
  logger?: FastifyServerOptions['logger'];
  scheduler?: SchedulerOptions;
};

export type BuiltApp = { app: FastifyInstance; ctx: AppContext; scheduler: Scheduler };

/** Carpeta del build de web/ que se sirve como SPA (si existe index.html). */
function resolveWebDist(config: Config): string | null {
  const dir = config.WEB_DIST_DIR
    ? path.resolve(config.WEB_DIST_DIR)
    : config.NODE_ENV === 'production'
      ? path.resolve(import.meta.dirname, '../../web/dist')
      : null;
  return dir && existsSync(path.join(dir, 'index.html')) ? dir : null;
}

export async function buildApp(config: Config, opts: BuildOptions = {}): Promise<BuiltApp> {
  const app = Fastify({
    logger: opts.logger ?? {
      level: config.LOG_LEVEL,
      // Nunca registrar cookies ni cabeceras de autenticación.
      redact: ['req.headers.cookie', 'req.headers["x-csrf-token"]', 'res.headers["set-cookie"]'],
    },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  });

  const db = opts.db ?? openDatabase(config.DATABASE_PATH);
  runMigrations(db);
  await mkdir(path.resolve(config.UPLOADS_DIR), { recursive: true });

  const ctx = createContext(config, db, app.log, opts);
  const scheduler = new Scheduler(ctx, { intervalMs: config.SCHEDULER_INTERVAL_MS, ...opts.scheduler });
  await ensureAdminUser(ctx);

  app.decorateRequest('user', null);
  app.decorateRequest('session', null);
  app.decorateRequest('sessionToken', null);

  await app.register(fastifyCookie, { secret: config.SESSION_SECRET });
  await app.register(fastifyRateLimit, { global: false });
  await app.register(fastifyMultipart, { limits: { fileSize: LIMITS.uploadMaxBytes, files: 1, fields: 10 } });
  // Solo para reply.sendFile: las rutas de archivos se declaran a mano.
  await app.register(fastifyStatic, { root: path.resolve(config.UPLOADS_DIR), serve: false });

  app.addHook('onRequest', async (request) => {
    loadSession(ctx, request);
  });
  app.addHook('preHandler', async (request, reply) => {
    requireAuth(request, reply);
  });
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
    return payload;
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({
        error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
      });
    }
    if (err instanceof ZodError) {
      return reply
        .status(422)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Datos no válidos', details: zodIssuesToDetails(err) } });
    }
    const e = err as { code?: string; statusCode?: number; message?: string };
    if (e.code === 'FST_REQ_FILE_TOO_LARGE' || e.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || e.statusCode === 413) {
      return reply.status(413).send({ error: { code: 'FILE_TOO_LARGE', message: 'El archivo o la petición es demasiado grande' } });
    }
    if (e.statusCode === 429) {
      return reply
        .status(429)
        .send({ error: { code: 'TOO_MANY_ATTEMPTS', message: 'Demasiadas peticiones. Prueba de nuevo más tarde.' } });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.status(e.statusCode).send({
        error: { code: 'BAD_REQUEST', message: `Petición no válida: ${e.message ?? 'formato incorrecto'}` },
      });
    }
    request.log.error({ err }, 'Error no controlado');
    return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' } });
  });

  app.get('/api/health', { config: { public: true } }, async () => ({ status: 'ok', version: VERSION }));

  await authRoutes(app, ctx);
  await accountRoutes(app, ctx);
  await mediaRoutes(app, ctx);
  await postRoutes(app, ctx, scheduler);

  const webDist = resolveWebDist(config);
  if (webDist) {
    await app.register(fastifyStatic, { root: webDist, prefix: '/', decorateReply: false, wildcard: true });
    app.log.info({ webDist }, 'Sirviendo la interfaz web');
  }

  app.setNotFoundHandler((request, reply) => {
    const url = request.url;
    const isApi = url === '/api' || url.startsWith('/api/') || url.startsWith('/media/');
    if (webDist && !isApi && (request.method === 'GET' || request.method === 'HEAD')) {
      // Fallback SPA: cualquier ruta del cliente devuelve index.html.
      return reply.type('text/html').sendFile('index.html', webDist);
    }
    return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Ruta no encontrada' } });
  });

  app.addHook('onClose', async () => {
    await scheduler.stop();
    if (!opts.db) db.close();
  });

  return { app, ctx, scheduler };
}
