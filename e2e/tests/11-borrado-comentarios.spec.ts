// Borrar publicaciones de Instagram (solo Facebook Login) y gestionar comentarios (v0.3.0).
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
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

type IgMedia = { id: string; igMediaId: string; caption: string };

const igMedia = async (request: APIRequestContext, accountId: string) =>
  ((await (await request.get(`/api/instagram-media?accountId=${accountId}`)).json()) as { media: IgMedia[] }).media;

async function syncAccount(request: APIRequestContext, acc: TestAccount) {
  const res = await apiSend(request, 'POST', `/api/accounts/${acc.id}/sync-media`);
  expect(res.status).toBe(200);
}

/** Publica ya una imagen en la cuenta y espera a que esté publicada. */
async function publishNow(request: APIRequestContext, acc: TestAccount, caption: string) {
  const up = await uploadMediaApi(request, files.image, acc.id);
  const res = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
    accountId: acc.id,
    type: 'image',
    caption,
    mediaIds: [up.body.media.id],
    action: 'publish_now',
  });
  expect(res.status).toBe(201);
  return waitForStatus(request, res.body.post.id, 'published', 30_000);
}

/** Abre el diálogo de borrado, comprueba la confirmación fuerte y confirma. */
async function confirmDelete(page: Page, testId: string) {
  await page.getByTestId(testId).click();
  const dialog = page.getByTestId('delete-ig-dialog');
  await expect(dialog.getByTestId('delete-ig-warning')).toContainText('irreversible');
  await expect(dialog.getByTestId('delete-ig-caption')).not.toBeEmpty();
  await expect(dialog.getByTestId('delete-ig-date')).toContainText('Publicada el');
  const accept = dialog.getByTestId('confirm-accept');
  await expect(accept).toBeDisabled();
  await dialog.getByTestId('delete-ig-input').fill('borrar');
  await expect(accept).toBeDisabled();
  await dialog.getByTestId('delete-ig-input').fill('BORRAR');
  await expect(accept).toBeEnabled();
  await accept.click();
  return dialog;
}

test.beforeEach(async () => {
  await sim.reset();
});

