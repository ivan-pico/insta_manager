import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { files } from '../helpers';

// La aplicación completa servida con BASE_PATH=/insta (baseURL termina en "/": las rutas son relativas).
const ADMIN = { username: 'admin', password: 'e2e-password-123' };
const SUB_PORT = Number(process.env.E2E_SUB_PORT ?? 3110);
const ROOT = `http://127.0.0.1:${SUB_PORT}`;

test.describe.configure({ mode: 'serial' });

test('la API vive bajo /insta y la raíz no responde', async ({ request }) => {
  const health = await request.get('api/health');
  expect(health.status()).toBe(200);
  expect(new URL(health.url()).pathname).toBe('/insta/api/health');

  const root = await request.get(`${ROOT}/api/health`);
  expect(root.status()).toBe(404);
  const spaRoot = await request.get(`${ROOT}/calendario`);
  expect(spaRoot.status()).toBe(404);
});

test('index.html lleva las rutas y __BASE_PATH__ de la subruta', async ({ request }) => {
  const html = await (await request.get('')).text();
  expect(html).toContain('window.__BASE_PATH__="/insta"');
  expect(html).toMatch(/src="\/insta\/assets\/[^"]+\.js"/);
  expect(html).toMatch(/href="\/insta\/assets\/[^"]+\.css"/);
});

test('login, navegación, recarga en ruta profunda, medios y cierre de sesión', async ({ page, context }) => {
  await page.goto('login');
  await expect(page).toHaveURL(`${ROOT}/insta/login`);
  await page.getByTestId('login-username').fill(ADMIN.username);
  await page.getByTestId('login-password').fill(ADMIN.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('current-user')).toHaveText(ADMIN.username);
  await expect(page).toHaveURL(new RegExp(`^${ROOT}/insta/?$`));

  // La cookie solo viaja bajo /insta
  const cookie = (await context.cookies()).find((c) => c.name === 'im_session');
  expect(cookie?.path).toBe('/insta');

  // Navegación del router con prefijo y recarga de una ruta profunda (fallback SPA)
  await page.getByTestId('nav-calendar').click();
  await expect(page).toHaveURL(`${ROOT}/insta/calendario`);
  await page.reload();
  await expect(page.getByTestId('current-user')).toHaveText(ADMIN.username);
  await expect(page).toHaveURL(`${ROOT}/insta/calendario`);
  await page.goto('ajustes/almacenamiento');
  await expect(page.getByTestId('storage-section')).toBeVisible();
  await expect(page.getByTestId('storage-uploads')).toContainText('0 B');

  // Subida por API con la sesión del navegador y URL pública coherente con la subruta
  const csrf = ((await (await page.request.get('api/auth/me')).json()) as { csrfToken: string }).csrfToken;
  const up = await page.request.post('api/media', {
    headers: { 'X-CSRF-Token': csrf },
    multipart: { file: { name: 'a.jpg', mimeType: 'image/jpeg', buffer: readFileSync(files.image) } },
  });
  expect(up.status()).toBe(201);
  const { media } = (await up.json()) as { media: { url: string } };
  expect(media.url).toBe(`${ROOT}/insta/media/${media.url.split('/').pop()}`);
  const img = await page.request.get(media.url); // pública, sin necesidad de cookie
  expect(img.status()).toBe(200);
  expect(img.headers()['content-type']).toContain('image/jpeg');

  // Cerrar sesión desde Ajustes vuelve al login bajo la subruta
  await page.getByTestId('settings-nav-usuario').click();
  await page.getByTestId('logout-button').click();
  await expect(page).toHaveURL(`${ROOT}/insta/login`);
});
