import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ADMIN,
  authed,
  createTestApp,
  fakeMp4,
  jpeg,
  login,
  png,
  upload,
  type Session,
  type TestApp,
} from './helpers/app.js';
import { fakeGraph } from './helpers/fakeGraph.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let t: TestApp;
afterEach(async () => {
  await t?.close();
});

const accountBody = {
  label: 'Cuenta de prueba',
  igUserId: '17840000000000000',
  appId: '1234567890',
  appSecret: 'secreto-de-app-NO-DEBE-SALIR',
  accessToken: 'token-de-acceso-NO-DEBE-SALIR',
};

async function createAccount(s: Session, extra: Json = {}) {
  const res = await authed(t, s)('POST', '/api/accounts', { ...accountBody, apiMode: 'instagram_login', ...extra });
  expect(res.statusCode).toBe(201);
  return res.json().account as Json;
}

/** Cuenta ya verificada (las publicaciones se rechazan en cuentas `unverified` o `error`). */
async function createReadyAccount(s: Session, extra: Json = {}) {
  const account = await createAccount(s, extra);
  t.ctx.accounts.update(account.id as string, { status: 'ok' });
  return { ...account, status: 'ok' } as Json;
}

async function uploadImage(s: Session, w = 1080, h = 1080) {
  const res = await upload(t, s, await jpeg(w, h));
  expect(res.statusCode).toBe(201);
  return res.json().media as Json;
}

const inFuture = (ms: number) => new Date(t.clock.now.getTime() + ms).toISOString();

describe('salud', () => {
  beforeEach(async () => {
    t = await createTestApp();
  });

  it('GET /api/health sin sesión', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', version: '0.2.0' });
  });

  it('rutas desconocidas de /api → 404 con formato de error', async () => {
    const s = await login(t);
    const res = await authed(t, s)('GET', '/api/no-existe');
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });
});

describe('autenticación', () => {
  beforeEach(async () => {
    t = await createTestApp();
  });

  it('login correcto devuelve el usuario y una cookie httpOnly firmada', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: ADMIN });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.username).toBe('admin');
    const cookie = res.cookies.find((c) => c.name === 'im_session')!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('Lax');
    expect(cookie.value).toContain('.'); // firmada
  });

  it('credenciales incorrectas → 401 INVALID_CREDENTIALS', async () => {
    const wrong = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { ...ADMIN, password: 'mala' } });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe('INVALID_CREDENTIALS');
    const unknown = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'otro', password: 'x' } });
    expect(unknown.statusCode).toBe(401);
  });

  it('login sin campos → 422', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: {} });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.details.map((d: Json) => d.field)).toEqual(['username', 'password']);
  });

  it('rate limit: el 6.º intento en 15 min → 429 TOO_MANY_ATTEMPTS', async () => {
    for (let i = 0; i < 5; i++) {
      const r = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: { ...ADMIN, password: 'mala' } });
      expect(r.statusCode).toBe(401);
    }
    const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: ADMIN });
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('sin sesión → 401 en rutas protegidas', async () => {
    for (const [method, url] of [
      ['GET', '/api/auth/me'],
      ['GET', '/api/accounts'],
      ['POST', '/api/accounts'],
      ['GET', '/api/posts'],
      ['POST', '/api/media'],
    ] as const) {
      const res = await t.app.inject({ method, url });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    }
  });

  it('cookie manipulada → 401', async () => {
    const s = await login(t);
    const res = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: s.cookie + 'x' } });
    expect(res.statusCode).toBe(401);
  });

  it('CSRF: sin cabecera o con valor incorrecto → 403; con el de /me → OK', async () => {
    const s = await login(t);
    const none = await t.app.inject({ method: 'POST', url: '/api/accounts', headers: { cookie: s.cookie }, payload: accountBody });
    expect(none.statusCode).toBe(403);
    expect(none.json().error.code).toBe('CSRF_INVALID');
    const bad = await t.app.inject({
      method: 'POST',
      url: '/api/accounts',
      headers: { cookie: s.cookie, 'x-csrf-token': 'incorrecto' },
      payload: accountBody,
    });
    expect(bad.statusCode).toBe(403);
    const ok = await authed(t, s)('POST', '/api/accounts', accountBody);
    expect(ok.statusCode).toBe(201);
    // GET no necesita CSRF
    const list = await t.app.inject({ method: 'GET', url: '/api/accounts', headers: { cookie: s.cookie } });
    expect(list.statusCode).toBe(200);
  });

  it('logout invalida la sesión', async () => {
    const s = await login(t);
    const out = await authed(t, s)('POST', '/api/auth/logout');
    expect(out.statusCode).toBe(204);
    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: s.cookie } });
    expect(me.statusCode).toBe(401);
  });

  it('cambio de contraseña', async () => {
    const s = await login(t);
    const bad = await authed(t, s)('POST', '/api/auth/password', { currentPassword: 'mala', newPassword: 'nueva-contrasena' });
    expect(bad.statusCode).toBe(422);
    const short = await authed(t, s)('POST', '/api/auth/password', { currentPassword: ADMIN.password, newPassword: 'corta' });
    expect(short.statusCode).toBe(422);
    const ok = await authed(t, s)('POST', '/api/auth/password', {
      currentPassword: ADMIN.password,
      newPassword: 'nueva-contrasena',
    });
    expect(ok.statusCode).toBe(204);
    const oldLogin = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: ADMIN });
    expect(oldLogin.statusCode).toBe(401);
    const newLogin = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: ADMIN.username, password: 'nueva-contrasena' },
    });
    expect(newLogin.statusCode).toBe(200);
  });
});