test.describe('Borrar de Instagram', () => {
  test('DEL-01 borrar una publicación sincronizada (Facebook Login)', async ({ page, request }) => {
    const acc = await createAccount(request, { apiMode: 'facebook_login' });
    await sim.seedProfile(acc.igUserId, [{ caption: 'Para borrar #adiós' }, { caption: 'Se queda' }]);
    await syncAccount(request, acc);
    const [target, keep] = await igMedia(request, acc.id);

    await useAccount(page, acc.id);
    await page.goto('/publicaciones');
    await expect(page.getByTestId(`ig-row-${target!.id}`)).toBeVisible();
    await expect(page.getByTestId(`delete-ig-${keep!.id}`)).toBeVisible();
    await confirmDelete(page, `delete-ig-${target!.id}`);

    await expect(page.getByTestId(`ig-row-${target!.id}`)).toHaveCount(0);
    await expect(page.getByTestId('toast-success').filter({ hasText: 'borrada de Instagram' })).toBeVisible();
    await expect(page.getByTestId(`ig-row-${keep!.id}`)).toBeVisible();

    const state = await sim.state();
    expect(state.deleted).toEqual([{ id: target!.igMediaId, kind: 'media', method: 'DELETE' }]);
    const del = state.requests.find((r) => r.method === 'DELETE')!;
    expect(del.token).toBe(acc.token);
    expect(del.path).toContain(`/${target!.igMediaId}`);

    // La API ya no la lista y otra sincronización no la trae de vuelta.
    expect((await igMedia(request, acc.id)).map((m) => m.id)).toEqual([keep!.id]);
    await syncAccount(request, acc);
    expect((await igMedia(request, acc.id)).map((m) => m.caption)).toEqual(['Se queda']);
  });

  test('DEL-02 borrar un post creado en la app: queda marcado «Borrada de Instagram» y se conserva el historial', async ({ page, request }) => {
    const acc = await createAccount(request, { apiMode: 'facebook_login' });
    const post = await publishNow(request, acc, 'Creada en la app');
    await useAccount(page, acc.id);
    await page.goto('/publicaciones');
    await confirmDelete(page, `delete-ig-${post.id}`);

    await expect(page.getByTestId(`post-deleted-ig-${post.id}`)).toContainText('Borrada de Instagram');
    await expect(page.getByTestId(`delete-ig-${post.id}`)).toHaveCount(0);
    const after = await getPost(request, post.id);
    expect(after.status).toBe('published');
    expect(after.deletedOnInstagramAt).toBeTruthy();
    expect((await sim.state()).published).toHaveLength(0);
    expect((await sim.state()).deleted).toHaveLength(1);

    await page.goto(`/publicaciones/${post.id}`);
    await expect(page.getByTestId('post-deleted-on-instagram')).toBeVisible();
    await expect(page.getByTestId('comments-panel')).toHaveCount(0);

    // Repetir el borrado por API → 409.
    const again = await apiSend<{ error: { code: string } }>(request, 'POST', `/api/posts/${post.id}/delete-on-instagram`, { confirm: 'BORRAR' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('ALREADY_DELETED_ON_INSTAGRAM');
  });

  test('DEL-03 con Instagram Login no hay botón y la API lo rechaza sin llamar a Instagram', async ({ page, request }) => {
    const acc = await createAccount(request, { apiMode: 'instagram_login' });
    await sim.seedProfile(acc.igUserId, [{ caption: 'Con Instagram Login' }]);
    await syncAccount(request, acc);
    const [item] = await igMedia(request, acc.id);
    const post = await publishNow(request, acc, 'Post con Instagram Login');

    await useAccount(page, acc.id);
    await page.goto('/publicaciones');
    await expect(page.getByTestId(`ig-row-${item!.id}`)).toBeVisible();
    await expect(page.getByTestId(`delete-ig-${item!.id}`)).toHaveCount(0);
    await expect(page.getByTestId(`delete-ig-${post.id}`)).toHaveCount(0);
    await page.goto(`/instagram/${item!.id}`);
    await expect(page.getByTestId('delete-ig-unsupported')).toContainText('Instagram Login');
    await page.goto(`/publicaciones/${post.id}`);
    await expect(page.getByTestId('delete-ig-unsupported')).toBeVisible();

    const res = await apiSend<{ error: { code: string } }>(request, 'DELETE', `/api/instagram-media/${item!.id}`, { confirm: 'BORRAR' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('DELETE_UNSUPPORTED_MODE');
    const res2 = await apiSend<{ error: { code: string } }>(request, 'POST', `/api/posts/${post.id}/delete-on-instagram`, { confirm: 'BORRAR' });
    expect(res2.body.error.code).toBe('DELETE_UNSUPPORTED_MODE');
    expect((await sim.state()).requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);
  });

  test('DEL-04 la API exige confirm: "BORRAR"', async ({ request }) => {
    const acc = await createAccount(request, { apiMode: 'facebook_login' });
    await sim.seedProfile(acc.igUserId, [{ caption: 'Intocable' }]);
    await syncAccount(request, acc);
    const [item] = await igMedia(request, acc.id);
    for (const body of [undefined, {}, { confirm: 'si' }]) {
      const res = await apiSend<{ error: { code: string } }>(request, 'DELETE', `/api/instagram-media/${item!.id}`, body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('CONFIRMATION_REQUIRED');
    }
    expect((await sim.state()).requests.filter((r) => r.method === 'DELETE')).toHaveLength(0);
    expect(await igMedia(request, acc.id)).toHaveLength(1);
  });

  test('DEL-05 errores de Instagram: permiso que falta y elemento no borrable; se puede reintentar', async ({ page, request }) => {
    const acc = await createAccount(request, { apiMode: 'facebook_login' });
    await sim.seedProfile(acc.igUserId, [{ caption: 'Con errores' }]);
    await syncAccount(request, acc);
    const [item] = await igMedia(request, acc.id);
    await sim.rules(
      { op: 'delete_media', times: 1, http: 403, error: { message: '(#10) Application does not have permission', code: 10 } },
      { op: 'delete_media', times: 1, http: 400, error: { message: 'Media type not supported', code: -1, error_subcode: 2207073 } },
    );

    await useAccount(page, acc.id);
    await page.goto('/publicaciones');
    let dialog = await confirmDelete(page, `delete-ig-${item!.id}`);
    await expect(dialog.getByTestId('delete-ig-error')).toHaveText(
      'Falta el permiso instagram_manage_contents en la app de Meta; añádelo y genera un token nuevo',
    );
    await expect(page.getByTestId(`ig-row-${item!.id}`)).toBeVisible();
    // Segundo intento en el mismo diálogo: ahora el error es de tipo de elemento no borrable.
    await dialog.getByTestId('confirm-accept').click();
    await expect(dialog.getByTestId('delete-ig-error')).toContainText('carrusel');
    // Tercer intento: sin regla de fallo, se borra.
    await dialog.getByTestId('confirm-accept').click();
    await expect(page.getByTestId(`ig-row-${item!.id}`)).toHaveCount(0);
    dialog = page.getByTestId('delete-ig-dialog');
    await expect(dialog).toHaveCount(0);
    expect((await sim.state()).deleted).toHaveLength(1);
  });
});

test.describe('Comentarios', () => {
  test('COM-01 responder, ocultar, mostrar y borrar comentarios de un post de la app', async ({ page, request }) => {
    const acc = await createAccount(request, { apiMode: 'facebook_login' });
    const post = await publishNow(request, acc, 'Con comentarios');
    await sim.seedComments(post.igMediaId!, [
      { text: '¡Qué buena foto!', username: 'ana', replies: [{ text: 'Gracias', username: 'otra' }] },
      { text: 'Compra seguidores aquí', username: 'bot' },
    ]);
    const comments = (await sim.state()).comments[post.igMediaId!]!;
    const [first, spam] = comments;

    await useAccount(page, acc.id);
    await page.goto(`/publicaciones/${post.id}`);
    const panel = page.getByTestId('comments-panel');
    await expect(panel.getByTestId(`comment-text-${first!.id}`)).toHaveText('¡Qué buena foto!');
    await expect(panel.getByTestId(`comment-replies-${first!.id}`)).toContainText('Gracias');

    // Responder
    await panel.getByTestId(`comment-reply-btn-${first!.id}`).click();
    await panel.getByTestId(`comment-reply-input-${first!.id}`).fill('¡Gracias a ti!');
    await panel.getByTestId(`comment-reply-send-${first!.id}`).click();
    await expect(panel.getByTestId(`comment-replies-${first!.id}`)).toContainText('¡Gracias a ti!');
    let state = await sim.state();
    expect(state.comments[post.igMediaId!]![0]!.replies!.data.map((r) => r.text)).toEqual(['Gracias', '¡Gracias a ti!']);

    // Ocultar y volver a mostrar
    await panel.getByTestId(`comment-hide-${spam!.id}`).click();
    await expect(panel.getByTestId(`comment-hidden-${spam!.id}`)).toBeVisible();
    expect((await sim.state()).comments[post.igMediaId!]![1]!.hidden).toBe(true);
    await panel.getByTestId(`comment-hide-${spam!.id}`).click();
    await expect(panel.getByTestId(`comment-hidden-${spam!.id}`)).toHaveCount(0);
    expect((await sim.state()).comments[post.igMediaId!]![1]!.hidden).toBe(false);

    // Borrar con confirmación (cancelar no borra)
    await panel.getByTestId(`comment-delete-${spam!.id}`).click();
    await page.getByTestId('comment-delete-dialog').getByTestId('confirm-cancel').click();
    await expect(panel.getByTestId(`comment-${spam!.id}`)).toBeVisible();
    await panel.getByTestId(`comment-delete-${spam!.id}`).click();
    await page.getByTestId('comment-delete-dialog').getByTestId('confirm-accept').click();
    await expect(panel.getByTestId(`comment-${spam!.id}`)).toHaveCount(0);
    state = await sim.state();
    expect(state.deleted).toEqual([{ id: spam!.id, kind: 'comment', method: 'DELETE' }]);
    expect(state.comments[post.igMediaId!]).toHaveLength(1);
  });

  test('COM-02 los comentarios también funcionan con Instagram Login (publicación sincronizada) y muestran el error de permiso', async ({ page, request }) => {
    const acc = await createAccount(request, { apiMode: 'instagram_login' });
    await sim.seedProfile(acc.igUserId, [{ caption: 'Sincronizada' }]);
    await syncAccount(request, acc);
    const [item] = await igMedia(request, acc.id);
    await sim.seedComments(item!.igMediaId, [{ text: 'Hola desde Instagram Login', username: 'luis' }]);
    const [c] = (await sim.state()).comments[item!.igMediaId]!;

    await useAccount(page, acc.id);
    await page.goto(`/instagram/${item!.id}`);
    await expect(page.getByTestId(`comment-text-${c!.id}`)).toHaveText('Hola desde Instagram Login');
    await page.getByTestId(`comment-hide-${c!.id}`).click();
    await expect(page.getByTestId(`comment-hidden-${c!.id}`)).toBeVisible();

    // Permiso que falta al leer: el panel muestra el mensaje del permiso de Instagram Login.
    await sim.rules({ op: 'list_comments', times: 1, http: 403, error: { message: '(#200) Requires permission', code: 200 } });
    await page.reload();
    await expect(page.getByTestId('comments-error')).toContainText('instagram_business_manage_comments');
  });
});
