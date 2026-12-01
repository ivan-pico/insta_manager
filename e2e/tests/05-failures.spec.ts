import { expect, test, type APIRequestContext } from '@playwright/test';
import {
  apiSend,
  createAccount,
  files,
  getPost,
  sim,
  uploadMediaApi,
  useAccount,
  waitForStatus,
  type TestAccount,
} from './helpers';

let account: TestAccount;

test.beforeEach(async ({ page }) => {
  await sim.reset();
  account = await createAccount(page.request);
  await useAccount(page, account.id);
});

async function publishNow(request: APIRequestContext, caption: string, type: 'image' | 'reel' = 'image') {
  const up = await uploadMediaApi(request, type === 'image' ? files.image : files.reel, account.id);
  const res = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
    accountId: account.id,
    type,
    caption,
    mediaIds: [up.body.media.id],
    action: 'publish_now',
  });
  expect(res.status).toBe(201);
  return res.body.post.id;
}

test.describe('Fallos de Instagram', () => {
  test('QA-040 contenedor en ERROR: la publicación falla con mensaje y se puede reintentar', async ({ page, request }) => {
    await sim.rules({ op: 'container_status', match: { caption: 'FALLA-CONTENEDOR' }, statusCode: 'ERROR', times: 1 });
    const id = await publishNow(request, 'FALLA-CONTENEDOR');
    const failed = await waitForStatus(request, id, 'failed');
    expect(failed.lastError).toContain('Instagram no pudo procesar el medio');
    expect(failed.attempts).toBe(1);

    await page.goto('/publicaciones');
    const row = page.getByTestId(`post-row-${id}`);
    await expect(row).toHaveAttribute('data-status', 'failed');
    await expect(page.getByTestId(`post-error-${id}`)).toContainText('Instagram no pudo procesar el medio');
    expect((await sim.state()).published).toHaveLength(0);

    // Reintentar (la regla de fallo ya se consumió): se publica.
    await page.getByTestId(`post-retry-${id}`).click();
    await expect(row).toHaveAttribute('data-status', 'published', { timeout: 20_000 });
    await expect(page.getByTestId(`post-permalink-${id}`)).toBeVisible();
    const post = await getPost(request, id);
    expect(post.lastError).toBeNull();
    expect((await sim.state()).published).toHaveLength(1);
  });

  test('QA-041 error transitorio: reintenta solo con backoff y acaba publicándose', async ({ request }) => {
    await sim.rules({
      op: 'create_container',
      match: { caption: 'TRANSITORIO' },
      times: 1,
      http: 500,
      error: { message: 'An unexpected error has occurred. Please retry your request later.', code: 2, is_transient: true },
    });
    const id = await publishNow(request, 'TRANSITORIO');
    // Primer intento fallido: vuelve a «scheduled» con aviso de reintento.
    const retrying = await waitForStatus(request, id, ['scheduled', 'published']);
    if (retrying.status === 'scheduled') {
      expect(retrying.attempts).toBe(1);
      expect(retrying.lastError).toContain('reintento 1 de 3');
    }
    const done = await waitForStatus(request, id, 'published', 30_000);
    expect(done.permalink).toBeTruthy();
    expect((await sim.state()).published).toHaveLength(1);
  });

  test('QA-042 error transitorio persistente: tras 3 reintentos pasa a failed y se puede cancelar', async ({ page, request }) => {
    await sim.rules({
      op: 'create_container',
      match: { caption: 'SIEMPRE-CAE' },
      times: -1,
      http: 500,
      error: { message: 'Service temporarily unavailable', code: 2, is_transient: true },
    });
    const id = await publishNow(request, 'SIEMPRE-CAE');
    const failed = await waitForStatus(request, id, 'failed', 45_000);
    expect(failed.attempts).toBe(4); // intento inicial + 3 reintentos
    expect(failed.lastError).toContain('Service temporarily unavailable');

    await page.goto('/publicaciones');
    await expect(page.getByTestId(`post-row-${id}`)).toHaveAttribute('data-status', 'failed');
    // Desde «failed» se puede cancelar (también desde la interfaz).
    await page.getByTestId(`post-cancel-${id}`).click();
    await expect(page.getByTestId(`post-row-${id}`)).toHaveAttribute('data-status', 'cancelled');
  });

  test('QA-043 token inválido al publicar: falla sin reintentos y la cuenta pasa a error', async ({ page, request }) => {
    await sim.rules({
      op: 'create_container',
      times: 1,
      http: 400,
      error: { message: 'Error validating access token: The session has been invalidated', code: 190, error_subcode: 460 },
    });
    const id = await publishNow(request, 'TOKEN-MALO');
    const failed = await waitForStatus(request, id, 'failed');
    expect(failed.attempts).toBe(1);
    expect(failed.lastError).toContain('access token');

    await page.goto('/cuentas');
    const card = page.getByTestId(`account-card-${account.id}`);
    await expect(card.getByTestId('account-status')).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId(`account-alert-${account.id}`)).toContainText('access token');
  });

  test('QA-044 cuota agotada (error de límite de Instagram) pausa la cuenta y reprograma con el mensaje de Instagram', async ({ request }) => {
    await sim.rules({
      op: 'media_publish',
      match: { caption: 'CUOTA' },
      times: 1,
      http: 400,
      error: { message: 'The daily posting limit has been reached.', code: 9, error_subcode: 2207042 },
    });
    const id = await publishNow(request, 'CUOTA');
    // Límite diario: no es un fallo; la cuenta se pausa y la publicación vuelve a «programada».
    const paused = await waitForStatus(request, id, 'scheduled');
    expect(paused.lastError).toContain('The daily posting limit has been reached.');
    expect(paused.lastError).toContain('en pausa');
    expect(paused.attempts).toBe(0);
    const acc = (await (await request.get(`/api/accounts/${account.id}`)).json()) as { account: { pausedUntil: string | null } };
    expect(acc.account.pausedUntil).not.toBeNull();
  });

  test('QA-045 eliminar una publicación fallida', async ({ page, request }) => {
    await sim.rules({ op: 'container_status', match: { caption: 'BORRAR' }, statusCode: 'ERROR', times: 1 });
    const id = await publishNow(request, 'BORRAR');
    await waitForStatus(request, id, 'failed');
    await page.goto('/publicaciones');
    await page.getByTestId(`post-delete-${id}`).click();
    await page.getByTestId('confirm-dialog').getByTestId('confirm-accept').click();
    await expect(page.getByTestId(`post-row-${id}`)).toHaveCount(0);
    expect((await request.get(`/api/posts/${id}`)).status()).toBe(404);
  });

  test('QA-046 el filtro de estado admite varios valores separados por comas', async ({ request }) => {
    await sim.rules({ op: 'container_status', match: { caption: 'FILTRO-F' }, statusCode: 'ERROR', times: 1 });
    const failedId = await publishNow(request, 'FILTRO-F');
    const okId = await publishNow(request, 'FILTRO-OK');
    await waitForStatus(request, failedId, 'failed');
    await waitForStatus(request, okId, 'published');
    const list = async (status: string) =>
      ((await (await request.get(`/api/posts?accountId=${account.id}&status=${status}`)).json()) as { posts: { id: string }[] }).posts
        .map((p) => p.id)
        .sort();
    expect(await list('failed,published')).toEqual([failedId, okId].sort());
    expect(await list('failed')).toEqual([failedId]);
    const bad = await request.get('/api/posts?status=inventado');
    expect(bad.status()).toBe(422);
  });
});