describe('cuentas', () => {
  let s: Session;
  beforeEach(async () => {
    t = await createTestApp();
    s = await login(t);
  });

  it('crea, lista, edita y borra sin devolver nunca los secretos', async () => {
    const created = await authed(t, s)('POST', '/api/accounts', accountBody);
    expect(created.statusCode).toBe(201);
    const account = created.json().account;
    expect(account).toMatchObject({
      label: 'Cuenta de prueba',
      igUserId: '17840000000000000',
      apiMode: 'facebook_login', // valor por defecto al crear sin indicar apiMode
      hasAppSecret: true,
      hasAccessToken: true,
      status: 'unverified',
      timezone: 'Europe/Madrid',
      username: null,
      tokenExpiresAt: null,
    });
    expect(account).not.toHaveProperty('appSecret');
    expect(account).not.toHaveProperty('accessToken');
    expect(created.body).not.toContain('NO-DEBE-SALIR');

    // En BD están cifrados
    const row = t.ctx.accounts.get(account.id)!;
    expect(row.access_token_enc).not.toContain('NO-DEBE-SALIR');
    expect(t.ctx.box.decrypt(row.access_token_enc!)).toBe(accountBody.accessToken);

    const list = await authed(t, s)('GET', '/api/accounts');
    expect(list.json().accounts).toHaveLength(1);
    expect(list.body).not.toContain('NO-DEBE-SALIR');

    // PATCH con secretos vacíos no los cambia
    const patched = await authed(t, s)('PATCH', `/api/accounts/${account.id}`, {
      label: 'Nuevo nombre',
      appSecret: '',
      accessToken: '',
      timezone: 'America/Mexico_City',
      apiMode: 'facebook_login',
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().account).toMatchObject({
      label: 'Nuevo nombre',
      timezone: 'America/Mexico_City',
      apiMode: 'facebook_login',
      hasAccessToken: true,
    });
    expect(t.ctx.box.decrypt(t.ctx.accounts.get(account.id)!.access_token_enc!)).toBe(accountBody.accessToken);
    expect(patched.body).not.toContain('NO-DEBE-SALIR');

    const del = await authed(t, s)('DELETE', `/api/accounts/${account.id}`);
    expect(del.statusCode).toBe(204);
    expect((await authed(t, s)('GET', '/api/accounts')).json().accounts).toHaveLength(0);
  });

  it('valida los datos de entrada', async () => {
    const res = await authed(t, s)('POST', '/api/accounts', {
      label: '',
      igUserId: 'abc',
      appId: '1',
      accessToken: '',
      timezone: 'Marte/Olimpo',
      apiMode: 'otro',
    });
    expect(res.statusCode).toBe(422);
    const fields = res.json().error.details.map((d: Json) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['label', 'igUserId', 'accessToken', 'timezone', 'apiMode']));
  });

  it('verifica la cuenta contra Instagram', async () => {
    const account = await createAccount(s);
    const res = await authed(t, s)('POST', `/api/accounts/${account.id}/verify`);
    expect(res.statusCode).toBe(200);
    expect(res.json().account).toMatchObject({
      status: 'ok',
      username: 'cuenta_demo',
      followersCount: 42,
      profilePictureUrl: 'https://cdn.ejemplo.com/p.jpg',
    });
    const call = t.graph.calls[0]!;
    expect(call.url.host).toBe('graph.instagram.com');
    expect(call.path).toBe('/v27.0/me');
    expect(res.body).not.toContain('NO-DEBE-SALIR');
  });

  it('verify con user_id distinto → 422 ACCOUNT_MISMATCH y estado error', async () => {
    const account = await createAccount(s, { igUserId: '999' });
    const res = await authed(t, s)('POST', `/api/accounts/${account.id}/verify`);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('ACCOUNT_MISMATCH');
    expect(t.ctx.accounts.get(account.id)!.status).toBe('error');
  });

  it('verify con token inválido → 502 INSTAGRAM_ERROR y estado error', async () => {
    await t.close();
    t = await createTestApp({
      graph: fakeGraph(() => ({ status: 400, body: { error: { message: 'Invalid OAuth access token', code: 190 } } })),
    });
    s = await login(t);
    const account = await createAccount(s);
    const res = await authed(t, s)('POST', `/api/accounts/${account.id}/verify`);
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('INSTAGRAM_ERROR');
    const after = (await authed(t, s)('GET', '/api/accounts')).json().accounts[0];
    expect(after.status).toBe('error');
    expect(after.lastError).toContain('190');
  });

  it('modo facebook_login verifica contra graph.facebook.com', async () => {
    const account = await createAccount(s, { apiMode: 'facebook_login' });
    const res = await authed(t, s)('POST', `/api/accounts/${account.id}/verify`);
    expect(res.statusCode).toBe(200);
    expect(t.graph.calls[0]!.url.host).toBe('graph.facebook.com');
    expect(t.graph.calls[0]!.path).toBe(`/v27.0/${accountBody.igUserId}`);
  });

  it('renueva el token y guarda la caducidad', async () => {
    const account = await createAccount(s);
    const res = await authed(t, s)('POST', `/api/accounts/${account.id}/refresh-token`);
    expect(res.statusCode).toBe(200);
    const expires = Date.parse(res.json().account.tokenExpiresAt);
    expect(expires - t.clock.now.getTime()).toBe(5184000 * 1000);
    expect(t.ctx.box.decrypt(t.ctx.accounts.get(account.id)!.access_token_enc!)).toBe('token-renovado');
    expect(res.body).not.toContain('token-renovado');
  });

  it('refresh-token en facebook_login → 422 TOKEN_REFRESH_UNSUPPORTED', async () => {
    const account = await createAccount(s, { apiMode: 'facebook_login' });
    const res = await authed(t, s)('POST', `/api/accounts/${account.id}/refresh-token`);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('TOKEN_REFRESH_UNSUPPORTED');
  });

  it('límite de publicación desde la API', async () => {
    const account = await createAccount(s);
    const res = await authed(t, s)('GET', `/api/accounts/${account.id}/publishing-limit`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ quotaUsage: 3, quotaTotal: 50 });
  });

  it('404 para cuentas inexistentes', async () => {
    expect((await authed(t, s)('PATCH', '/api/accounts/nope', { label: 'x' })).statusCode).toBe(404);
    expect((await authed(t, s)('DELETE', '/api/accounts/nope')).statusCode).toBe(404);
    expect((await authed(t, s)('POST', '/api/accounts/nope/verify')).statusCode).toBe(404);
  });
});

