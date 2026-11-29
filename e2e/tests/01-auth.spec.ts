import { expect, test } from '@playwright/test';
import { ADMIN } from './helpers';

// Estas pruebas parten sin sesión.
test.use({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.10' } });

test.describe('Autenticación', () => {
  test('QA-001 login incorrecto muestra el error y no entra', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('login-username').fill(ADMIN.username);
    await page.getByTestId('login-password').fill('contraseña-incorrecta');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toContainText('incorrectos');
    await expect(page.getByTestId('login-form')).toBeVisible();
    await expect(page.getByTestId('current-user')).toHaveCount(0);
  });

  test('QA-002 login correcto entra y la cookie de sesión es httpOnly', async ({ page, context }) => {
    await page.goto('/login');
    await page.getByTestId('login-username').fill(ADMIN.username);
    await page.getByTestId('login-password').fill(ADMIN.password);
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('current-user')).toHaveText(ADMIN.username);
    const cookie = (await context.cookies()).find((c) => c.name === 'im_session');
    expect(cookie).toBeDefined();
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('Lax');
    // La cookie no es accesible desde JavaScript.
    expect(await page.evaluate(() => document.cookie)).not.toContain('im_session');
  });

  test('QA-003 las rutas protegidas redirigen al login sin sesión', async ({ page }) => {
    await page.goto('/publicaciones');
    await expect(page.getByTestId('login-form')).toBeVisible();
    const res = await page.request.get('/api/accounts');
    expect(res.status()).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('UNAUTHORIZED');
  });

  test('QA-004 cerrar sesión invalida la sesión', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('login-username').fill(ADMIN.username);
    await page.getByTestId('login-password').fill(ADMIN.password);
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('current-user')).toBeVisible();
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('logout-button').click();
    await expect(page.getByTestId('login-form')).toBeVisible();
    expect((await page.request.get('/api/accounts')).status()).toBe(401);
  });
});

test.describe('Bloqueo por intentos fallidos', () => {
  // El límite es por IP: se usa una IP propia (X-Forwarded-For, el servidor confía en el proxy)
  // para no bloquear al resto de pruebas.
  test.use({ extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.77' } });

  test('QA-005 tras 5 intentos fallidos se bloquea el login (429)', async ({ page }) => {
    await page.goto('/login');
    for (let i = 0; i < 5; i++) {
      await page.getByTestId('login-username').fill(ADMIN.username);
      await page.getByTestId('login-password').fill(`mal-${i}`);
      await page.getByTestId('login-submit').click();
      await expect(page.getByTestId('login-error')).toContainText('incorrectos');
    }
    // El sexto intento, aunque sea correcto, queda bloqueado.
    await page.getByTestId('login-username').fill(ADMIN.username);
    await page.getByTestId('login-password').fill(ADMIN.password);
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toContainText('Demasiados intentos');
    await expect(page.getByTestId('current-user')).toHaveCount(0);
  });
});
