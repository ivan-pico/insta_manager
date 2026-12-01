import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SerialQueue } from '../src/media/queue.js';
import { authed, createTestApp, jpeg, login, upload, type Session, type TestApp } from './helpers/app.js';

const DAY = 24 * 60 * 60 * 1000;

let t: TestApp;
let s: Session;
let call: ReturnType<typeof authed>;
let accountId: string;

beforeEach(async () => {
  t = await createTestApp();
  s = await login(t);
  call = authed(t, s);
  t.ctx.db
    .prepare(
      `INSERT INTO accounts (id, label, ig_user_id, api_mode, app_id, timezone, status, created_at, updated_at)
       VALUES ('acc', 'Cuenta', '1784', 'instagram_login', '1', 'Europe/Madrid', 'ok', '2020-01-01T00:00:00Z', '2020-01-01T00:00:00Z')`,
    )
    .run();
  accountId = 'acc';
});
afterEach(async () => {
  await t.close();
});

const uploadsDir = () => path.resolve(t.ctx.config.UPLOADS_DIR);

/** Crea un medio con un archivo real y, opcionalmente, una publicación en cierto estado. */
function addMedia(opts: { ageDays: number; status?: string; postAgeDays?: number; size?: number }) {
  const now = t.clock.now.getTime();
  const row = t.ctx.media.create({
    account_id: accountId,
    kind: 'image',
    mime_type: 'image/jpeg',
    size_bytes: opts.size ?? 1000,
    width: 10,
    height: 10,
    duration_sec: null,
    filename: `${Math.random().toString(16).slice(2).padEnd(32, '0').slice(0, 32)}.jpg`,
  });
  const created = new Date(now - opts.ageDays * DAY).toISOString();
  t.ctx.db.prepare('UPDATE media SET created_at = ? WHERE id = ?').run(created, row.id);
  writeFileSync(path.join(uploadsDir(), row.filename), Buffer.alloc(opts.size ?? 1000, 1));
  let postId: string | null = null;
  if (opts.status) {
    postId = `post-${row.id}`;
    const at = new Date(now - (opts.postAgeDays ?? opts.ageDays) * DAY).toISOString();
    t.ctx.db
      .prepare(
        `INSERT INTO posts (id, account_id, type, caption, status, published_at, created_at, updated_at)
         VALUES (?, ?, 'image', '', ?, ?, ?, ?)`,
      )
      .run(postId, accountId, opts.status, opts.status === 'published' ? at : null, at, at);
    t.ctx.db.prepare('INSERT INTO post_media (post_id, media_id, position) VALUES (?, ?, 0)').run(postId, row.id);
  }
  return { ...row, postId };
}

describe('GET /api/storage', () => {
  it('requiere sesión', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/storage' });
    expect(res.statusCode).toBe(401);
  });

  it('informa de uso, disco, umbrales y nivel', async () => {
    addMedia({ ageDays: 1, size: 2000 });
    addMedia({ ageDays: 1, size: 3000 });
    const res = await call('GET', '/api/storage');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.uploads).toEqual({ bytes: 5000, files: 2 });
    expect(body.disk.totalBytes).toBeGreaterThan(0);
    expect(body.disk.freeBytes).toBeGreaterThan(0);
    expect(body.thresholds).toEqual({
      warnUploadsBytes: 5 * 1024 ** 3,
      warnDiskFreePercent: 15,
      criticalDiskFreePercent: 5,
    });
    expect(['ok', 'warning', 'critical']).toContain(body.level);
  });

  it('nivel warning por tamaño de medios', async () => {
    await t.close();
    t = await createTestApp({ env: { STORAGE_WARN_UPLOADS_GB: '0.000001', STORAGE_WARN_DISK_FREE_PERCENT: '0', STORAGE_CRITICAL_DISK_FREE_PERCENT: '0' } });
    s = await login(t);
    call = authed(t, s);
    writeFileSync(path.join(uploadsDir(), 'a.jpg'), Buffer.alloc(5000));
    const body = (await call('GET', '/api/storage')).json();
    expect(body.level).toBe('warning');
    expect(body.reasons[0]).toMatch(/superan/);
  });

  it('nivel warning y critical por espacio libre en disco', async () => {
    await t.close();
    t = await createTestApp({ env: { STORAGE_WARN_DISK_FREE_PERCENT: '100', STORAGE_CRITICAL_DISK_FREE_PERCENT: '0' } });
    s = await login(t);
    expect((await authed(t, s)('GET', '/api/storage')).json().level).toBe('warning');
    await t.close();
    t = await createTestApp({ env: { STORAGE_WARN_DISK_FREE_PERCENT: '100', STORAGE_CRITICAL_DISK_FREE_PERCENT: '100' } });
    s = await login(t);
    expect((await authed(t, s)('GET', '/api/storage')).json().level).toBe('critical');
  });
});

