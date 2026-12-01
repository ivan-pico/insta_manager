import { existsSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import { ZodError } from 'zod';
import { ensureAdminUser, loadSession, requireAuth } from './auth.js';
import type { Config } from './config.js';
import { createContext, type AppContext, type ContextOverrides } from './context.js';
import { openDatabase, runMigrations, type DB } from './db/index.js';
import { AppError } from './errors.js';
import { configureSharp } from './media/queue.js';
import { accountRoutes } from './routes/accounts.js';
import { authRoutes } from './routes/auth.js';
import { instagramContentRoutes } from './routes/instagram-content.js';
import { mediaRoutes } from './routes/media.js';
import { postRoutes } from './routes/posts.js';
import { storageRoutes } from './routes/storage.js';
import { systemRoutes } from './routes/system.js';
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

/**
 * Adapta el index.html compilado (con base "/") a la subruta configurada en tiempo de ejecución:
 * antepone BASE_PATH a las rutas absolutas de los recursos e inyecta `window.__BASE_PATH__`
 * para que el router y el cliente de la API sepan dónde viven. Así no hay que recompilar por entorno.
 */
export function renderIndexHtml(html: string, basePath: string): string {
  const rewritten = basePath
    ? html.replace(/(\s(?:src|href)=")\/(?!\/)/g, `$1${basePath}/`)
    : html;
  const script = `<script>window.__BASE_PATH__=${JSON.stringify(basePath)};</script>`;
  return rewritten.replace('<head>', `<head>\n    ${script}`);
}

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

  configureSharp({ concurrency: config.SHARP_CONCURRENCY, cache: config.SHARP_CACHE });

  const db = opts.db ?? openDatabase(config.DATABASE_PATH);
  runMigrations(db, undefined, app.log);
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
    requireAuth(request, reply, config.BASE_PATH);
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

  const base = config.BASE_PATH;
  const webDist = resolveWebDist(config);
  const indexHtml = webDist ? renderIndexHtml(readFileSync(path.join(webDist, 'index.html'), 'utf8'), base) : null;

  // Todo cuelga de BASE_PATH ('' = raíz): /api, /media y la interfaz web.
  await app.register(
    async (scope) => {
      scope.get('/api/health', { config: { public: true } }, async () => ({ status: 'ok', version: VERSION }));

      await authRoutes(scope, ctx);
      await accountRoutes(scope, ctx);
      await mediaRoutes(scope, ctx);
      await storageRoutes(scope, ctx);
      await systemRoutes(scope, ctx);
      await postRoutes(scope, ctx, scheduler);
      await instagramContentRoutes(scope, ctx);

      if (webDist && indexHtml) {
        const sendIndex = (_request: FastifyRequest, reply: FastifyReply) =>
          reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(indexHtml);
        scope.get('/', sendIndex);
        scope.get('/index.html', sendIndex);
        await scope.register(fastifyStatic, {
          root: webDist,
          prefix: '/',
          index: false,
          decorateReply: false,
          wildcard: true,
        });
        app.log.info({ webDist, basePath: base || '/' }, 'Sirviendo la interfaz web');
      }
    },
    { prefix: base },
  );

  app.setNotFoundHandler((request, reply) => {
    const pathname = request.url.split('?')[0] ?? request.url;
    const inApp = base === '' || pathname === base || pathname.startsWith(`${base}/`);
    const rest = inApp ? pathname.slice(base.length) : '';
    const isApi = rest === '/api' || rest.startsWith('/api/') || rest.startsWith('/media/');
    if (indexHtml && inApp && !isApi && (request.method === 'GET' || request.method === 'HEAD')) {
      // Fallback SPA: cualquier ruta del cliente devuelve index.html.
      return reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-cache').send(indexHtml);
    }
    return reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Ruta no encontrada' } });
  });

  app.addHook('onClose', async () => {
    await scheduler.stop();
    if (!opts.db) db.close();
  });

  return { app, ctx, scheduler };
}
