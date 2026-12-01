import { expect, test } from '@playwright/test';
import { apiSend, createAccount, files, sim, uploadMediaApi, useAccount, waitForStatus, type TestAccount } from './helpers';

type IgMedia = { id: string; igMediaId: string; caption: string; permalink: string | null; source: string; status: string };

let account: TestAccount;

test.beforeEach(async ({ page }) => {
  await sim.reset();
  account = await createAccount(page.request);
  await useAccount(page, account.id);
});

const igMedia = async (request: import('@playwright/test').APIRequestContext) =>
  ((await (await request.get(`/api/instagram-media?accountId=${account.id}`)).json()) as { media: IgMedia[] }).media;

test.describe('Sincronización de publicaciones de Instagram', () => {
  test('SYNC-01 las publicaciones previas del perfil aparecen tras sincronizar', async ({ page, request }) => {
    await sim.seedProfile(account.igUserId, [
      { caption: 'Antigua uno #recuerdo', daysAgo: 3 },
      { caption: 'Antigua dos', media_type: 'VIDEO', media_product_type: 'REELS', daysAgo: 6 },
      { caption: 'Antigua tres', media_type: 'CAROUSEL_ALBUM', daysAgo: 9 },
    ]);

    // Antes de sincronizar: nada, y se explica cómo traerlas.
    await page.goto('/publicaciones');
    await expect(page.getByTestId('posts-not-synced')).toBeVisible();
    expect(await igMedia(request)).toHaveLength(0);

    await page.goto('/cuentas');
    await expect(page.getByTestId(`account-sync-${account.id}`)).toContainText('aún no se han sincronizado');
    await page.getByTestId(`account-sync-btn-${account.id}`).click();
    await expect(page.getByTestId('toast-success').filter({ hasText: 'Sincronizado' })).toBeVisible();
    await expect(page.getByTestId(`account-sync-${account.id}`)).toContainText('sincronizadas:');

    const media = await igMedia(request);
    expect(media.map((m) => m.caption)).toEqual(['Antigua uno #recuerdo', 'Antigua dos', 'Antigua tres']);
    expect(media.every((m) => m.source === 'instagram' && m.status === 'published')).toBe(true);

    // Publicaciones: con distintivo, enlace y sin acciones de edición.
    await page.goto('/publicaciones');
    const first = media[0]!;
    const row = page.getByTestId(`ig-row-${first.id}`);
    await expect(row).toBeVisible();
    await expect(row.getByTestId('source-badge')).toHaveText('Instagram');
    await expect(row.getByTestId(`ig-permalink-${first.id}`)).toHaveAttribute('href', first.permalink!);
    await expect(row.getByRole('button')).toHaveCount(0);

    // Filtro de origen.
    await page.getByTestId('filter-source').selectOption('app');
    await expect(page.getByTestId(`ig-row-${first.id}`)).toHaveCount(0);
    await page.getByTestId('filter-source').selectOption('instagram');
    await expect(page.getByTestId(`ig-row-${first.id}`)).toBeVisible();

    // Panel: salen en "Últimas publicadas".
    await page.goto('/');
    await expect(page.getByTestId('dashboard-published').getByTestId(`ig-summary-${first.id}`)).toBeVisible();

    // La caché se sirve sin llamar de nuevo a Instagram al recargar la web.
    const before = (await sim.state()).requests.filter((r) => r.path.endsWith('/media') && r.method === 'GET').length;
    await page.goto('/publicaciones');
    await expect(page.getByTestId(`ig-row-${first.id}`)).toBeVisible();
    const after = (await sim.state()).requests.filter((r) => r.path.endsWith('/media') && r.method === 'GET').length;
    expect(after).toBe(before);
  });

  test('SYNC-02 una publicación creada en la app no se duplica con la del perfil', async ({ page, request }) => {
    await sim.seedProfile(account.igUserId, [{ caption: 'Previa', daysAgo: 4 }]);
    const up = await uploadMediaApi(request, files.image, account.id);
    const created = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
      accountId: account.id,
      type: 'image',
      caption: 'Creada en la app',
      mediaIds: [up.body.media.id],
      action: 'publish_now',
    });
    await waitForStatus(request, created.body.post.id, 'published');

    const res = await apiSend<{ sync: { fetched: number; linked: number } }>(
      request,
      'POST',
      `/api/accounts/${account.id}/sync-media`,
    );
    expect(res.status).toBe(200);
    expect(res.body.sync.linked).toBeGreaterThanOrEqual(1);

    // Solo la previa sale como "instagram"; la de la app sigue siendo de la app.
    expect((await igMedia(request)).map((m) => m.caption)).toEqual(['Previa']);
    await page.goto('/publicaciones');
    await expect(page.getByTestId(`post-row-${created.body.post.id}`)).toHaveCount(1);
    await expect(page.getByTestId('posts-table').getByText('Creada en la app')).toHaveCount(1);
  });

  test('SYNC-03 un límite de la API deja el error visible y el siguiente intento completa la sincronización', async ({ page, request }) => {
    await sim.seedProfile(
      account.igUserId,
      Array.from({ length: 70 }, (_, i) => ({ caption: `Previa ${i + 1}`, daysAgo: i + 2 })),
    );
    // La primera petición topa con "application request limit reached" (código 4).
    await sim.rules({ op: 'list_media', times: 1, error: { message: 'Application request limit reached', code: 4 } });
    await page.goto('/cuentas');
    await page.getByTestId(`account-sync-btn-${account.id}`).click();
    // Límite de uso: no es un fallo (200), la cuenta sigue en ok y el error queda visible.
    await expect(page.getByTestId('toast-error')).toContainText('limitado');
    await expect(page.getByTestId(`account-sync-error-${account.id}`)).toBeVisible();
    expect(await igMedia(request)).toHaveLength(0);

    // Reintento sin fallo: trae todo paginando (50 + 20).
    await page.getByTestId(`account-sync-btn-${account.id}`).click();
    await expect(page.getByTestId(`account-sync-error-${account.id}`)).toHaveCount(0);
    expect(await igMedia(request)).toHaveLength(70);
  });
});
