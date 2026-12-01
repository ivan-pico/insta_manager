import { expect, test, type Page } from '@playwright/test';
import { apiSend, createAccount, sim, uniqueId, type ApiAccount } from './helpers';

test.beforeEach(async () => {
  await sim.reset();
});

async function fillAccountForm(
  page: Page,
  v: { label: string; apiMode: 'instagram_login' | 'facebook_login'; igUserId: string; token: string; secret: string },
) {
  await page.goto('/cuentas');
  await page.getByTestId('account-add').click();
  await page.getByTestId('account-label').fill(v.label);
  await page.getByTestId('account-apiMode').selectOption(v.apiMode);
  await page.getByTestId('account-igUserId').fill(v.igUserId);
  await page.getByTestId('account-appId').fill('555000111');
  await page.getByTestId('account-appSecret').fill(v.secret);
  await page.getByTestId('account-accessToken').fill(v.token);
  await page.getByTestId('account-timezone').selectOption('Europe/Madrid');
  await page.getByTestId('account-save').click();
}

async function accountByLabel(page: Page, label: string): Promise<ApiAccount> {
  const res = await page.request.get('/api/accounts');
  const { accounts } = (await res.json()) as { accounts: ApiAccount[] };
  const found = accounts.find((a) => a.label === label);
  expect(found, `no existe la cuenta ${label}`).toBeDefined();
  return found!;
}

