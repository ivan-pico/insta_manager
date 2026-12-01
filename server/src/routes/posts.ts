import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { notFound } from '../errors.js';
import { toInstagramMediaDto } from '../repos/instagram-media.js';
import { toMediaDto } from '../repos/media.js';
import { POST_STATUSES, toPostDto, type PostStatus } from '../repos/posts.js';
import type { Scheduler } from '../scheduler/index.js';
import { PostsService, createPostSchema, updatePostSchema } from '../services/posts.js';
import { parse } from './util.js';

const idParams = z.object({ id: z.string().min(1) });

const isoDate = z.iso.datetime({ offset: true, message: 'Fecha ISO 8601 no válida' });

const listQuery = z.object({
  accountId: z.string().optional(),
  // Admite un estado o varios separados por comas: status=scheduled,failed
  status: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined))
    .refine((v) => !v || v.every((s) => (POST_STATUSES as readonly string[]).includes(s)), {
      message: 'Estado no válido',
    }),
  from: z.preprocess((v) => (v === '' ? undefined : v), isoDate.optional()),
  to: z.preprocess((v) => (v === '' ? undefined : v), isoDate.optional()),
});

const instagramMediaQuery = z.object({
  accountId: z.string().optional(),
  from: listQuery.shape.from,
  to: listQuery.shape.to,
});

export async function postRoutes(app: FastifyInstance, ctx: AppContext, scheduler: Scheduler): Promise<void> {
  const service = new PostsService(ctx);

  app.get('/api/posts', async (request) => {
    const q = parse(listQuery, request.query);
    const posts = ctx.posts.list({
      accountId: q.accountId || undefined,
      statuses: q.status as PostStatus[] | undefined,
      from: q.from ? new Date(q.from).toISOString() : undefined,
      to: q.to ? new Date(q.to).toISOString() : undefined,
    });
    return { posts: posts.map(toPostDto) };
  });

  // Publicaciones que ya existían en el perfil de Instagram (solo lectura, `source: "instagram"`).
  // Las que fueron creadas desde la app no se repiten aquí: salen en /api/posts.
  app.get('/api/instagram-media', async (request) => {
    const q = parse(instagramMediaQuery, request.query);
    const rows = ctx.instagramMedia.list({
      accountId: q.accountId || undefined,
      from: q.from ? new Date(q.from).toISOString() : undefined,
      to: q.to ? new Date(q.to).toISOString() : undefined,
    });
    return { media: rows.map(toInstagramMediaDto) };
  });

  app.get('/api/instagram-media/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const row = ctx.instagramMedia.get(id);
    if (!row) throw notFound('Publicación de Instagram');
    return { media: toInstagramMediaDto(row) };
  });

  app.get('/api/posts/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const post = service.getOr404(id);
    const media = ctx.media.getMany(post.media_ids).map((m) => toMediaDto(m, ctx.config.PUBLIC_BASE_URL));
    return { post: toPostDto(post), media };
  });

  app.post('/api/posts', async (request, reply) => {
    const body = parse(createPostSchema, request.body);
    const post = service.create(body);
    if (post.status === 'publishing') scheduler.dispatch(post);
    return reply.status(201).send({ post: toPostDto(post) });
  });

  app.patch('/api/posts/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const body = parse(updatePostSchema, request.body);
    const post = service.update(id, body);
    if (post.status === 'publishing') scheduler.dispatch(post);
    return { post: toPostDto(post) };
  });

  app.post('/api/posts/:id/publish', async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const post = service.claimForImmediatePublish(id, ['draft', 'scheduled', 'failed']);
    scheduler.dispatch(post);
    return reply.status(202).send({ post: toPostDto(post) });
  });

  app.post('/api/posts/:id/retry', async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const post = service.claimForImmediatePublish(id, ['failed']);
    scheduler.dispatch(post);
    return reply.status(202).send({ post: toPostDto(post) });
  });

  app.post('/api/posts/:id/cancel', async (request) => {
    const { id } = parse(idParams, request.params);
    return { post: toPostDto(service.cancel(id)) };
  });

  app.delete('/api/posts/:id', async (request, reply) => {
    const { id } = parse(idParams, request.params);
    service.delete(id);
    return reply.status(204).send();
  });
}
