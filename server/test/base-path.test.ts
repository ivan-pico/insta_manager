import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { renderIndexHtml } from '../src/app.js';
import { loadConfig, normalizeBasePath } from '../src/config.js';
import { ADMIN, createTestApp, jpeg, multipart } from './helpers/app.js';

const web = mkdtempSync(path.join(tmpdir(), 'im-web-bp-'));
mkdirSync(path.join(web, 'assets'));
writeFileSync(
  path.join(web, 'index.html'),
  '<!doctype html><html><head><title>Insta Manager</title><script type="module" src="/assets/app.js"></script>' +
    '<link rel="stylesheet" href="/assets/app.css"></head><body><div id="root"></div></body></html>',
);
writeFileSync(path.join(web, 'assets', 'app.js'), 'console.log(1)');
writeFileSync(path.join(web, 'assets', 'app.css'), 'body{}');
afterAll(() => rmSync(web, { recursive: true, force: true }));

describe('normalizeBasePath / config', () => {
  it('normaliza variantes', () => {
    expect(normalizeBasePath('')).toBe('');
    expect(normalizeBasePath('/')).toBe('');
    expect(normalizeBasePath('insta')).toBe('/insta');
    expect(normalizeBasePath('/insta/')).toBe('/insta');
    expect(normalizeBasePath(' /a/b// ')).toBe('/a/b');
  });

  const base = {
    NODE_ENV: 'test',
    ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    SESSION_SECRET: 'x'.repeat(32),
  };

  it('exige que PUBLIC_BASE_URL termine en BASE_PATH', () => {
    expect(() => loadConfig({ ...base, BASE_PATH: '/insta', PUBLIC_BASE_URL: 'https://d.example.com' })).toThrow(
      /PUBLIC_BASE_URL/,
    );
    const ok = loadConfig({ ...base, BASE_PATH: 'insta/', PUBLIC_BASE_URL: 'https://d.example.com/insta/' });
    expect(ok.BASE_PATH).toBe('/insta');
    expect(ok.PUBLIC_BASE_URL).toBe('https://d.example.com/insta');
  });

  it('por defecto BASE_PATH es vacío y rechaza caracteres raros', () => {
    expect(loadConfig({ ...base, PUBLIC_BASE_URL: 'https://d.example.com' }).BASE_PATH).toBe('');
    expect(() => loadConfig({ ...base, BASE_PATH: '/in sta', PUBLIC_BASE_URL: 'https://d.example.com/in sta' })).toThrow();
  });
});

describe('renderIndexHtml', () => {
  const html = '<head><script src="/assets/a.js"></script><link href="/assets/a.css"></head>';
  it('con subruta antepone el prefijo e inyecta __BASE_PATH__', () => {
    const out = renderIndexHtml(html, '/insta');
    expect(out).toContain('src="/insta/assets/a.js"');
    expect(out).toContain('href="/insta/assets/a.css"');
    expect(out).toContain('window.__BASE_PATH__="/insta"');
  });
  it('en la raíz no cambia las rutas', () => {
    const out = renderIndexHtml(html, '');
    expect(out).toContain('src="/assets/a.js"');
    expect(out).toContain('window.__BASE_PATH__=""');
  });
});