describe('medios', () => {
  let s: Session;
  beforeEach(async () => {
    t = await createTestApp();
    s = await login(t);
  });

  it('sube un JPEG, lo sirve en /media sin auth y con URL pública', async () => {
    const res = await upload(t, s, await jpeg(1080, 1350), 'foto.jpg');
    expect(res.statusCode).toBe(201);
    const media = res.json().media;
    expect(media).toMatchObject({ kind: 'image', mimeType: 'image/jpeg', width: 1080, height: 1350, durationSec: null, accountId: null });
    expect(media.url).toMatch(/^https:\/\/insta\.ejemplo\.com\/media\/[a-f0-9]{32}\.jpg$/);

    const filename = media.url.split('/').pop();
    const file = await t.app.inject({ method: 'GET', url: `/media/${filename}` });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('image/jpeg');
    expect(file.rawPayload.length).toBe(media.sizeBytes);

    const get = await authed(t, s)('GET', `/api/media/${media.id}`);
    expect(get.json().media).toEqual(media);
  });

  it('convierte PNG a JPEG', async () => {
    const res = await upload(t, s, await png(800, 800), 'imagen.png');
    expect(res.statusCode).toBe(201);
    expect(res.json().media).toMatchObject({ mimeType: 'image/jpeg', width: 800, height: 800 });
    expect(res.json().media.url).toMatch(/\.jpg$/);
  });

  it('detecta el tipo por contenido, no por extensión', async () => {
    const fake = await upload(t, s, Buffer.from('esto no es una imagen'), 'foto.jpg');
    expect(fake.statusCode).toBe(400);
    expect(fake.json().error.code).toBe('UNSUPPORTED_MEDIA');

    const realJpegWrongName = await upload(t, s, await jpeg(100, 100), 'documento.pdf');
    expect(realJpegWrongName.statusCode).toBe(201);
  });

  it('acepta vídeo MP4 (sin ffprobe → metadatos null)', async () => {
    const res = await upload(t, s, fakeMp4(), 'video.mp4');
    expect(res.statusCode).toBe(201);
    expect(res.json().media).toMatchObject({ kind: 'video', mimeType: 'video/mp4', width: null, height: null, durationSec: null });
    expect(res.json().media.url).toMatch(/\.mp4$/);
  });

  it('imagen de más de 8 MB → 413 FILE_TOO_LARGE', async () => {
    // JPEG con ruido: difícil de comprimir
    const sharp = (await import('sharp')).default;
    const raw = Buffer.alloc(3000 * 3000 * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24;
    const big = await sharp(raw, { raw: { width: 3000, height: 3000, channels: 3 } }).jpeg({ quality: 100 }).toBuffer();
    expect(big.length).toBeGreaterThan(8 * 1024 * 1024);
    const res = await upload(t, s, big, 'grande.jpg');
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe('FILE_TOO_LARGE');
  });

  it('asocia el medio a una cuenta si se envía accountId', async () => {
    const account = await createAccount(s);
    const res = await upload(t, s, await jpeg(500, 500), 'a.jpg', { accountId: account.id });
    expect(res.json().media.accountId).toBe(account.id);
    const bad = await upload(t, s, await jpeg(500, 500), 'a.jpg', { accountId: 'no-existe' });
    expect(bad.statusCode).toBe(422);
  });

  it('sin archivo → 400', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/media',
      headers: { cookie: s.cookie, 'x-csrf-token': s.csrf, 'content-type': 'application/json' },
      payload: {},
    });
    expect(res.statusCode).toBe(400);
  });

  it('no deja temporales y /media rechaza nombres no válidos', async () => {
    await upload(t, s, Buffer.from('basura'), 'x.jpg');
    const tmp = path.join(t.ctx.config.UPLOADS_DIR, '.tmp');
    expect(readdirSync(tmp)).toHaveLength(0);
    expect((await t.app.inject({ method: 'GET', url: '/media/..%2F..%2Fetc%2Fpasswd' })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: '/media/.tmp' })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: `/media/${'a'.repeat(32)}.jpg` })).statusCode).toBe(404);
  });

  it('DELETE: 409 MEDIA_IN_USE si lo usa una publicación pendiente; si no, 204 y borra el archivo', async () => {
    const account = await createAccount(s);
    const media = await uploadImage(s);
    const post = await authed(t, s)('POST', '/api/posts', {
      accountId: account.id,
      type: 'image',
      caption: '',
      mediaIds: [media.id],
      action: 'draft',
    });
    expect(post.statusCode).toBe(201);
    const inUse = await authed(t, s)('DELETE', `/api/media/${media.id}`);
    expect(inUse.statusCode).toBe(409);
    expect(inUse.json().error.code).toBe('MEDIA_IN_USE');

    await authed(t, s)('POST', `/api/posts/${post.json().post.id}/cancel`);
    const filePath = path.join(t.ctx.config.UPLOADS_DIR, media.url.split('/').pop());
    expect(existsSync(filePath)).toBe(true);
    const ok = await authed(t, s)('DELETE', `/api/media/${media.id}`);
    expect(ok.statusCode).toBe(204);
    expect(existsSync(filePath)).toBe(false);
  });
});

