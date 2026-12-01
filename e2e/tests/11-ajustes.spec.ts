import { expect, test } from '@playwright/test';

test.describe('Ajustes por secciones', () => {
  test('QA-110 /ajustes redirige a Mi usuario y la navegación cambia de URL', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('nav-settings').click();
    await expect(page).toHaveURL(/\/ajustes\/usuario$/);
    await expect(page.getByTestId('password-form')).toBeVisible();

    await page.getByTestId('settings-nav-almacenamiento').click();
    await expect(page).toHaveURL(/\/ajustes\/almacenamiento$/);
    await expect(page.getByTestId('storage-section')).toBeVisible();

    await page.getByTestId('settings-nav-sistema').click();
    await expect(page).toHaveURL(/\/ajustes\/sistema$/);
    await expect(page.getByTestId('system-section')).toBeVisible();
  });

  test('QA-111 Sistema muestra la configuración del servidor sin secretos', async ({ page }) => {
    await page.goto('/ajustes/sistema');
    await expect(page.getByTestId('system-version')).toHaveText(/^\d+\.\d+\.\d+/);
    await expect(page.getByTestId('system-health')).toHaveAttribute('data-status', 'ok');
    await expect(page.getByTestId('system-timezone')).not.toBeEmpty();
    const text = (await page.getByTestId('system-section').innerText()).toLowerCase();
    expect(text).not.toContain('encryption_key');
    expect(text).not.toContain('session_secret');

    const res = await page.request.get('/api/system/info');
    expect(res.status()).toBe(200);
    const raw = await res.text();
    expect(raw).not.toMatch(/ENCRYPTION_KEY|SESSION_SECRET|ADMIN_PASSWORD/);
  });

  test('QA-112 Agente IA: interfaz deshabilitada y sin llamadas al servidor', async ({ page }) => {
    await page.goto('/ajustes/usuario');
    await expect(page.getByTestId('password-form')).toBeVisible();
    const calls: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/')) calls.push(`${r.method()} ${new URL(r.url()).pathname}`);
    });
    await page.getByTestId('settings-nav-agente-ia').click();
    await expect(page).toHaveURL(/\/ajustes\/agente-ia$/);
    await expect(page.getByTestId('ai-soon-badge')).toHaveText('Próximamente');
    for (const id of ['ai-enabled', 'ai-provider', 'ai-model', 'ai-api-key', 'ai-save', 'ai-test', 'ai-preview-button'])
      await expect(page.getByTestId(id)).toBeDisabled();
    await expect(page.getByTestId('ai-save')).toHaveAttribute('title', 'Disponible próximamente');
    expect(calls).toEqual([]);
  });

  test('QA-113 acceso directo a Cuentas desde Ajustes', async ({ page }) => {
    await page.goto('/ajustes/cuentas');
    await page.getByTestId('settings-accounts-link').click();
    await expect(page).toHaveURL(/\/cuentas$/);
  });

  test('QA-114 en móvil, la navegación es un desplegable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto('/ajustes/usuario');
    await expect(page.getByTestId('settings-nav')).toBeHidden();
    await page.getByTestId('settings-nav-select').selectOption('sistema');
    await expect(page).toHaveURL(/\/ajustes\/sistema$/);
    await expect(page.getByTestId('system-section')).toBeVisible();
  });
});