describe.each([
  { name: 'raíz', basePath: '', publicBase: 'https://insta.ejemplo.com' },
  { name: 'subruta /insta', basePath: '/insta', publicBase: 'https://insta.ejemplo.com/insta' },
])('servidor en $name', ({ basePath, publicBase }) => {
  const make = () =>
    createTestApp({ env: { WEB_DIST_DIR: web, BASE_PATH: basePath, PUBLIC_BASE_URL: publicBase } });

  it('API, login, cookie con path, medios y URL pública coherentes', async () => {
    const t = await make();
    try {
      const health = await t.app.inject({ method: 'GET', url: `${basePath}/api/health` });
      expect(health.statusCode).toBe(200);

      // Sin sesión: 401 bajo el prefijo
      expect((await t.app.inject({ method: 'GET', url: `${basePath}/api/auth/me` })).statusCode).toBe(401);

      const res = await t.app.inject({ method: 'POST', url: `${basePath}/api/auth/login`, payload: ADMIN });
      expect(res.statusCode).toBe(200);
      const setCookie = res.cookies.find((c) => c.name === 'im_session')!;
      expect(setCookie.path).toBe(basePath || '/');
      const cookie = `im_session=${setCookie.value}`;
      const me = await t.app.inject({ method: 'GET', url: `${basePath}/api/auth/me`, headers: { cookie } });
      expect(me.statusCode).toBe(200);
      const csrf = (me.json() as { csrfToken: string }).csrfToken;

      // CSRF sigue exigido bajo el prefijo
      const noCsrf = await t.app.inject({ method: 'POST', url: `${basePath}/api/auth/logout`, headers: { cookie } });
      expect(noCsrf.statusCode).toBe(403);

      // Subida y descarga pública
      const buf = await jpeg(100, 100);
      const mp = multipart({}, { name: 'foto.jpg', content: buf });
      const uploadRes = await t.app.inject({
        method: 'POST',
        url: `${basePath}/api/media`,
        headers: { cookie, 'x-csrf-token': csrf, 'content-type': mp.contentType },
        payload: mp.payload,
      });
      expect(uploadRes.statusCode).toBe(201);
      const { media } = uploadRes.json() as { media: { url: string } };
      expect(media.url.startsWith(`${publicBase}/media/`)).toBe(true);
      const publicPath = new URL(media.url).pathname;
      const file = await t.app.inject({ method: 'GET', url: publicPath });
      expect(file.statusCode).toBe(200);
      expect(file.headers['content-type']).toContain('image/jpeg');

      // Logout limpia la cookie en el mismo path
      const out = await t.app.inject({
        method: 'POST',
        url: `${basePath}/api/auth/logout`,
        headers: { cookie, 'x-csrf-token': csrf },
      });
      expect(out.statusCode).toBe(204);
      expect(out.cookies.find((c) => c.name === 'im_session')?.path).toBe(basePath || '/');
    } finally {
      await t.close();
    }
  });

  it('sirve la SPA con fallback bajo el prefijo y reescribe index.html', async () => {
    const t = await make();
    try {
      for (const url of [`${basePath}/`, `${basePath}/calendario`, `${basePath}/publicaciones/123`, `${basePath}/index.html`]) {
        const res = await t.app.inject({ method: 'GET', url });
        expect(res.statusCode, url).toBe(200);
        expect(res.body).toContain('Insta Manager');
        expect(res.body).toContain(`src="${basePath}/assets/app.js"`);
        expect(res.body).toContain(`window.__BASE_PATH__=${JSON.stringify(basePath)}`);
      }
      const asset = await t.app.inject({ method: 'GET', url: `${basePath}/assets/app.js` });
      expect(asset.statusCode).toBe(200);
      expect(asset.body).toBe('console.log(1)');

      // /api y /media desconocidos no devuelven index.html
      const api = await t.app.inject({ method: 'GET', url: `${basePath}/api/no-existe` });
      expect(api.statusCode).toBe(401);
      const media = await t.app.inject({ method: 'GET', url: `${basePath}/media/${'a'.repeat(32)}.jpg` });
      expect(media.statusCode).toBe(404);
      expect(media.json().error.code).toBe('NOT_FOUND');
    } finally {
      await t.close();
    }
  });

  if (basePath) {
    it('fuera de la subruta no responde nada (ni API ni SPA)', async () => {
      const t = await make();
      try {
        for (const url of ['/', '/api/health', '/calendario', '/media/' + 'a'.repeat(32) + '.jpg', '/otra/api/health']) {
          const res = await t.app.inject({ method: 'GET', url });
          expect(res.statusCode, url).toBe(404);
          expect(res.json().error.code).toBe('NOT_FOUND');
        }
      } finally {
        await t.close();
      }
    });
  }
});