describe('limpieza manual de medios', () => {
  it('la vista previa solo incluye publicados/cancelados antiguos y huérfanos antiguos', async () => {
    const orphanOld = addMedia({ ageDays: 100 });
    const orphanNew = addMedia({ ageDays: 5 });
    const publishedOld = addMedia({ ageDays: 120, status: 'published' });
    const publishedNew = addMedia({ ageDays: 120, status: 'published', postAgeDays: 10 });
    const cancelledOld = addMedia({ ageDays: 120, status: 'cancelled' });
    const draft = addMedia({ ageDays: 200, status: 'draft' });
    const scheduled = addMedia({ ageDays: 200, status: 'scheduled' });
    const publishing = addMedia({ ageDays: 200, status: 'publishing' });
    const failed = addMedia({ ageDays: 200, status: 'failed' });

    const res = await call('GET', '/api/storage/cleanup-preview?olderThanDays=30');
    expect(res.statusCode).toBe(200);
    const body = res.json() as { items: { id: string; reason: string }[]; count: number; totalBytes: number };
    const ids = body.items.map((i) => i.id).sort();
    expect(ids).toEqual([orphanOld.id, publishedOld.id, cancelledOld.id].sort());
    expect(body.count).toBe(3);
    expect(body.totalBytes).toBe(3000);
    expect(body.items.find((i) => i.id === orphanOld.id)?.reason).toBe('orphan');
    for (const m of [orphanNew, publishedNew, draft, scheduled, publishing, failed]) expect(ids).not.toContain(m.id);
  });

  it('un medio compartido por una publicación pendiente y otra publicada NO es candidato', async () => {
    const shared = addMedia({ ageDays: 200, status: 'published' });
    t.ctx.db
      .prepare(
        `INSERT INTO posts (id, account_id, type, caption, status, created_at, updated_at)
         VALUES ('p2', ?, 'image', '', 'draft', '2020-01-01T00:00:00Z', '2020-01-01T00:00:00Z')`,
      )
      .run(accountId);
    t.ctx.db.prepare('INSERT INTO post_media (post_id, media_id, position) VALUES (?, ?, 0)').run('p2', shared.id);
    const body = (await call('GET', '/api/storage/cleanup-preview?olderThanDays=30')).json();
    expect(body.count).toBe(0);
  });

  it('valida olderThanDays', async () => {
    expect((await call('GET', '/api/storage/cleanup-preview')).statusCode).toBe(422);
    expect((await call('GET', '/api/storage/cleanup-preview?olderThanDays=0')).statusCode).toBe(422);
    expect((await call('POST', '/api/storage/cleanup', { olderThanDays: 30, mediaIds: [] })).statusCode).toBe(422);
  });

  it('borra solo los ids enviados, conserva la fila con deletedAt y libera bytes', async () => {
    const a = addMedia({ ageDays: 100, size: 1500 });
    const b = addMedia({ ageDays: 100, size: 2500 });
    const res = await call('POST', '/api/storage/cleanup', { olderThanDays: 30, mediaIds: [a.id] });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ deleted: 1, freedBytes: 1500, skipped: [] });
    expect(existsSync(path.join(uploadsDir(), a.filename))).toBe(false);
    expect(existsSync(path.join(uploadsDir(), b.filename))).toBe(true);

    const dto = (await call('GET', `/api/media/${a.id}`)).json().media;
    expect(dto.deletedAt).toBeTruthy();
    expect(dto.url).toBeNull();
    expect((await call('GET', `/api/media/${b.id}`)).json().media.deletedAt).toBeNull();

    // Ya no vuelve a aparecer como candidato
    const again = (await call('GET', '/api/storage/cleanup-preview?olderThanDays=30')).json();
    expect(again.items.map((i: { id: string }) => i.id)).toEqual([b.id]);
  });

  it('revalida en el servidor: ignora ids que ya no son candidatos', async () => {
    const stillPending = addMedia({ ageDays: 100, status: 'draft' });
    const tooNew = addMedia({ ageDays: 3 });
    const published = addMedia({ ageDays: 100, status: 'published' });
    // Medio que era candidato en la vista previa pero se reutiliza después en un borrador
    const reused = addMedia({ ageDays: 100, status: 'published' });
    t.ctx.db
      .prepare(
        `INSERT INTO posts (id, account_id, type, caption, status, created_at, updated_at)
         VALUES ('p3', ?, 'image', '', 'scheduled', '2020-01-01T00:00:00Z', '2020-01-01T00:00:00Z')`,
      )
      .run(accountId);
    t.ctx.db.prepare('INSERT INTO post_media (post_id, media_id, position) VALUES (?, ?, 0)').run('p3', reused.id);

    const res = await call('POST', '/api/storage/cleanup', {
      olderThanDays: 30,
      mediaIds: [stillPending.id, tooNew.id, published.id, reused.id, 'no-existe'],
    });
    const body = res.json();
    expect(body.deleted).toBe(1);
    expect(body.skipped.sort()).toEqual([stillPending.id, tooNew.id, reused.id, 'no-existe'].sort());
    for (const m of [stillPending, tooNew, reused]) {
      expect(existsSync(path.join(uploadsDir(), m.filename)), m.id).toBe(true);
    }
    expect(existsSync(path.join(uploadsDir(), published.filename))).toBe(false);
  });

  it('exige CSRF en el POST', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/storage/cleanup',
      headers: { cookie: s.cookie },
      payload: { olderThanDays: 30, mediaIds: ['x'] },
    });
    expect(res.statusCode).toBe(403);
  });

  it('un medio eliminado no se puede usar en una publicación nueva', async () => {
    const m = addMedia({ ageDays: 100 });
    await call('POST', '/api/storage/cleanup', { olderThanDays: 30, mediaIds: [m.id] });
    const res = await call('POST', '/api/posts', { accountId, type: 'image', caption: 'x', mediaIds: [m.id], action: 'draft' });
    expect(res.statusCode).toBe(422);
    expect(JSON.stringify(res.json())).toMatch(/eliminado/);
  });

  it('una subida real aparece como huérfana tras el plazo y la URL pública deja de servirse', async () => {
    const up = await upload(t, s, await jpeg(50, 50));
    expect(up.statusCode).toBe(201);
    const { media } = up.json() as { media: { id: string; url: string } };
    t.clock.advance(40 * DAY);
    const prev = (await call('GET', '/api/storage/cleanup-preview?olderThanDays=30')).json();
    expect(prev.items.map((i: { id: string }) => i.id)).toEqual([media.id]);
    await call('POST', '/api/storage/cleanup', { olderThanDays: 30, mediaIds: [media.id] });
    const file = await t.app.inject({ method: 'GET', url: new URL(media.url).pathname });
    expect(file.statusCode).toBe(404);
  });
});

describe('SerialQueue', () => {
  it('no solapa tareas y sigue tras un fallo', async () => {
    const q = new SerialQueue();
    let running = 0;
    let maxRunning = 0;
    const task = (fail = false) => async () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 10));
      running -= 1;
      if (fail) throw new Error('boom');
      return 'ok';
    };
    const results = await Promise.allSettled([q.run(task()), q.run(task(true)), q.run(task())]);
    expect(maxRunning).toBe(1);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(q.size).toBe(0);
  });

  it('dos subidas simultáneas se procesan en serie', async () => {
    const buf = await jpeg(60, 60);
    const [a, b] = await Promise.all([upload(t, s, buf), upload(t, s, buf)]);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
  });
});