describe('publicaciones', () => {
  let s: Session;
  let account: Json;
  beforeEach(async () => {
    t = await createTestApp();
    s = await login(t);
    account = await createReadyAccount(s);
  });

  it('crea un borrador', async () => {
    const media = await uploadImage(s);
    const res = await authed(t, s)('POST', '/api/posts', {
      accountId: account.id,
      type: 'image',
      caption: 'Hola',
      mediaIds: [media.id],
      action: 'draft',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().post).toMatchObject({
      status: 'draft',
      caption: 'Hola',
      mediaIds: [media.id],
      shareToFeed: false,
      scheduledAt: null,
      attempts: 0,
      altText: null,
      collaborators: [],
    });
  });

  it('programa una publicación y el programador la publica a su hora', async () => {
    const media = await uploadImage(s);
    const scheduledAt = inFuture(60 * 60 * 1000);
    const res = await authed(t, s)('POST', '/api/posts', {
      accountId: account.id,
      type: 'image',
      caption: 'Programada #viaje',
      mediaIds: [media.id],
      scheduledAt,
      altText: 'Texto alternativo',
      collaborators: ['@amigo_uno'],
      action: 'schedule',
    });
    expect(res.statusCode).toBe(201);
    const post = res.json().post;
    expect(post).toMatchObject({ status: 'scheduled', scheduledAt, collaborators: ['amigo_uno'] });

    expect(await t.scheduler.tick()).toBe(0); // aún no toca
    t.clock.advance(61 * 60 * 1000);
    expect(await t.scheduler.tick()).toBe(1);

    const after = (await authed(t, s)('GET', `/api/posts/${post.id}`)).json();
    expect(after.post).toMatchObject({
      status: 'published',
      attempts: 1,
      igMediaId: 'media-container-1',
      permalink: 'https://www.instagram.com/p/EJEMPLO/',
    });
    expect(after.post.publishedAt).toBe(t.clock.now.toISOString());
    expect(after.media).toHaveLength(1);
    const create = t.graph.calls.find((c) => c.path.endsWith('/media'))!;
    expect(create.params.image_url).toBe(media.url);
    expect(create.params.alt_text).toBe('Texto alternativo');
    expect(create.params.access_token).toBe(accountBody.accessToken);
  });

  it('publish_now publica en segundo plano', async () => {
    const media = await uploadImage(s);
    const res = await authed(t, s)('POST', '/api/posts', {
      accountId: account.id,
      type: 'image',
      caption: '',
      mediaIds: [media.id],
      action: 'publish_now',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().post).toMatchObject({ status: 'publishing', scheduledAt: null });
    await t.scheduler.idle();
    expect(t.ctx.posts.get(res.json().post.id)!.status).toBe('published');
  });

  it('valida reglas del contrato → 422 con details', async () => {
    const media = await uploadImage(s, 1080, 2000); // 0.54: fuera de 4:5
    const caption = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' ');
    const res = await authed(t, s)('POST', '/api/posts', {
      accountId: account.id,
      type: 'image',
      caption,
      mediaIds: [media.id],
      scheduledAt: inFuture(60 * 1000), // < 2 min
      action: 'schedule',
    });
    expect(res.statusCode).toBe(422);
    const err = res.json().error;
    expect(err.code).toBe('VALIDATION_ERROR');
    const fields = err.details.map((d: Json) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['caption', 'mediaIds.0', 'scheduledAt']));

    // La misma imagen sí vale para una story
    const story = await authed(t, s)('POST', '/api/posts', {
      accountId: account.id,
      type: 'story',
      caption: '',
      mediaIds: [media.id],
      scheduledAt: inFuture(10 * 60 * 1000),
      action: 'schedule',
    });
    expect(story.statusCode).toBe(201);
  });

  it('valida carrusel, reel, fecha máxima y campos', async () => {
    const img = await uploadImage(s);
    const video = (await upload(t, s, fakeMp4(), 'v.mp4')).json().media;
    const post = (body: Json) => authed(t, s)('POST', '/api/posts', { accountId: account.id, caption: '', ...body });

    const carousel1 = await post({ type: 'carousel', mediaIds: [img.id], action: 'publish_now' });
    expect(carousel1.statusCode).toBe(422);
    expect(carousel1.json().error.details[0].field).toBe('mediaIds');

    const reelWithImage = await post({ type: 'reel', mediaIds: [img.id], action: 'publish_now' });
    expect(reelWithImage.statusCode).toBe(422);

    const tooFar = await post({ type: 'image', mediaIds: [img.id], scheduledAt: inFuture(76 * 86400 * 1000), action: 'schedule' });
    expect(tooFar.statusCode).toBe(422);
    expect(tooFar.json().error.details[0].field).toBe('scheduledAt');

    const noDate = await post({ type: 'image', mediaIds: [img.id], action: 'schedule' });
    expect(noDate.statusCode).toBe(422);

    const badType = await post({ type: 'video', mediaIds: [img.id], action: 'draft' });
    expect(badType.statusCode).toBe(422);
    expect(badType.json().error.details[0].field).toBe('type');

    const missing = await post({ type: 'image', mediaIds: ['no-existe'], action: 'draft' });
    expect(missing.statusCode).toBe(422);

    const tooManyCollabs = await post({ type: 'image', mediaIds: [img.id], collaborators: ['a', 'b', 'c', 'd'], action: 'draft' });
    expect(tooManyCollabs.statusCode).toBe(422);

    const reel = await post({
      type: 'reel',
      mediaIds: [video.id],
      coverUrl: 'https://insta.ejemplo.com/media/portada.jpg',
      scheduledAt: inFuture(5 * 60 * 1000),
      action: 'schedule',
    });
    expect(reel.statusCode).toBe(201);
    expect(reel.json().post.shareToFeed).toBe(true);

    const carousel = await post({ type: 'carousel', mediaIds: [img.id, video.id], action: 'draft' });
    expect(carousel.statusCode).toBe(201);
  });

  it('PATCH edita borradores/programadas y rechaza publicadas', async () => {
    const media = await uploadImage(s);
    const created = (
      await authed(t, s)('POST', '/api/posts', { accountId: account.id, type: 'image', caption: 'a', mediaIds: [media.id], action: 'draft' })
    ).json().post;
    const scheduledAt = inFuture(30 * 60 * 1000);
    const patched = await authed(t, s)('PATCH', `/api/posts/${created.id}`, { caption: 'b', scheduledAt, action: 'schedule' });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().post).toMatchObject({ caption: 'b', status: 'scheduled', scheduledAt });

    // Editar solo el texto de una programada no vuelve a exigir la antelación mínima
    t.clock.advance(29 * 60 * 1000);
    const captionOnly = await authed(t, s)('PATCH', `/api/posts/${created.id}`, { caption: 'c' });
    expect(captionOnly.statusCode).toBe(200);

    t.clock.advance(2 * 60 * 1000);
    await t.scheduler.tick();
    const res = await authed(t, s)('PATCH', `/api/posts/${created.id}`, { caption: 'd' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('POST_NOT_EDITABLE');
  });

  it('cancelar, publicar ya y borrar', async () => {
    const media = await uploadImage(s);
    const p = (
      await authed(t, s)('POST', '/api/posts', {
        accountId: account.id,
        type: 'image',
        caption: '',
        mediaIds: [media.id],
        scheduledAt: inFuture(3600_000),
        action: 'schedule',
      })
    ).json().post;

    const cancel = await authed(t, s)('POST', `/api/posts/${p.id}/cancel`);
    expect(cancel.statusCode).toBe(200);
    expect(cancel.json().post.status).toBe('cancelled');
    expect((await authed(t, s)('POST', `/api/posts/${p.id}/cancel`)).statusCode).toBe(409);
    expect((await authed(t, s)('POST', `/api/posts/${p.id}/publish`)).statusCode).toBe(409);

    // Nada se publica tras cancelar
    t.clock.advance(2 * 3600_000);
    expect(await t.scheduler.tick()).toBe(0);

    const draft = (
      await authed(t, s)('POST', '/api/posts', { accountId: account.id, type: 'image', caption: '', mediaIds: [media.id], action: 'draft' })
    ).json().post;
    const pub = await authed(t, s)('POST', `/api/posts/${draft.id}/publish`);
    expect(pub.statusCode).toBe(202);
    expect(pub.json().post.status).toBe('publishing');
    await t.scheduler.idle();
    expect(t.ctx.posts.get(draft.id)!.status).toBe('published');

    expect((await authed(t, s)('DELETE', `/api/posts/${p.id}`)).statusCode).toBe(204);
    expect((await authed(t, s)('GET', `/api/posts/${p.id}`)).statusCode).toBe(404);
  });

  it('no permite borrar una publicación en curso', async () => {
    const media = await uploadImage(s);
    const p = t.ctx.posts.create({
      account_id: account.id,
      type: 'image',
      caption: '',
      share_to_feed: false,
      cover_url: null,
      location_id: null,
      alt_text: null,
      collaborators: [],
      scheduled_at: null,
      status: 'publishing',
      media_ids: [media.id],
    });
    const res = await authed(t, s)('DELETE', `/api/posts/${p.id}`);
    expect(res.statusCode).toBe(409);
  });

  it('reintentar una publicación fallida', async () => {
    await t.close();
    let fail = true;
    const graph = fakeGraph((call) => {
      if (fail && call.path.endsWith('/media')) {
        return { status: 400, body: { error: { message: 'Formato no soportado', code: 100 } } };
      }
      return graph.defaultHandler(call);
    });
    t = await createTestApp({ graph });
    s = await login(t);
    account = await createReadyAccount(s);
    const media = await uploadImage(s);
    const p = (
      await authed(t, s)('POST', '/api/posts', { accountId: account.id, type: 'image', caption: '', mediaIds: [media.id], action: 'publish_now' })
    ).json().post;
    await t.scheduler.idle();
    const failed = (await authed(t, s)('GET', `/api/posts/${p.id}`)).json().post;
    expect(failed).toMatchObject({ status: 'failed', attempts: 1 });
    expect(failed.lastError).toContain('Formato no soportado');

    // retry solo desde failed
    fail = false;
    const retry = await authed(t, s)('POST', `/api/posts/${p.id}/retry`);
    expect(retry.statusCode).toBe(202);
    expect(retry.json().post.status).toBe('publishing');
    await t.scheduler.idle();
    expect(t.ctx.posts.get(p.id)!.status).toBe('published');
    expect((await authed(t, s)('POST', `/api/posts/${p.id}/retry`)).statusCode).toBe(409);
  });

  it('lista con filtros', async () => {
    const media = await uploadImage(s);
    const mk = (body: Json) =>
      authed(t, s)('POST', '/api/posts', { accountId: account.id, type: 'image', caption: '', mediaIds: [media.id], ...body });
    await mk({ action: 'draft' });
    await mk({ action: 'schedule', scheduledAt: inFuture(3600_000) });
    await mk({ action: 'schedule', scheduledAt: inFuture(5 * 86400_000) });

    const all = await authed(t, s)('GET', '/api/posts');
    expect(all.json().posts).toHaveLength(3);
    const scheduled = await authed(t, s)('GET', '/api/posts?status=scheduled');
    expect(scheduled.json().posts).toHaveLength(2);
    const multi = await authed(t, s)('GET', '/api/posts?status=draft,scheduled');
    expect(multi.json().posts).toHaveLength(3);
    const range = await authed(t, s)(
      'GET',
      `/api/posts?from=${encodeURIComponent(inFuture(0))}&to=${encodeURIComponent(inFuture(86400_000))}`,
    );
    expect(range.json().posts).toHaveLength(1);
    const byAccount = await authed(t, s)('GET', '/api/posts?accountId=otra');
    expect(byAccount.json().posts).toHaveLength(0);
    const bad = await authed(t, s)('GET', '/api/posts?status=raro');
    expect(bad.statusCode).toBe(422);
  });
});
