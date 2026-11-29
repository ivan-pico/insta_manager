import { expect, test } from '@playwright/test';
import {
  apiSend,
  attach,
  confirmPublishNow,
  createAccount,
  files,
  getPost,
  lastPostId,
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

/** Comprueba en el listado que la publicación pasa a «publicada» con enlace a Instagram. */
async function expectPublishedInList(page: import('@playwright/test').Page, postId: string) {
  await expect(page).toHaveURL(/\/publicaciones$/);
  const row = page.getByTestId(`post-row-${postId}`);
  await expect(row).toHaveAttribute('data-status', 'published', { timeout: 20_000 });
  const link = page.getByTestId(`post-permalink-${postId}`);
  await expect(link).toHaveAttribute('href', /^https:\/\/www\.instagram\.com\/p\/SIM/);
}

test.describe('Publicar ahora', () => {
  test('QA-020 imagen con texto, texto alternativo y colaboradores', async ({ page, request }) => {
    await page.goto('/publicaciones/nueva');
    await attach(page, files.image);
    await page.getByTestId('editor-caption').fill('Atardecer en la costa #viajes #playa con @amigo_1');
    await page.getByTestId('editor-alt-text').fill('Una playa al atardecer');
    await page.getByTestId('editor-collaborators').fill('@colab_uno, colab.dos');
    await expect(page.getByTestId('counter-hashtags')).toContainText('2/30');
    await expect(page.getByTestId('counter-mentions')).toContainText('1/20');
    await confirmPublishNow(page);

    const id = await lastPostId(request, account.id);
    await expectPublishedInList(page, id);
    const post = await getPost(request, id);
    expect(post.permalink).toMatch(/^https:\/\/www\.instagram\.com\/p\/SIM/);
    expect(post.publishedAt).not.toBeNull();
    expect(post.altText).toBe('Una playa al atardecer');
    expect(post.collaborators).toEqual(['colab_uno', 'colab.dos']);

    // Lo que recibió Instagram: la URL pública del medio (descargable) y los campos.
    const [published] = (await sim.state()).published;
    expect(published?.params.image_url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/media\/[a-f0-9]{32}\.jpg$/);
    expect(published?.params.caption).toBe('Atardecer en la costa #viajes #playa con @amigo_1');
    expect(published?.params.alt_text).toBe('Una playa al atardecer');
    expect(JSON.parse(published?.params.collaborators ?? '[]')).toEqual(['colab_uno', 'colab.dos']);
    // Cuota consumida
    expect((await sim.state()).quotaUsage).toBe(1);
  });

  test('QA-021 carrusel de imágenes y vídeo', async ({ page, request }) => {
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-type-carousel').check();
    await attach(page, [files.image, files.image2, files.reel]);
    await page.getByTestId('editor-caption').fill('Carrusel de prueba');
    await expect(page.getByTestId('media-item-2')).toBeVisible();
    // Reordenar: sube el vídeo a la primera posición.
    await page.getByTestId('media-up-2').click();
    await page.getByTestId('media-up-1').click();
    await confirmPublishNow(page);

    const id = await lastPostId(request, account.id);
    await expectPublishedInList(page, id);
    const [published] = (await sim.state()).published;
    expect(published?.params.media_type).toBe('CAROUSEL');
    expect(published?.children).toHaveLength(3);
    // Orden respetado: el vídeo va primero.
    expect(published?.children[0]?.video_url).toMatch(/\.mp4$/);
    expect(published?.children[1]?.image_url).toMatch(/\.jpg$/);
    expect(published?.children.every((c) => c.is_carousel_item === 'true')).toBe(true);
  });

  test('QA-022 reel sin compartir en el feed y con portada', async ({ page, request }) => {
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-type-reel').check();
    await attach(page, files.reel);
    await page.getByTestId('editor-share-to-feed').uncheck();
    await page.getByTestId('editor-cover-url').fill('https://example.com/portada.jpg');
    await page.getByTestId('editor-caption').fill('Mi primer reel #reels');
    await confirmPublishNow(page);

    const id = await lastPostId(request, account.id);
    await expectPublishedInList(page, id);
    const [published] = (await sim.state()).published;
    expect(published?.params).toMatchObject({
      media_type: 'REELS',
      share_to_feed: 'false',
      cover_url: 'https://example.com/portada.jpg',
    });
    expect(published?.params.video_url).toMatch(/\/media\/[a-f0-9]{32}\.mp4$/);
  });

  test('QA-023 story de imagen (9:16) y story de vídeo', async ({ page, request }) => {
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-type-story').check();
    await attach(page, files.story);
    await expect(page.getByTestId('editor-collaborators')).toHaveCount(0);
    await confirmPublishNow(page);
    const id = await lastPostId(request, account.id);
    await expectPublishedInList(page, id);

    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-type-story').check();
    await attach(page, files.reel);
    await confirmPublishNow(page);
    await expect(page).toHaveURL(/\/publicaciones$/);
    await expect.poll(async () => (await sim.state()).published.length, { timeout: 20_000 }).toBe(2);

    const [img, vid] = (await sim.state()).published;
    expect(img?.params.media_type).toBe('STORIES');
    expect(img?.params.image_url).toMatch(/\.jpg$/);
    expect(vid?.params.media_type).toBe('STORIES');
    expect(vid?.params.video_url).toMatch(/\.mp4$/);
    // Las stories no llevan texto ni colaboradores.
    expect(img?.params.caption).toBeUndefined();
    expect(img?.params.collaborators).toBeUndefined();
  });

  test('QA-024 borrador sin medios, completarlo y publicarlo ahora (PATCH con action)', async ({ page, request }) => {
    // Un borrador admite medios incompletos.
    await page.goto('/publicaciones/nueva');
    await page.getByTestId('editor-caption').fill('Borrador sin medios');
    await page.getByTestId('editor-save-draft').click();
    await expect(page).toHaveURL(/\/publicaciones$/);
    const id = await lastPostId(request, account.id);
    const draft = await getPost(request, id);
    expect(draft.status).toBe('draft');
    expect(draft.mediaIds).toEqual([]);

    // Se edita, se añade el medio y se publica ahora.
    await page.getByTestId(`post-edit-${id}`).click();
    await expect(page.getByTestId('editor-caption')).toHaveValue('Borrador sin medios');
    await attach(page, files.image);
    await confirmPublishNow(page);
    await expectPublishedInList(page, id);
    expect((await sim.state()).published).toHaveLength(1);
  });

  test('QA-025 publicar ahora sobre una publicación ya programada', async ({ page, request }) => {
    const up = await uploadMediaApi(request, files.image, account.id);
    const created = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
      accountId: account.id,
      type: 'image',
      caption: 'Programada para más tarde',
      mediaIds: [up.body.media.id],
      scheduledAt: new Date(Date.now() + 3 * 3600_000).toISOString(),
      action: 'schedule',
    });
    expect(created.status).toBe(201);
    const id = created.body.post.id;

    await page.goto(`/publicaciones/${id}`);
    await expect(page.getByTestId('editor-caption')).toHaveValue('Programada para más tarde');
    await confirmPublishNow(page);
    await expectPublishedInList(page, id);
    const post = await getPost(request, id);
    expect(post.scheduledAt).toBeNull();
    expect((await sim.state()).published).toHaveLength(1);
  });

  test('QA-026 una publicada no se puede editar, cancelar ni volver a publicar', async ({ page, request }) => {
    const up = await uploadMediaApi(request, files.image, account.id);
    const created = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
      accountId: account.id,
      type: 'image',
      caption: 'Ya publicada',
      mediaIds: [up.body.media.id],
      action: 'publish_now',
    });
    const id = created.body.post.id;
    await waitForStatus(request, id, 'published');

    await page.goto(`/publicaciones/${id}`);
    await expect(page.getByTestId('post-readonly')).toContainText('Ver en Instagram');
    for (const [method, url] of [
      ['PATCH', `/api/posts/${id}`],
      ['POST', `/api/posts/${id}/cancel`],
      ['POST', `/api/posts/${id}/publish`],
      ['POST', `/api/posts/${id}/retry`],
    ] as const) {
      const res = await apiSend<{ error: { code: string } }>(request, method, url, method === 'PATCH' ? { caption: 'x' } : undefined);
      expect(res.status, `${method} ${url}`).toBe(409);
      expect(res.body.error.code).toBe(method === 'PATCH' ? 'POST_NOT_EDITABLE' : 'INVALID_STATUS');
    }
    expect((await sim.state()).published).toHaveLength(1);
  });
});
