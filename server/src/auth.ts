import argon2 from 'argon2';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppContext } from './context.js';
import { ConfigError } from './config.js';
import { safeEqual } from './crypto.js';
import { AppError } from './errors.js';
import type { SessionRow, UserRow } from './repos/users.js';

export const SESSION_COOKIE = 'im_session';
export const CSRF_HEADER = 'x-csrf-token';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

declare module 'fastify' {
  interface FastifyRequest {
    user: UserRow | null;
    session: SessionRow | null;
    /** Token en claro de la cookie (para cerrar sesión). */
    sessionToken: string | null;
  }
  interface FastifyContextConfig {
    /** Ruta accesible sin sesión. */
    public?: boolean;
  }
}

export const hashPassword = (password: string) => argon2.hash(password, { type: argon2.argon2id });

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

/** Crea el usuario administrador inicial si la tabla de usuarios está vacía. */
export async function ensureAdminUser(ctx: AppContext): Promise<void> {
  if (ctx.users.count() > 0) return;
  const { ADMIN_USERNAME, ADMIN_PASSWORD } = ctx.config;
  if (!ADMIN_PASSWORD) {
    throw new ConfigError(['ADMIN_PASSWORD: obligatoria para crear el usuario inicial (la base de datos está vacía)']);
  }
  ctx.users.create(ADMIN_USERNAME, await hashPassword(ADMIN_PASSWORD));
  ctx.logger.info({ username: ADMIN_USERNAME }, 'Usuario administrador inicial creado');
}

/** Carga la sesión desde la cookie firmada (si la hay). */
export function loadSession(ctx: AppContext, request: FastifyRequest): void {
  request.user = null;
  request.session = null;
  request.sessionToken = null;
  const raw = request.cookies[SESSION_COOKIE];
  if (!raw) return;
  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid || !unsigned.value) return;
  const session = ctx.sessions.findValid(unsigned.value);
  if (!session) return;
  const user = ctx.users.findById(session.user_id);
  if (!user) return;
  request.user = user;
  request.session = session;
  request.sessionToken = unsigned.value;
}

/** ¿La URL pertenece a la API (`<BASE_PATH>/api`)? */
export function isApiUrl(url: string, basePath = ''): boolean {
  const pathname = url.split('?')[0] ?? url;
  const api = `${basePath}/api`;
  return pathname === api || pathname.startsWith(`${api}/`);
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Exige sesión en /api (salvo rutas públicas) y token CSRF en métodos que modifican datos. */
export function requireAuth(request: FastifyRequest, _reply: FastifyReply, basePath = ''): void {
  if (!isApiUrl(request.url, basePath)) return;
  if (request.routeOptions.config?.public) return;
  if (!request.user || !request.session) {
    throw new AppError(401, 'UNAUTHORIZED', 'Debes iniciar sesión');
  }
  if (!SAFE_METHODS.has(request.method)) {
    const header = request.headers[CSRF_HEADER];
    const token = Array.isArray(header) ? header[0] : header;
    if (!token || !safeEqual(token, request.session.csrf_token)) {
      throw new AppError(403, 'CSRF_INVALID', 'Token CSRF ausente o no válido');
    }
  }
}