test.describe('Cuentas', () => {
  test('el formulario de nueva cuenta propone Facebook / Unified Login por defecto', async ({ page }) => {
    await page.goto('/cuentas');
    await page.getByTestId('account-add').click();
    await expect(page.getByTestId('account-apiMode')).toHaveValue('facebook_login');
  });

  test('QA-010 añadir cuenta Instagram Login, probar conexión y que los secretos no vuelvan al navegador', async ({ page }) => {
    const id = uniqueId();
    const igUserId = `17841${id}`;
    const token = `igt_${igUserId}_cuenta_${id}`;
    const secret = `SECRETO-DE-APP-${id}`;
    const label = `IG Login ${id}`;

    // Se registran todas las respuestas de la API y el HTML que ve el navegador.
    const bodies: string[] = [];
    page.on('response', async (res) => {
      if (res.url().includes('/api/')) bodies.push(await res.text().catch(() => ''));
    });

    await fillAccountForm(page, { label, apiMode: 'instagram_login', igUserId, token, secret });
    await expect(page.getByTestId('toast-success').first()).toContainText('Cuenta añadida');
    const account = await accountByLabel(page, label);
    const card = page.getByTestId(`account-card-${account.id}`);
    await expect(card).toBeVisible();
    await expect(card.getByTestId('account-status')).toHaveAttribute('data-status', 'unverified');

    await page.getByTestId(`account-verify-${account.id}`).click();
    await expect(card.getByTestId('account-status')).toHaveAttribute('data-status', 'ok');
    await expect(card.getByRole('heading', { name: `@cuenta_${id}` })).toBeVisible();
    await expect(card).toContainText(/1\.?234 seguidores/);
    // Cuota que informa el simulador (x/100).
    await expect(page.getByTestId(`account-quota-${account.id}`)).toContainText('0/100');

    // Secretos: nunca en las respuestas JSON ni en el DOM.
    const apiJson = await (await page.request.get(`/api/accounts/${account.id}`)).text();
    for (const text of [...bodies, apiJson, await page.content()]) {
      expect(text).not.toContain(token);
      expect(text).not.toContain(secret);
    }
    const dto = JSON.parse(apiJson).account as Record<string, unknown>;
    expect(dto).toMatchObject({ hasAppSecret: true, hasAccessToken: true, apiMode: 'instagram_login', status: 'ok' });
    expect(dto).not.toHaveProperty('accessToken');
    expect(dto).not.toHaveProperty('appSecret');

    // Al editar, los campos secretos no se rellenan con el valor guardado.
    await page.getByTestId(`account-edit-${account.id}`).click();
    await expect(page.getByTestId('account-accessToken')).toHaveValue('');
    await expect(page.getByTestId('account-appSecret')).toHaveValue('');
  });

  test('QA-011 añadir cuenta Facebook Login y probar conexión', async ({ page }) => {
    const id = uniqueId();
    const igUserId = `17841${id}`;
    const label = `FB Login ${id}`;
    await fillAccountForm(page, { label, apiMode: 'facebook_login', igUserId, token: `fbt_${igUserId}_tienda_${id}`, secret: 'secreto' });
    await expect(page.getByTestId('toast-success').first()).toContainText('Cuenta añadida');
    const account = await accountByLabel(page, label);
    const card = page.getByTestId(`account-card-${account.id}`);
    await page.getByTestId(`account-verify-${account.id}`).click();
    await expect(card.getByTestId('account-status')).toHaveAttribute('data-status', 'ok');
    await expect(card.getByRole('heading', { name: `@tienda_${id}` })).toBeVisible();
    await expect(card).toContainText(/4\.?321 seguidores/);
    // El token de Facebook Login no se renueva desde la API.
    await expect(page.getByTestId(`account-refresh-${account.id}`)).toBeDisabled();
    const res = await apiSend<{ error: { code: string } }>(page.request, 'POST', `/api/accounts/${account.id}/refresh-token`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('TOKEN_REFRESH_UNSUPPORTED');
  });

  test('QA-012 renovar token (Instagram Login) guarda el token nuevo y la caducidad', async ({ page }) => {
    const account = await createAccount(page.request);
    await page.goto('/cuentas');
    const card = page.getByTestId(`account-card-${account.id}`);
    await expect(card).toContainText('caducidad del token desconocida');
    await expect(page.getByTestId(`account-refresh-${account.id}`)).toBeEnabled();
    await page.getByTestId(`account-refresh-${account.id}`).click();
    await expect(page.getByTestId('toast-success').filter({ hasText: 'Token renovado' })).toBeVisible();
    await expect(card).toContainText('token hasta');
    const state = await sim.state();
    expect(state.refreshes).toBe(1);
    // La siguiente llamada usa el token renovado.
    await page.getByTestId(`account-verify-${account.id}`).click();
    await expect(page.getByTestId('toast-success').filter({ hasText: 'Conexión correcta' })).toBeVisible();
    const last = (await sim.state()).requests.filter((r) => r.path.endsWith('/me')).at(-1);
    expect(last?.token).toBe(`${account.token}_r1`);
    const dto = (await (await page.request.get(`/api/accounts/${account.id}`)).json()) as { account: { tokenExpiresAt: string } };
    expect(Date.parse(dto.account.tokenExpiresAt)).toBeGreaterThan(Date.now() + 50 * 86_400_000);
  });

  test('QA-013 token caducado: probar conexión falla y la cuenta queda en error', async ({ page }) => {
    const account = await createAccount(page.request, { tokenKind: 'igx', verify: false });
    await page.goto('/cuentas');
    await page.getByTestId(`account-verify-${account.id}`).click();
    await expect(page.getByTestId('toast-error').first()).toContainText('Session has expired');
    const card = page.getByTestId(`account-card-${account.id}`);
    await expect(card.getByTestId('account-status')).toHaveAttribute('data-status', 'error');
    await expect(page.getByTestId(`account-alert-${account.id}`)).toContainText('Session has expired');
  });

  test('QA-014 el token de otra cuenta se detecta (ACCOUNT_MISMATCH)', async ({ page }) => {
    const account = await createAccount(page.request, { verify: false });
    // El token del simulador lleva otro user_id distinto al configurado.
    const patch = await apiSend(page.request, 'PATCH', `/api/accounts/${account.id}`, { igUserId: '999000999' });
    expect(patch.status).toBe(200);
    const res = await apiSend<{ error: { code: string } }>(page.request, 'POST', `/api/accounts/${account.id}/verify`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('ACCOUNT_MISMATCH');
  });

  test('QA-015 editar y eliminar una cuenta', async ({ page }) => {
    const account = await createAccount(page.request, { verify: false });
    await page.goto('/cuentas');
    await page.getByTestId(`account-edit-${account.id}`).click();
    await page.getByTestId('account-label').fill('Nombre editado');
    await page.getByTestId('account-save').click();
    await expect(page.getByTestId('toast-success').filter({ hasText: 'Cambios guardados' })).toBeVisible();
    await expect(page.getByTestId(`account-card-${account.id}`)).toContainText('Nombre editado');
    // El token sigue guardado aunque no se reenvíe.
    const dto = (await (await page.request.get(`/api/accounts/${account.id}`)).json()) as { account: { hasAccessToken: boolean } };
    expect(dto.account.hasAccessToken).toBe(true);

    await page.getByTestId(`account-delete-${account.id}`).click();
    await page.getByTestId('confirm-dialog').getByTestId('confirm-accept').click();
    await expect(page.getByTestId(`account-card-${account.id}`)).toHaveCount(0);
    expect((await page.request.get(`/api/accounts/${account.id}`)).status()).toBe(404);
  });

  test('QA-016 el formulario valida campos y muestra los errores del servidor', async ({ page }) => {
    await page.goto('/cuentas');
    await page.getByTestId('account-add').click();
    await page.getByTestId('account-save').click();
    await expect(page.getByTestId('error-acc-label')).toBeVisible();
    await expect(page.getByTestId('error-acc-igUserId')).toBeVisible();
    await page.getByTestId('account-igUserId').fill('no-numerico');
    await page.getByTestId('account-igUserId').blur();
    await expect(page.getByTestId('error-acc-igUserId')).toBeVisible();
  });
});
