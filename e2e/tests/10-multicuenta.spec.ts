// Varias cuentas de Instagram a la vez (ver docs/MULTICUENTA.md): alta desde la interfaz, selector de cuenta,
// programar en cada una, aislamiento de listas / calendario / panel y publicación de ambas.
import { expect, test, type Page } from '@playwright/test';
import {
  apiSend,
  attach,
  createAccount,
  files,
  fillSchedule,
  inMinutes,
  lastPostId,
  sim,
  uniqueId,
  uploadMediaApi,
  useAccount,
  waitForStatus,
  type ApiAccount,
} from './helpers';

type UiAccount = ApiAccount & { token: string; igUserId: string; username: string; timezone: string };

async function addAccountViaUi(
  page: Page,
  v: { apiMode: 'instagram_login' | 'facebook_login'; timezone: string; kind: 'igt' | 'fbt' },
): Promise<UiAccount> {
  const id = uniqueId();
  const igUserId = `17841${id}`;
  const username = `multi_${id}`;
  const label = `Multi ${v.apiMode === 'instagram_login' ? 'IG' : 'FB'} ${id}`;
  const token = `${v.kind}_${igUserId}_${username}`;
  await page.goto('/cuentas');
  await page.getByTestId('account-add').click();
  await page.getByTestId('account-label').fill(label);
  await page.getByTestId('account-apiMode').selectOption(v.apiMode);
  await page.getByTestId('account-igUserId').fill(igUserId);
  await page.getByTestId('account-appId').fill('555000111');
  await page.getByTestId('account-appSecret').fill('secreto-multicuenta');
  await page.getByTestId('account-accessToken').fill(token);
  await page.getByTestId('account-timezone').selectOption(v.timezone);
  await page.getByTestId('account-save').click();
  await expect(page.getByTestId('toast-success').first()).toContainText('Cuenta añadida');

  const res = await page.request.get('/api/accounts');
  const { accounts } = (await res.json()) as { accounts: ApiAccount[] };
  const acc = accounts.find((a) => a.label === label);
  expect(acc, `no existe la cuenta ${label}`).toBeDefined();
  const card = page.getByTestId(`account-card-${acc!.id}`);
  await page.getByTestId(`account-verify-${acc!.id}`).click();
  await expect(card.getByTestId('account-status')).toHaveAttribute('data-status', 'ok');
  return { ...acc!, token, igUserId, username, timezone: v.timezone };
}

async function switchTo(page: Page, acc: UiAccount) {
  await page.getByTestId('account-switcher').selectOption(acc.id);
  await expect(page.getByTestId('account-switcher')).toHaveValue(acc.id);
}

async function scheduleInEditor(page: Page, acc: UiAccount, caption: string, image: string): Promise<{ id: string; when: Date }> {
  await page.goto('/publicaciones/nueva');
  // El editor propone la cuenta activa y muestra su zona horaria.
  await expect(page.getByTestId('editor-account')).toHaveValue(acc.id);
  await attach(page, image);
  await page.getByTestId('editor-caption').fill(caption);
  const when = inMinutes(5);
  await fillSchedule(page, when, acc.timezone);
  await expect(page.getByTestId('editor-schedule-summary')).toContainText(acc.timezone);
  await page.getByTestId('editor-schedule').click();
  await expect(page).toHaveURL(/\/calendario$/);
  return { id: await lastPostId(page.request, acc.id), when };
}

