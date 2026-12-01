import { afterEach, describe, expect, it } from 'vitest';
import { authed, createTestApp, login, type TestApp } from './helpers/app.js';

let t: TestApp;
afterEach(async () => {
  await t?.close();
});

describe('GET /api/system/info', () => {
  it('exige sesión', async () => {
    t = await createTestApp();
    const res = await t.app.inject({ method: 'GET', url: '/api/system/info' });
    expect(res.statusCode).toBe(401);
  });

  it('devuelve la configuración en solo lectura y no expone secretos', async () => {
    t = await createTestApp();
    const s = await login(t);
    const res = await authed(t, s)('GET', '/api/system/info');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({
      health: { status: 'ok', database: true },
      defaultTimezone: 'Europe/Madrid',
      basePath: '',
      publicBaseUrl: 'https://insta.ejemplo.com',
      scheduler: { enabled: false, intervalMs: 30000 },
      sync: { intervalMin: 360 },
      ffprobeAvailable: false,
    });
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(body.storageThresholds.criticalDiskFreePercent).toBe(5);
    expect(typeof body.backups.dir).toBe('string');

    const text = res.body;
    expect(text).not.toContain(t.ctx.config.ENCRYPTION_KEY);
    expect(text).not.toContain(t.ctx.config.SESSION_SECRET);
    expect(text).not.toContain('ENCRYPTION_KEY');
    expect(text).not.toContain('SESSION_SECRET');
    expect(text).not.toContain('ADMIN_PASSWORD');
    expect(text).not.toContain('/ruta/inexistente');
    expect(text.toLowerCase()).not.toContain('token');
  });
});
