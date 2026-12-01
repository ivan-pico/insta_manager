import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  hashPassword,
  verifyPassword,
} from '../auth.js';
import type { AppContext } from '../context.js';
import { randomToken } from '../crypto.js';
import { AppError } from '../errors.js';
import { parse } from './util.js';

const loginSchema = z.object({
  username: z.string().min(1, 'Obligatorio').max(200),
  password: z.string().min(1, 'Obligatorio').max(1000),
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1, 'Obligatorio'),
  newPassword: z.string().min(8, 'La nueva contraseña debe tener al menos 8 caracteres').max(1000),
});

/** Hash fijo para igualar tiempos cuando el usuario no existe. */
let dummyHash: Promise<string> | null = null;

export async function authRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // La cookie solo viaja bajo la subruta de la aplicación (o en toda la raíz si no hay).
  const cookiePath = ctx.config.BASE_PATH || '/';
  const cookieOptions = {
    path: cookiePath,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: ctx.config.COOKIE_SECURE,
    signed: true,
  };

  app.post(
    '/api/auth/login',
    {
      config: {
        public: true,
        rateLimit: {
          max: 5,
          timeWindow: 15 * 60 * 1000,
          keyGenerator: (req) => req.ip,
          errorResponseBuilder: () =>
            new AppError(429, 'TOO_MANY_ATTEMPTS', 'Demasiados intentos de inicio de sesión. Prueba de nuevo en 15 minutos.'),
        },
      },
    },
    async (request, reply) => {
      const { username, password } = parse(loginSchema, request.body);
      const user = ctx.users.findByUsername(username);
      if (!user) {
        dummyHash ??= hashPassword('contraseña-ficticia-para-igualar-tiempos');
        await verifyPassword(await dummyHash, password);
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Usuario o contraseña incorrectos');
      }
      if (!(await verifyPassword(user.password_hash, password))) {
        throw new AppError(401, 'INVALID_CREDENTIALS', 'Usuario o contraseña incorrectos');
      }
      ctx.sessions.purgeExpired();
      const token = randomToken();
      ctx.sessions.create(user.id, token, randomToken(), SESSION_TTL_MS);
      reply.setCookie(SESSION_COOKIE, token, { ...cookieOptions, maxAge: Math.floor(SESSION_TTL_MS / 1000) });
      return { user: { id: user.id, username: user.username } };
    },
  );

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.sessionToken) ctx.sessions.delete(request.sessionToken);
    reply.clearCookie(SESSION_COOKIE, { path: cookiePath });
    return reply.status(204).send();
  });

  app.get('/api/auth/me', async (request) => {
    const user = request.user!;
    return { user: { id: user.id, username: user.username }, csrfToken: request.session!.csrf_token };
  });

  app.post('/api/auth/password', async (request, reply) => {
    const { currentPassword, newPassword } = parse(passwordSchema, request.body);
    const user = request.user!;
    if (!(await verifyPassword(user.password_hash, currentPassword))) {
      throw new AppError(422, 'VALIDATION_ERROR', 'La contraseña actual no es correcta', [
        { field: 'currentPassword', message: 'La contraseña actual no es correcta' },
      ]);
    }
    ctx.users.updatePassword(user.id, await hashPassword(newPassword));
    // Cierra el resto de sesiones del usuario.
    ctx.sessions.deleteForUserExcept(user.id, request.session!.id);
    return reply.status(204).send();
  });
}