test.describe('Multicuenta', () => {
  test.beforeEach(async () => {
    await sim.reset();
  });
  test.afterEach(async () => {
    await sim.clock(0);
  });

  test('MC-01 dos cuentas (Instagram Login y Facebook Login): cada vista muestra solo lo de la cuenta activa y ambas publican', async ({ page, request }) => {
    test.setTimeout(120_000);
    const A = await addAccountViaUi(page, { apiMode: 'instagram_login', timezone: 'Europe/Madrid', kind: 'igt' });
    const B = await addAccountViaUi(page, { apiMode: 'facebook_login', timezone: 'Asia/Tokyo', kind: 'fbt' });

    // Las dos aparecen en la lista de cuentas y en el selector (con @usuario tras verificar).
    await page.goto('/cuentas');
    await expect(page.getByTestId(`account-card-${A.id}`)).toBeVisible();
    await expect(page.getByTestId(`account-card-${B.id}`)).toBeVisible();
    await expect(page.getByTestId('account-switcher').locator(`option[value="${A.id}"]`)).toHaveText(`@${A.username}`);
    await expect(page.getByTestId('account-switcher').locator(`option[value="${B.id}"]`)).toHaveText(`@${B.username}`);

    // Programar una publicación en cada cuenta cambiando de cuenta en el selector.
    await switchTo(page, A);
    const postA = await scheduleInEditor(page, A, `Texto de A ${A.username}`, files.image);
    await switchTo(page, B);
    const postB = await scheduleInEditor(page, B, `Texto de B ${B.username}`, files.image2);
    expect(postA.id).not.toBe(postB.id);

    // El servidor guarda a cada una con su cuenta y la hora elegida en SU zona horaria.
    for (const [acc, p] of [[A, postA], [B, postB]] as const) {
      const got = await (await request.get(`/api/posts/${p.id}`)).json();
      expect(got.post.accountId).toBe(acc.id);
      expect(Math.abs(Date.parse(got.post.scheduledAt) - p.when.getTime())).toBeLessThan(60_000);
    }

    // Cuenta activa = B: calendario, publicaciones y panel solo muestran lo de B.
    await expect(page.getByTestId(`calendar-post-${postB.id}`)).toBeVisible();
    await expect(page.getByTestId(`calendar-post-${postA.id}`)).toHaveCount(0);
    await expect(page.getByText('Horario: Asia/Tokyo')).toBeVisible();
    await page.goto('/publicaciones');
    await expect(page.getByTestId(`post-row-${postB.id}`)).toBeVisible();
    await expect(page.getByTestId(`post-row-${postA.id}`)).toHaveCount(0);
    await page.goto('/');
    await expect(page.getByTestId('dashboard-upcoming').getByTestId(`post-summary-${postB.id}`)).toBeVisible();
    await expect(page.getByTestId(`post-summary-${postA.id}`)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(`@${B.username}`);

    // La selección sobrevive a recargar.
    await page.reload();
    await expect(page.getByTestId('account-switcher')).toHaveValue(B.id);
    await expect(page.getByTestId(`post-summary-${postB.id}`)).toBeVisible();

    // Cambiar a A, sin recargar, invierte las tres vistas.
    await switchTo(page, A);
    await expect(page.getByTestId(`post-summary-${postA.id}`)).toBeVisible();
    await expect(page.getByTestId(`post-summary-${postB.id}`)).toHaveCount(0);
    await page.getByTestId('nav-posts').click();
    await expect(page.getByTestId(`post-row-${postA.id}`)).toBeVisible();
    await expect(page.getByTestId(`post-row-${postB.id}`)).toHaveCount(0);
    await page.getByTestId('nav-calendar').click();
    await expect(page.getByTestId(`calendar-post-${postA.id}`)).toBeVisible();
    await expect(page.getByTestId(`calendar-post-${postB.id}`)).toHaveCount(0);
    await expect(page.getByText('Horario: Europe/Madrid')).toBeVisible();

    // La API interna filtra igual.
    const listA = (await (await request.get(`/api/posts?accountId=${A.id}`)).json()).posts as { id: string }[];
    expect(listA.map((p) => p.id)).toEqual([postA.id]);

    // Ambas publican, cada una con su token y su igUserId, sin mezclar textos.
    await sim.clock(10 * 60_000);
    await waitForStatus(request, postA.id, 'published', 30_000);
    await waitForStatus(request, postB.id, 'published', 30_000);
    const state = await sim.state();
    expect(state.published).toHaveLength(2);
    const byUser = Object.fromEntries(state.published.map((p) => [p.params.caption, p]));
    expect(Object.keys(byUser).sort()).toEqual([`Texto de A ${A.username}`, `Texto de B ${B.username}`].sort());
    for (const acc of [A, B]) {
      const containers = state.requests.filter((r) => r.method === 'POST' && r.path.endsWith('/media') && r.token === acc.token);
      expect(containers).toHaveLength(1);
      expect(containers[0]!.path).toContain(`/${acc.igUserId}/media`);
      expect(containers[0]!.params.caption).toContain(acc.username);
      const pub = state.requests.filter((r) => r.path.endsWith('/media_publish') && r.token === acc.token);
      expect(pub).toHaveLength(1);
      expect(pub[0]!.path).toContain(`/${acc.igUserId}/media_publish`);
    }
    // Cada modo usó su forma de verificar la cuenta: /me (Instagram Login) o /{igUserId} (Facebook Login).
    expect(state.requests.some((r) => r.token === A.token && r.path.endsWith('/me'))).toBe(true);
    expect(state.requests.some((r) => r.token === B.token && r.path.endsWith(`/${B.igUserId}`))).toBe(true);
    expect(state.requests.some((r) => r.token === B.token && r.path.endsWith('/me'))).toBe(false);

    // Panel: lo publicado de A está solo en A.
    await page.goto('/');
    await expect(page.getByTestId('dashboard-published').getByTestId(`post-summary-${postA.id}`)).toBeVisible();
    await expect(page.getByTestId(`post-summary-${postB.id}`)).toHaveCount(0);
  });

  test('MC-02 un fallo en una cuenta (token caducado) no afecta a la publicación de la otra', async ({ page, request }) => {
    const good = await createAccount(request, { apiMode: 'instagram_login' });
    // La cuenta se verifica con un token válido; después se sustituye por uno caducado (como si caducara).
    const bad = await createAccount(request, { apiMode: 'facebook_login' });
    const posts: Record<string, string> = {};
    for (const acc of [bad, good]) {
      const up = await uploadMediaApi(request, files.image, acc.id);
      const res = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
        accountId: acc.id,
        type: 'image',
        caption: `de ${acc.igUsername}`,
        mediaIds: [up.body.media.id],
        scheduledAt: inMinutes(5).toISOString(),
        action: 'schedule',
      });
      expect(res.status).toBe(201);
      posts[acc.id] = res.body.post.id;
    }
    const expired = await apiSend(request, 'PATCH', `/api/accounts/${bad.id}`, { accessToken: `igx_${bad.igUserId}_${bad.igUsername}` });
    expect(expired.status).toBe(200);
    await sim.clock(10 * 60_000);
    await waitForStatus(request, posts[good.id]!, 'published', 30_000);
    const failed = await waitForStatus(request, posts[bad.id]!, 'failed', 30_000);
    expect(failed.lastError).toContain('Session has expired');

    await useAccount(page, bad.id);
    await page.goto('/');
    await expect(page.getByTestId('dashboard-errors').getByTestId(`post-summary-${posts[bad.id]}`)).toBeVisible();
    await expect(page.getByTestId(`post-summary-${posts[good.id]}`)).toHaveCount(0);
    await expect(page.getByTestId('account-switcher').locator(`option[value="${bad.id}"]`)).toContainText('(error)');
    await expect(page.getByTestId('account-switcher').locator(`option[value="${good.id}"]`)).not.toContainText('(error)');
  });

  test('MC-03 si la cuenta seleccionada se borra, la web pasa a otra cuenta existente y sus publicaciones se borran con ella', async ({ page, request }) => {
    const keep = await createAccount(request, { label: `Conservar ${uniqueId()}` });
    const drop = await createAccount(request, { label: `Borrar ${uniqueId()}` });
    const up = await uploadMediaApi(request, files.image, drop.id);
    const res = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
      accountId: drop.id,
      type: 'image',
      caption: 'se irá con la cuenta',
      mediaIds: [up.body.media.id],
      scheduledAt: inMinutes(30).toISOString(),
      action: 'schedule',
    });
    expect(res.status).toBe(201);

    await useAccount(page, drop.id);
    await page.goto('/cuentas');
    await page.getByTestId(`account-delete-${drop.id}`).click();
    await page.getByTestId('confirm-dialog').getByTestId('confirm-accept').click();
    await expect(page.getByTestId(`account-card-${drop.id}`)).toHaveCount(0);

    // Las publicaciones programadas de la cuenta borrada desaparecen; la otra cuenta no se toca.
    expect((await request.get(`/api/posts/${res.body.post.id}`)).status()).toBe(404);
    expect((await request.get(`/api/accounts/${keep.id}`)).ok()).toBe(true);
    // El selector ya no ofrece la cuenta borrada y el valor guardado obsoleto no rompe la web.
    await page.goto('/');
    await expect(page.getByTestId('account-switcher').locator(`option[value="${drop.id}"]`)).toHaveCount(0);
    await expect(page.getByTestId('account-switcher')).not.toHaveValue(drop.id);
  });

  // BUG-MC-1: un igUserId solo puede darse de alta una vez (409 ACCOUNT_DUPLICATE), por API y desde la interfaz.
  test('BUG-MC-1 dar de alta dos veces la misma cuenta de Instagram se rechaza', async ({ page, request }) => {
    const first = await createAccount(request, { apiMode: 'instagram_login', verify: false });
    const dup = await apiSend<{ error: { code: string } }>(request, 'POST', '/api/accounts', {
      label: `Duplicada ${uniqueId()}`,
      igUserId: first.igUserId,
      appId: '1',
      accessToken: first.token,
      apiMode: 'instagram_login',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ACCOUNT_DUPLICATE');

    // Desde la interfaz el error sale en el formulario.
    await page.goto('/cuentas');
    await page.getByTestId('account-add').click();
    await page.getByTestId('account-label').fill('Otra vez la misma');
    await page.getByTestId('account-apiMode').selectOption('instagram_login');
    await page.getByTestId('account-igUserId').fill(first.igUserId);
    await page.getByTestId('account-appId').fill('555000111');
    await page.getByTestId('account-appSecret').fill('secreto');
    await page.getByTestId('account-accessToken').fill(first.token);
    await page.getByTestId('account-save').click();
    await expect(page.getByTestId('account-form-error')).toContainText('Ya existe una cuenta con ese ID');
  });

  test('BUG-MC-2 los medios subidos desde la web llevan la cuenta y otra cuenta no puede usarlos', async ({ page, request }) => {
    const A = await createAccount(request);
    const B = await createAccount(request);
    await useAccount(page, A.id);
    await page.goto('/publicaciones/nueva');
    await attach(page, files.image);
    await page.getByTestId('editor-caption').fill('medio de A');
    await page.getByTestId('editor-save-draft').click();
    await expect(page).toHaveURL(/\/publicaciones$/);
    const postId = await lastPostId(request, A.id);
    const post = (await (await request.get(`/api/posts/${postId}`)).json()) as { media: { id: string; accountId: string }[] };
    expect(post.media[0]!.accountId).toBe(A.id);
    const res = await apiSend<{ error: { details: { message: string }[] } }>(request, 'POST', '/api/posts', {
      accountId: B.id,
      type: 'image',
      caption: 'robo',
      mediaIds: [post.media[0]!.id],
      action: 'draft',
    });
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body.error.details)).toContain('otra cuenta');
  });

  test('BUG-MC-4 borrar una cuenta avisa de lo que se pierde y borra también sus medios', async ({ page, request }) => {
    const drop = await createAccount(request, { label: `Con datos ${uniqueId()}` });
    const up = await uploadMediaApi(request, files.image, drop.id);
    const res = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
      accountId: drop.id,
      type: 'image',
      caption: 'pendiente',
      mediaIds: [up.body.media.id],
      scheduledAt: inMinutes(30).toISOString(),
      action: 'schedule',
    });
    expect(res.status).toBe(201);
    const usage = await (await request.get(`/api/accounts/${drop.id}/usage`)).json();
    expect(usage).toMatchObject({ pendingPosts: 1, mediaCount: 1 });

    await page.goto('/cuentas');
    await page.getByTestId(`account-delete-${drop.id}`).click();
    await expect(page.getByTestId(`account-usage-pending-${drop.id}`)).toContainText('1 publicación pendiente');
    await expect(page.getByTestId(`account-usage-media-${drop.id}`)).toContainText('1 medio');
    await page.getByTestId('confirm-accept').click();
    await expect(page.getByTestId(`account-card-${drop.id}`)).toHaveCount(0);
    expect((await request.get(`/api/media/${up.body.media.id}`)).status()).toBe(404);
  });

  test('«Todas las cuentas» muestra el nombre de la cuenta en Publicaciones, Calendario y Panel', async ({ page, request }) => {
    const A = await createAccount(request);
    const B = await createAccount(request);
    const ids: Record<string, string> = {};
    for (const [acc, file] of [[A, files.image], [B, files.image2]] as const) {
      const up = await uploadMediaApi(request, file, acc.id);
      const res = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
        accountId: acc.id,
        type: 'image',
        caption: `todas ${acc.igUsername}`,
        mediaIds: [up.body.media.id],
        scheduledAt: inMinutes(60).toISOString(),
        action: 'schedule',
      });
      ids[acc.id] = res.body.post.id;
    }
    await useAccount(page, 'all');
    await page.goto('/publicaciones');
    await expect(page.getByTestId('account-switcher')).toHaveValue('all');
    for (const acc of [A, B]) {
      await expect(page.getByTestId(`post-account-${ids[acc.id]}`)).toContainText(`@${acc.username ?? acc.igUsername}`);
    }
    await page.goto('/calendario');
    for (const acc of [A, B]) {
      await expect(page.getByTestId(`calendar-account-${ids[acc.id]}`)).toBeVisible();
    }
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Todas las cuentas');
    for (const acc of [A, B]) {
      await expect(page.getByTestId('dashboard-upcoming').getByTestId(`account-tag-${ids[acc.id]}`)).toBeVisible();
    }
  });

  test('ACCOUNT_NOT_READY: no se programa ni publica en una cuenta sin verificar o en error; el editor avisa', async ({ page, request }) => {
    const unverified = await createAccount(request, { verify: false });
    const up = await uploadMediaApi(request, files.image, unverified.id);
    const res = await apiSend<{ error: { code: string } }>(request, 'POST', '/api/posts', {
      accountId: unverified.id,
      type: 'image',
      caption: 'no debe salir',
      mediaIds: [up.body.media.id],
      scheduledAt: inMinutes(30).toISOString(),
      action: 'schedule',
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('ACCOUNT_NOT_READY');
    await useAccount(page, unverified.id);
    await page.goto('/publicaciones/nueva');
    await expect(page.getByTestId('editor-account-not-ready')).toContainText('aún no está verificada');
    await expect(page.getByTestId('editor-schedule')).toBeDisabled();
    await expect(page.getByTestId('editor-publish-now')).toBeDisabled();
    await expect(page.getByTestId('editor-save-draft')).toBeEnabled();
  });

  test('un rate limit pausa solo esa cuenta: su publicación se reprograma y la otra publica', async ({ page, request }) => {
    const limited = await createAccount(request);
    const other = await createAccount(request);
    const posts: Record<string, string> = {};
    for (const acc of [limited, other]) {
      const up = await uploadMediaApi(request, files.image, acc.id);
      const res = await apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
        accountId: acc.id,
        type: 'image',
        caption: `pausa ${acc.igUsername}`,
        mediaIds: [up.body.media.id],
        scheduledAt: inMinutes(5).toISOString(),
        action: 'schedule',
      });
      posts[acc.id] = res.body.post.id;
    }
    await sim.rules({
      op: 'create_container',
      match: { caption: `pausa ${limited.igUsername}` },
      times: -1,
      http: 400,
      error: { message: 'Application request limit reached', code: 4 },
    });
    await sim.clock(10 * 60_000);
    await waitForStatus(request, posts[other.id]!, 'published', 30_000);
    await expect
      .poll(async () => ((await (await request.get(`/api/accounts/${limited.id}`)).json()) as { account: { pausedUntil: string | null } }).account.pausedUntil, { timeout: 30_000 })
      .not.toBeNull();
    const post = await waitForStatus(request, posts[limited.id]!, 'scheduled', 30_000);
    expect(post.attempts).toBe(0);
    expect(post.lastError).toContain('en pausa');
    await useAccount(page, limited.id);
    await page.goto('/cuentas');
    await expect(page.getByTestId(`account-paused-${limited.id}`)).toBeVisible();
  });
});
