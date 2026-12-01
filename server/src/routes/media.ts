import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { randomToken } from '../crypto.js';
import { AppError, conflict, notFound } from '../errors.js';
import { FILENAME_RE, processUpload } from '../media/process.js';
import { SerialQueue } from '../media/queue.js';
import { toMediaDto } from '../repos/media.js';
import { LIMITS } from '../validation/rules.js';
import { badRequest, parse } from './util.js';

const idParams = z.object({ id: z.string().min(1) });

const tooLarge = () =>
  new AppError(413, 'FILE_TOO_LARGE', `El archivo supera el tamaño máximo (${LIMITS.uploadMaxBytes / (1024 * 1024)} MB)`);

export async function mediaRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const uploadsDir = path.resolve(ctx.config.UPLOADS_DIR);
  const tmpDir = path.join(uploadsDir, '.tmp');
  await mkdir(tmpDir, { recursive: true });
  // Procesar (sharp/ffprobe) de uno en uno: dos subidas simultáneas no compiten por la CPU ni la RAM.
  const processing = new SerialQueue();

  app.post('/api/media', async (request, reply) => {
    if (!request.isMultipart()) throw badRequest('La petición debe ser multipart/form-data con un campo "file"');

    let tmpFile: string | null = null;
    let accountId: string | null = null;
    try {
      for await (const part of request.parts({ limits: { fileSize: LIMITS.uploadMaxBytes, files: 1 } })) {
        if (part.type === 'file') {
          if (part.fieldname !== 'file' || tmpFile) {
            part.file.resume();
            continue;
          }
          tmpFile = path.join(tmpDir, `${randomToken(16)}.upload`);
          try {
            await pipeline(part.file, createWriteStream(tmpFile));
          } catch (err) {
            if ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw tooLarge();
            throw err;
          }
          if (part.file.truncated) throw tooLarge();
        } else if (part.fieldname === 'accountId' && typeof part.value === 'string' && part.value) {
          accountId = part.value;
        }
      }
      if (!tmpFile) throw badRequest('Falta el archivo (campo "file")');
      if (accountId && !ctx.accounts.get(accountId)) {
        throw new AppError(422, 'VALIDATION_ERROR', 'Datos no válidos', [
          { field: 'accountId', message: 'La cuenta no existe' },
        ]);
      }

      const upload = tmpFile;
      const processed = await processing.run(() => processUpload(upload, uploadsDir, ctx.config.FFPROBE_PATH));
      tmpFile = null; // processUpload ya lo ha eliminado o movido
      const row = ctx.media.create({
        account_id: accountId,
        kind: processed.kind,
        mime_type: processed.mimeType,
        size_bytes: processed.sizeBytes,
        width: processed.width,
        height: processed.height,
        duration_sec: processed.durationSec,
        filename: processed.filename,
      });
      return reply.status(201).send({ media: toMediaDto(row, ctx.config.PUBLIC_BASE_URL) });
    } catch (err) {
      if ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw tooLarge();
      throw err;
    } finally {
      if (tmpFile) await rm(tmpFile, { force: true });
    }
  });

  app.get('/api/media/:id', async (request) => {
    const { id } = parse(idParams, request.params);
    const row = ctx.media.get(id);
    if (!row) throw notFound('Medio');
    return { media: toMediaDto(row, ctx.config.PUBLIC_BASE_URL) };
  });

  app.delete('/api/media/:id', async (request, reply) => {
    const { id } = parse(idParams, request.params);
    const row = ctx.media.get(id);
    if (!row) throw notFound('Medio');
    if (ctx.media.isUsedByPendingPost(id)) {
      throw conflict('MEDIA_IN_USE', 'El medio lo usa una publicación pendiente');
    }
    ctx.media.delete(id);
    await rm(path.join(uploadsDir, row.filename), { force: true });
    return reply.status(204).send();
  });

  // Archivos públicos: Instagram los descarga desde aquí (sin autenticación).
  app.get('/media/:filename', { config: { public: true } }, async (request, reply) => {
    const { filename } = request.params as { filename: string };
    if (!FILENAME_RE.test(filename)) throw notFound('Archivo');
    reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    reply.header('X-Content-Type-Options', 'nosniff');
    return reply.sendFile(filename, uploadsDir);
  });
}
