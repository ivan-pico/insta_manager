import { expect, test, type Page } from '@playwright/test';
import { apiSend, attach, createAccount, files, fillSchedule, inDays, inMinutes, madridParts, sim, useAccount, type TestAccount } from './helpers';

let account: TestAccount;

test.beforeEach(async ({ page }) => {
  await sim.reset();
  account = await createAccount(page.request);
  await useAccount(page, account.id);
});

/** Registra las peticiones de escritura sobre /api/posts para comprobar que NO se envía nada. */
function watchPostWrites(page: Page) {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/posts') && ['POST', 'PATCH'].includes(r.method())) writes.push(`${r.method()} ${r.url()}`);
  });
  return writes;
}

test.describe('Validaciones visibles en el editor', () => {
  test('QA-050 texto de más de 2200 caracteres', async ({ page }) => {
    const writes = watchPostWrites(page);
    await page.goto('/publicaciones/nueva');
    await attach(page, files.image);
    await page.getByTestId('editor-caption').fill('a'.repeat(2201));
    await expect(page.getByTestId('counter-chars')).toContainText('2201/2200');
    await expect(page.getByTestId('counter-chars')).toHaveAttribute('data-over', 'true');
    await expect(page.getByTestId('error-post-caption')).toContainText('2200');
    await page.getByTestId('editor-save-draft').click();
    await page.getByTestId('editor-publish-now').click();
    await expect(page.getByTestId('publish-confirm-dialog')).toHaveCount(0);
    expect(writes).toEqual([]);
  });

  test('QA-051 más de 30 hashtags', async ({ page }) => {
    const writes = watchPostWrites(page);
    await page.goto('/publicaciones/nueva');
    await attach(page, files.image);
    const tags = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' ');
    await page.getByTestId('editor-caption').fill(tags);
    await expect(page.getByTestId('counter-hashtags')).toHaveAttribute('data-over', 'true');
    await expect(page.getByTestId('error-post-caption')).toContainText('30 hashtags');
    await page.getByTestId('editor-save-draft').click();
    expect(writes).toEqual([]);
  });

  test('QA-052 cliente y servidor cuentan igual: 2200 emojis y 30 hashtags/20 menciones son válidos', async ({ page, request }) => {
    await page.goto('/publicaciones/nueva');
    // Los emojis ocupan 2 unidades UTF-16: contados por puntos de código caben 2200.
    await page.getByTestId('editor-caption').fill('😀'.repeat(2200));
    await expect(page.getByTestId('counter-chars')).toContainText('2200/2200');
    await expect(page.getByTestId('counter-chars')).toHaveAttribute('data-over', 'false');
    await expect(page.getByTestId('error-post-caption')).toHaveCount(0);
    await page.getByTestId('editor-save-draft').click();
    await expect(page).toHaveURL(/\/publicaciones$/);

    // El servidor da el mismo resultado que el cliente en los límites.
    const base = { accountId: account.id, type: 'image', action: 'draft' };
    const tags30 = Array.from({ length: 30 }, (_, i) => `#t${i}`).join(' ');
    const tags31 = `${tags30} #t30`;
    const mentions20 = Array.from({ length: 20 }, (_, i) => `@u${i}`).join(' ');
    const mentions21 = `${mentions20} @u20`;
    expect((await apiSend(request, 'POST', '/api/posts', { ...base, caption: '😀'.repeat(2200) })).status).toBe(201);
    expect((await apiSend(request, 'POST', '/api/posts', { ...base, caption: '😀'.repeat(2201) })).status).toBe(422);
    expect((await apiSend(request, 'POST', '/api/posts', { ...base, caption: tags30 })).status).toBe(201);
    expect((await apiSend(request, 'POST', '/api/posts', { ...base, caption: tags31 })).status).toBe(422);
    expect((await apiSend(request, 'POST', '/api/posts', { ...base, caption: mentions20 })).status).toBe(201);
    expect((await apiSend(request, 'POST', '/api/posts', { ...base, caption: mentions21 })).status).toBe(422);
    // «a#b» y «correo@dominio.com» no cuentan; «&#» tampoco (mismas reglas en ambos lados).
    const mixed = `a#uno x&#dos correo@dominio.com ${tags30}`;
    expect((await apiSend(request, 'POST', '/api/posts', { ...base, caption: mixed })).status).toBe(201);
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-caption').fill(mixed);
    await expect(page.getByTestId('counter-hashtags')).toContainText('30/30');
    await expect(page.getByTestId('counter-mentions')).toContainText('0/20');
  });

  test('QA-053 carrusel con 1 elemento', async ({ page }) => {
    const writes = watchPostWrites(page);
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-type-carousel').check();
    await attach(page, files.image);
    await fillSchedule(page, inMinutes(30));
    await page.getByTestId('editor-schedule').click();
    await expect(page.getByTestId('error-media')).toContainText('al menos 2');
    expect(writes).toEqual([]);
  });

  test('QA-054 carrusel con 11 elementos', async ({ page }) => {
    const writes = watchPostWrites(page);
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-type-carousel').check();
    await attach(page, Array.from({ length: 11 }, () => files.image));
    await expect(page.getByTestId('error-media')).toContainText('máximo 10');
    await fillSchedule(page, inMinutes(30));
    await page.getByTestId('editor-schedule').click();
    expect(writes).toEqual([]);
    // Quitando uno ya se puede programar.
    await page.getByTestId('media-remove-10').click();
    await expect(page.getByTestId('error-media')).toHaveCount(0);
    await page.getByTestId('editor-schedule').click();
    await expect(page).toHaveURL(/\/calendario$/);
  });

  test('QA-055 fecha pasada y fecha a menos de 2 minutos', async ({ page }) => {
    const writes = watchPostWrites(page);
    await page.goto('/publicaciones/nueva');
    await attach(page, files.image);
    const yesterday = madridParts(inDays(-1));
    await page.getByTestId('editor-date').fill(yesterday.date);
    await page.getByTestId('editor-time').fill('10:00');
    await expect(page.getByTestId('error-scheduledAt')).toContainText('2 minutos');
    await page.getByTestId('editor-schedule').click();
    expect(writes).toEqual([]);

    await fillSchedule(page, inMinutes(1));
    await expect(page.getByTestId('error-scheduledAt')).toContainText('2 minutos');
    await fillSchedule(page, inDays(80));
    await expect(page.getByTestId('error-scheduledAt')).toContainText('75');
    await fillSchedule(page, inMinutes(10));
    await expect(page.getByTestId('error-scheduledAt')).toHaveCount(0);
  });

  test('QA-056 programar sin fecha', async ({ page }) => {
    const writes = watchPostWrites(page);
    await page.goto('/publicaciones/nueva');
    await attach(page, files.image);
    await page.getByTestId('editor-schedule').click();
    await expect(page.getByTestId('error-scheduledAt')).toBeVisible();
    expect(writes).toEqual([]);
  });

  test('QA-057 imagen con relación de aspecto inválida', async ({ page }) => {
    const writes = watchPostWrites(page);
    await page.goto('/publicaciones/nueva');
    await attach(page, files.wide);
    await expect(page.getByTestId('media-error-0')).toContainText('relación de aspecto');
    await page.getByTestId('editor-publish-now').click();
    await expect(page.getByTestId('publish-confirm-dialog')).toHaveCount(0);
    expect(writes).toEqual([]);
    // En una story, cualquier aspecto es válido.
    await page.getByTestId('editor-type-story').check();
    await expect(page.getByTestId('media-error-0')).toHaveCount(0);
  });

  test('QA-058 vídeo demasiado corto en un reel y límites de duración de vídeo en carrusel', async ({ page }) => {
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-type-reel').check();
    await attach(page, files.short);
    await expect(page.getByTestId('media-error-0')).toContainText('3 s');

    // Vídeo de 65 s: válido en un reel (hasta 15 min)...
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-type-reel').check();
    await attach(page, files.long);
    await expect(page.getByTestId('media-error-0')).toHaveCount(0);

    // ...pero no en un carrusel (3-60 s).
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-type-carousel').check();
    await attach(page, [files.image, files.long]);
    await expect(page.getByTestId('media-error-1')).toContainText('3 y 60 s');
    await expect(page.getByTestId('media-error-0')).toHaveCount(0);
  });

  test('QA-059 colaboradores: máximo 3 y no en stories (cliente y servidor)', async ({ page, request }) => {
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-collaborators').fill('@a @b @c @d');
    await page.getByTestId('editor-save-draft').click();
    await expect(page.getByText('Máximo 3 colaboradores')).toBeVisible();

    const base = { accountId: account.id, action: 'draft' };
    const four = await apiSend<{ error: { details: { field: string }[] } }>(request, 'POST', '/api/posts', {
      ...base, type: 'image', collaborators: ['a', 'b', 'c', 'd'],
    });
    expect(four.status).toBe(422);
    expect(four.body.error.details.map((d) => d.field)).toContain('collaborators');
    const story = await apiSend(request, 'POST', '/api/posts', { ...base, type: 'story', collaborators: ['a'] });
    expect(story.status).toBe(422);
    const alt = await apiSend(request, 'POST', '/api/posts', { ...base, type: 'reel', altText: 'no admitido' });
    expect(alt.status).toBe(422);
  });

  test('QA-060 los errores de medios del servidor llevan field mediaIds.N y se muestran en el editor', async ({ page, request }) => {
    // Sin medios y publicar ahora por API: el servidor responde con details[].field = mediaIds.
    const res = await apiSend<{ error: { code: string; details: { field: string; message: string }[] } }>(request, 'POST', '/api/posts', {
      accountId: account.id, type: 'image', caption: 'sin medios', mediaIds: [], action: 'publish_now',
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.map((d) => d.field)).toContain('mediaIds');

    // En la interfaz, publicar ahora sin medios se bloquea con un mensaje visible.
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-publish-now').click();
    await expect(page.getByTestId('error-media')).toBeVisible();
    await expect(page.getByTestId('editor-form-error')).toBeVisible();
  });
});
