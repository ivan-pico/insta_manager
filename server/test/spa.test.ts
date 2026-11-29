import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers/app.js';

const web = mkdtempSync(path.join(tmpdir(), 'im-web-'));
mkdirSync(path.join(web, 'assets'));
writeFileSync(path.join(web, 'index.html'), '<!doctype html><title>Insta Manager</title>');
writeFileSync(path.join(web, 'assets', 'app.js'), 'console.log(1)');
afterAll(() => rmSync(web, { recursive: true, force: true }));

describe('servir web/dist', () => {
  it('sirve estáticos y hace fallback SPA a index.html, sin tocar /api', async () => {
    const t = await createTestApp({ env: { WEB_DIST_DIR: web } });
    try {
      const asset = await t.app.inject({ method: 'GET', url: '/assets/app.js' });
      expect(asset.statusCode).toBe(200);
      expect(asset.body).toBe('console.log(1)');

      for (const url of ['/', '/calendario', '/publicaciones/123']) {
        const res = await t.app.inject({ method: 'GET', url });
        expect(res.statusCode, url).toBe(200);
        expect(res.body).toContain('Insta Manager');
      }

      const api = await t.app.inject({ method: 'GET', url: '/api/no-existe' });
      // Sin sesión: 401 JSON, nunca index.html
      expect(api.statusCode).toBe(401);
      expect(api.json().error.code).toBe('UNAUTHORIZED');
      const media = await t.app.inject({ method: 'GET', url: `/media/${'a'.repeat(32)}.jpg` });
      expect(media.statusCode).toBe(404);
      expect(media.json().error.code).toBe('NOT_FOUND');
    } finally {
      await t.close();
    }
  });
});
