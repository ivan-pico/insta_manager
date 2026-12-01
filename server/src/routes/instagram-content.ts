import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { AppError } from '../errors.js';
import { toPostDto } from '../repos/posts.js';
import { DELETE_CONFIRM, InstagramContentService, type CommentTarget } from '../services/instagram-content.js';
import { parse } from './util.js';

const idParams = z.object({ id: z.string().min(1) });
const commentParams = z.object({
  id: z.string().min(1),
  commentId: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/, 'ID de comentario no válido'),
});

/** Cuerpo obligatorio de los borrados en Instagram: protege contra borrados accidentales. */
const confirmSchema = z.object({ confirm: z.unknown().optional() });

function requireConfirm(body: unknown): void {
  const { confirm } = parse(confirmSchema, body);
  if (confirm !== DELETE_CONFIRM) {
    throw new AppError(
      422,
      'CONFIRMATION_REQUIRED',
      `Borrar de Instagram es irreversible: envía { "confirm": "${DELETE_CONFIRM}" } en el cuerpo para confirmarlo`,
      [{ field: 'confirm', message: `Debe ser exactamente «${DELETE_CONFIRM}»` }],
    );
  }
}

const listQuery = z.object({
  after: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});
const replyBody = z.object({
  message: z.string().trim().min(1, 'Escribe la respuesta').max(2200, 'Máximo 2200 caracteres'),
});
const hideBody = z.object({ hidden: z.boolean({ message: 'Indica hidden: true o false' }) });

export async function instagramContentRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const service = new InstagramContentService(ctx);

  // ---- Borrar publicaciones de Instagram (solo cuentas con Facebook Login)

  app.delete('/api/instagram-media/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    requireConfirm(request.body);
    return service.deleteInstagramMedia(id);
  });

  app.post('/api/posts/:id/delete-on-instagram', async (request) => {
    const { id } = parse(idParams, request.params);
    requireConfirm(request.body);
    const { post, result } = await service.deletePostOnInstagram(id);
    return { post: toPostDto(post), ...result };
  });

  // ---- Comentarios: la misma API cuelga de una publicación sincronizada y de un post de la app

  const register = (prefix: string, resolve: (id: string) => CommentTarget) => {
    app.get(`${prefix}/:id/comments`, async (request) => {
      const { id } = parse(idParams, request.params);
      const q = parse(listQuery, request.query);
      return service.list(resolve(id), { after: q.after, limit: q.limit });
    });

    app.post(`${prefix}/:id/comments/:commentId/replies`, async (request, reply) => {
      const { id, commentId } = parse(commentParams, request.params);
      const { message } = parse(replyBody, request.body);
      const created = await service.reply(resolve(id), commentId, message);
      return reply.status(201).send(created);
    });

    app.patch(`${prefix}/:id/comments/:commentId`, async (request) => {
      const { id, commentId } = parse(commentParams, request.params);
      const { hidden } = parse(hideBody, request.body);
      await service.setHidden(resolve(id), commentId, hidden);
      return { id: commentId, hidden };
    });

    app.delete(`${prefix}/:id/comments/:commentId`, async (request, reply) => {
      const { id, commentId } = parse(commentParams, request.params);
      await service.remove(resolve(id), commentId);
      return reply.status(204).send();
    });
  };

  register('/api/instagram-media', (id) => service.targetFromInstagramMedia(id));
  register('/api/posts', (id) => service.targetFromPost(id));
}
