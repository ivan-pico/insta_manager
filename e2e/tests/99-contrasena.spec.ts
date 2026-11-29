import { expect, test } from '@playwright/test';
import { ADMIN } from './helpers';

// Último archivo: cambiar la contraseña invalida el resto de sesiones del usuario.
// El límite de intentos de login es por IP (y cuenta también los correctos): cada archivo usa una IP propia
// (X-Forwarded-For; el servidor de pruebas confía en el proxy) para no agotar el cupo de los demás.
test.use({ storageState: { cookies: [], origins: [] }, extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.99' } });

test.describe('Cambio de contraseña', () => {
  test('QA-080 contraseña actual incorrecta, longitud mínima y cambio correcto (y vuelta atrás)', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('login-username').fill(ADMIN.username);
    await page.getByTestId('login-password').fill(ADMIN.password);
    await page.getByTestId('login-submit').click();
    await page.getByTestId('nav-settings').click();

    // Contraseña actual incorrecta → error del servidor en el campo.
    await page.getByTestId('password-current').fill('no-es-esta');
    await page.getByTestId('password-new').fill('nueva-contraseña-1');
    await page.getByTestId('password-confirm').fill('nueva-contraseña-1');
    await page.getByTestId('password-submit').click();
    await expect(page.getByTestId('password-form')).toContainText('contraseña actual no es correcta');

    // Longitud mínima (8) validada en el cliente.
    await page.getByTestId('password-current').fill(ADMIN.password);
    await page.getByTestId('password-new').fill('corta');
    await page.getByTestId('password-confirm').fill('corta');
    await page.getByTestId('password-submit').click();
    await expect(page.getByTestId('password-form')).toContainText('al menos 8');

    // Cambio correcto.
    const nueva = 'otra-contraseña-123';
    await page.getByTestId('password-current').fill(ADMIN.password);
    await page.getByTestId('password-new').fill(nueva);
    await page.getByTestId('password-confirm').fill(nueva);
    await page.getByTestId('password-submit').click();
    await expect(page.getByTestId('toast-success')).toContainText('Contraseña actualizada');

    // Se puede volver a entrar con la nueva y ya no con la antigua.
    await page.getByTestId('logout-button').click();
    await page.getByTestId('login-username').fill(ADMIN.username);
    await page.getByTestId('login-password').fill(ADMIN.password);
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toBeVisible();
    await page.getByTestId('login-password').fill(nueva);
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('current-user')).toBeVisible();

    // Se deja la contraseña original por si se reutiliza el servidor.
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('password-current').fill(nueva);
    await page.getByTestId('password-new').fill(ADMIN.password);
    await page.getByTestId('password-confirm').fill(ADMIN.password);
    await page.getByTestId('password-submit').click();
    await expect(page.getByTestId('toast-success')).toContainText('Contraseña actualizada');
  });
});
