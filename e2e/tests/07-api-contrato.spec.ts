import { expect, test } from '@playwright/test';
import { ADMIN, apiSend, createAccount, files, sim, uploadMediaApi, type TestAccount } from './helpers';

// Comprobaciones del contrato docs/API.md contra el servidor real (sin pasar por la interfaz).

let account: TestAccount;

test.beforeEach(async ({ request }) => {
  await sim.reset();
  account = await createAccount(request);
});

test.describe('Contrato de la API', () => {
  test('QA-070 CSRF: sin cabecera o con una incorrecta → 403 CSRF_INVALID', async ({ request }) => {
    const none = await request.post('/api/posts', { data: { accountId: account.id, type: 'image', action: 'draft' } });
    expect(none.status()).toBe(403);
    expect(((await none.json()) as { error: { code: string } }).error.code).toBe('CSRF_INVALID');
    const wrong = await request.post('/api/posts', {
      data: { accountId: account.id, type: 'image', action: 'draft' },
      headers: { 'X-CSRF-Token': 'token-incorrecto' },
    });
    expect(wrong.status()).toBe(403);
    // Las lecturas no exigen CSRF.
    expect((await request.get('/api/posts')).status()).toBe(200);
    const me = (await (await request.get('/api/auth/me')).json()) as { user: { username: string }; csrfToken: string };
    expect(me.user.username).toBe(ADMIN.username);
    const ok = await request.post('/api/posts', {
      data: { accountId: account.id, type: 'image', action: 'draft' },
      headers: { 'X-CSRF-Token': me.csrfToken },
    });
    expect(ok.status()).toBe(201);
  });

  test('QA-071 la subida devuelve width, height y durationSec; PNG se convierte a JPEG', async ({ request }) => {
    const img = await uploadMediaApi(request, files.image, account.id);
    expect(img.status).toBe(201);
    expect(img.body.media).toMatchObject({ kind: 'image', mimeType: 'image/jpeg', width: 1080, height: 1080, durationSec: null });
    expect(String(img.body.media.url)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/media\/[a-f0-9]{32}\.jpg$/);
    const vid = await uploadMediaApi(request, files.reel);
    expect(vid.status).toBe(201);
    expect(vid.body.media).toMatchObject({ kind: 'video', mimeType: 'video/mp4', width: 360, height: 640 });
    expect(Number(vid.body.media.durationSec)).toBeCloseTo(5, 0);
    // El archivo es público (Instagram lo descarga sin sesión).
    const anon = await fetch(String(img.body.media.url));
    expect(anon.status).toBe(200);
    expect(anon.headers.get('content-type')).toContain('image/jpeg');
  });

  test('QA-072 formato no soportado → 400 UNSUPPORTED_MEDIA', async ({ request }) => {
    const res = await request.post('/api/media', {
      headers: { 'X-CSRF-Token': ((await (await request.get('/api/auth/me')).json()) as { csrfToken: string }).csrfToken },
      multipart: { file: { name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('esto no es un medio') } },
    });
    expect(res.status()).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('UNSUPPORTED_MEDIA');
  });

  test('QA-073 PATCH con action cambia de estado; un borrador con medios incompletos se puede guardar', async ({ request }) => {
    const created = await apiSend<{ post: { id: string; status: string } }>(request, 'POST', '/api/posts', {
      accountId: account.id, type: 'carousel', caption: 'borrador', mediaIds: [], action: 'draft',
    });
    expect(created.status).toBe(201);
    const id = created.body.post.id;

    // Programar sin medios suficientes → 422 con details.field = mediaIds
    const bad = await apiSend<{ error: { details: { field: string }[] } }>(request, 'PATCH', `/api/posts/${id}`, {
      action: 'schedule', scheduledAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.details.map((d) => d.field)).toContain('mediaIds');

    const a = await uploadMediaApi(request, files.image, account.id);
    const b = await uploadMediaApi(request, files.image2, account.id);
    const ok = await apiSend<{ post: { status: string; mediaIds: string[] } }>(request, 'PATCH', `/api/posts/${id}`, {
      mediaIds: [a.body.media.id, b.body.media.id],
      action: 'schedule',
      scheduledAt: new Date(Date.now() + 3600_000).toISOString(),
    });
    expect(ok.status).toBe(200);
    expect(ok.body.post.status).toBe('scheduled');

    // Sin action se conserva el estado; con action: draft vuelve a borrador.
    const keep = await apiSend<{ post: { status: string } }>(request, 'PATCH', `/api/posts/${id}`, { caption: 'solo texto' });
    expect(keep.body.post.status).toBe('scheduled');
    const back = await apiSend<{ post: { status: string } }>(request, 'PATCH', `/api/posts/${id}`, { action: 'draft' });
    expect(back.body.post.status).toBe('draft');

    // Un medio en uso por una publicación pendiente no se puede borrar.
    const del = await apiSend<{ error: { code: string } }>(request, 'DELETE', `/api/media/${a.body.media.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe('MEDIA_IN_USE');
  });

  test('QA-074 borrar una cuenta elimina sus publicaciones; GET /api/accounts/:id existe', async ({ request }) => {
    const other = await createAccount(request, { verify: false });
    const draft = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
      accountId: other.id, type: 'image', caption: 'x', action: 'draft',
    });
    expect((await request.get(`/api/accounts/${other.id}`)).status()).toBe(200);
    expect((await apiSend(request, 'DELETE', `/api/accounts/${other.id}`)).status).toBe(204);
    expect((await request.get(`/api/posts/${draft.body.post.id}`)).status()).toBe(404);
    expect((await request.get('/api/accounts/no-existe')).status()).toBe(404);
  });

  test('QA-075 límite de publicación del simulador y 502 INSTAGRAM_ERROR', async ({ request }) => {
    const ok = await request.get(`/api/accounts/${account.id}/publishing-limit`);
    expect(await ok.json()).toEqual({ quotaUsage: 0, quotaTotal: 100 });
    await sim.rules({ op: 'limit', http: 500, error: { message: 'Caída temporal', code: 2 } });
    const bad = await request.get(`/api/accounts/${account.id}/publishing-limit`);
    expect(bad.status()).toBe(502);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('INSTAGRAM_ERROR');
  });

  test('QA-076 la interfaz web y las rutas del cliente se sirven desde el servidor', async ({ page, request }) => {
    expect(((await (await request.get('/api/health')).json()) as { status: string }).status).toBe('ok');
    await page.goto('/publicaciones/ruta-del-cliente-que-no-existe');
    await expect(page.getByRole('heading').first()).toBeVisible();
    expect((await request.get('/api/ruta-inexistente')).status()).toBe(404);
    expect((await request.get('/media/no-valido.jpg')).status()).toBe(404);
  });
});
