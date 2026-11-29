import { expect, test as setup } from '@playwright/test';
import { ADMIN } from './helpers';

// Inicia sesión una sola vez y reutiliza la sesión en el resto de pruebas.
setup('iniciar sesión', async ({ page }) => {
  await page.goto('/login');
  await page.getByTestId('login-username').fill(ADMIN.username);
  await page.getByTestId('login-password').fill(ADMIN.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('current-user')).toHaveText(ADMIN.username);
  await page.context().storageState({ path: '.auth/state.json' });
});
