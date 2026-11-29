import { expect, test } from '@playwright/test';
import { ADMIN, apiSend, createAccount, files, sim, uploadMediaApi, useAccount, waitForStatus, type TestAccount } from './helpers';

let account: TestAccount;

test.beforeEach(async ({ page }) => {
  await sim.reset();
  account = await createAccount(page.request);
  await useAccount(page, account.id);
});

test.describe('Sesión y CSRF en el navegador', () => {
  test('QA-090 si la sesión desaparece, la interfaz vuelve al login', async ({ page, context }) => {
    await page.goto('/cuentas');
    await expect(page.getByTestId(`account-card-${account.id}`)).toBeVisible();
    await context.clearCookies();
    await page.getByTestId(`account-verify-${account.id}`).click();
    await expect(page.getByTestId('login-form')).toBeVisible();
  });

  test('QA-091 un token CSRF obsoleto se renueva y la acción se reintenta sola', async ({ page, context }) => {
    await page.goto('/cuentas');
    await expect(page.getByTestId(`account-card-${account.id}`)).toBeVisible();
    // Se abre otra sesión en el mismo navegador (cookie nueva): el token CSRF que tiene la página ya no vale.
    const login = await page.request.post('/api/auth/login', {
      data: { username: ADMIN.username, password: ADMIN.password },
      headers: { 'X-Forwarded-For': '203.0.113.91' },
    });
    expect(login.status()).toBe(200);
    expect((await context.cookies()).some((c) => c.name === 'im_session')).toBe(true);
    await page.getByTestId(`account-verify-${account.id}`).click();
    await expect(page.getByTestId('toast-success').filter({ hasText: 'Conexión correcta' })).toBeVisible();
  });
});

test.describe('Panel', () => {
  test('QA-092 el panel resume próximas, publicadas y con error', async ({ page, request }) => {
    const up = await uploadMediaApi(request, files.image, account.id);
    const mk = (caption: string, extra: Record<string, unknown>) =>
      apiSend<{ post: { id: string } }>(request, 'POST', '/api/posts', {
        accountId: account.id, type: 'image', caption, mediaIds: [up.body.media.id], ...extra,
      });
    const scheduled = await mk('Panel programada', { action: 'schedule', scheduledAt: new Date(Date.now() + 86_400_000).toISOString() });
    const published = await mk('Panel publicada', { action: 'publish_now' });
    await waitForStatus(request, published.body.post.id, 'published');
    await sim.rules({ op: 'container_status', match: { caption: 'Panel fallida' }, statusCode: 'ERROR' });
    const failed = await mk('Panel fallida', { action: 'publish_now' });
    await waitForStatus(request, failed.body.post.id, 'failed');

    await page.goto('/');
    await expect(page.getByTestId('dashboard-upcoming').getByTestId(`post-summary-${scheduled.body.post.id}`)).toBeVisible();
    await expect(page.getByTestId('dashboard-published').getByTestId(`post-summary-${published.body.post.id}`)).toBeVisible();
    await expect(page.getByTestId('dashboard-errors').getByTestId(`post-summary-${failed.body.post.id}`)).toBeVisible();
    await expect(page.getByTestId(`dashboard-account-${account.id}`)).toBeVisible();
  });
});
