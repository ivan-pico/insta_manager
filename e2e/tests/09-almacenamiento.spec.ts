import { expect, test } from '@playwright/test';
import { apiSend, createAccount, files, sim, uploadMediaApi, useAccount, waitForStatus, type TestAccount } from './helpers';

const DAY = 86_400_000;
let account: TestAccount;

test.beforeEach(async ({ page }) => {
  await sim.reset();
  account = await createAccount(page.request);
  await useAccount(page, account.id);
});

test.afterEach(async () => {
  await sim.clock(0);
});

test.describe('Almacenamiento y limpieza manual', () => {
  test('QA-100 la limpieza borra solo medios publicados antiguos y protege los pendientes', async ({ page, request }) => {
    // Publicada (candidata cuando pasen los días) y borrador (protegido siempre)
    const old = await uploadMediaApi(request, files.image, account.id);
    const pub = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
      accountId: account.id, type: 'image', caption: 'Limpieza publicada', mediaIds: [old.body.media.id], action: 'publish_now',
    });
    await waitForStatus(request, pub.body.post.id, 'published');
    const kept = await uploadMediaApi(request, files.image2, account.id);
    await apiSend(request, 'POST', '/api/posts', {
      accountId: account.id, type: 'image', caption: 'Limpieza borrador', mediaIds: [kept.body.media.id], action: 'draft',
    });

    // El servidor "avanza" 40 días
    await sim.clock(40 * DAY);
    await page.goto('/ajustes/almacenamiento');
    await expect(page.getByTestId('storage-uploads')).toContainText('archivo');
    await expect(page.getByTestId('storage-disk')).toContainText('%');
    await page.getByTestId('cleanup-age').selectOption('30');
    await page.getByTestId('cleanup-preview-button').click();
    await expect(page.getByTestId('cleanup-summary')).toBeVisible();

    // La vista previa (API) incluye la publicada y no el borrador
    const prev = (await (await request.get('/api/storage/cleanup-preview?olderThanDays=30')).json()) as { items: { id: string }[] };
    const ids = prev.items.map((i) => i.id);
    expect(ids).toContain(old.body.media.id);
    expect(ids).not.toContain(kept.body.media.id);

    // Confirmación antes de borrar
    await page.getByTestId('cleanup-start').click();
    await page.getByTestId('cleanup-confirm-dialog').getByTestId('confirm-accept').click();
    await expect(page.getByTestId('toast-success').filter({ hasText: 'Se han eliminado' })).toBeVisible();

    const gone = (await (await request.get(`/api/media/${old.body.media.id}`)).json()) as { media: { deletedAt: string | null; url: string | null } };
    expect(gone.media.deletedAt).toBeTruthy();
    expect(gone.media.url).toBeNull();
    const protectedMedia = (await (await request.get(`/api/media/${kept.body.media.id}`)).json()) as { media: { deletedAt: string | null; url: string } };
    expect(protectedMedia.media.deletedAt).toBeNull();
    expect((await request.get(protectedMedia.media.url)).status()).toBe(200);

    // El historial no se rompe: la publicación muestra «medio eliminado»
    await page.goto(`/publicaciones/${pub.body.post.id}`);
    await expect(page.getByTestId(`media-deleted-${old.body.media.id}`)).toContainText('Medio eliminado');
  });
});
