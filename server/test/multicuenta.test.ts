// Verificación de uso con VARIAS cuentas de Instagram a la vez (ver docs/MULTICUENTA.md).
// Los BUG-MC-1..4 de ese documento están corregidos (v0.3.0); estos tests fijan el comportamiento nuevo.
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, openDatabase, runMigrations } from '../src/db/index.js';
import { authed, createTestApp, jpeg, login, upload, type Session, type TestApp } from './helpers/app.js';
import { fakeGraph, type RecordedCall } from './helpers/fakeGraph.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const MIN = 60_000;
const IG_HOST = 'graph.instagram.com';
const FB_HOST = 'graph.facebook.com';

type Acc = { id: string; igUserId: string; token: string; mode: 'instagram_login' | 'facebook_login'; mediaId: string; mediaUrl: string };

let t: TestApp;
let s: Session;
let api: ReturnType<typeof authed>;

afterEach(async () => {
  await t?.close();
});

async function newApp(graph?: ReturnType<typeof fakeGraph>) {
  t = await createTestApp(graph ? { graph } : {});
  s = await login(t);
  api = authed(t, s);
}

async function addAccount(
  n: number,
  mode: 'instagram_login' | 'facebook_login',
  extra: Json = {},
): Promise<Acc> {
  const igUserId = `1784000000000000${n}`;
  const token = `token-${n}-${mode === 'instagram_login' ? 'ig' : 'fb'}`;
  const res = await api('POST', '/api/accounts', {
    label: `Cuenta ${n}`,
    igUserId,
    appId: `app-${n}`,
    accessToken: token,
    apiMode: mode,
    ...extra,
  });
  expect(res.statusCode).toBe(201);
  const id = (res.json().account as Json).id as string;
  // Cuenta verificada: las publicaciones se rechazan en cuentas `unverified` o `error`.
  t.ctx.accounts.update(id, { status: 'ok' });
  const up = await upload(t, s, await jpeg(1080 + n, 1080), `foto-${n}.jpg`, { accountId: id });
  expect(up.statusCode).toBe(201);
  const media = up.json().media as Json;
  return { id, igUserId, token, mode, mediaId: media.id, mediaUrl: media.url };
}

/** Tres cuentas: A y B con Instagram Login, C con Facebook Login. */
async function threeAccounts() {
  const A = await addAccount(1, 'instagram_login', { timezone: 'Europe/Madrid' });
  const B = await addAccount(2, 'instagram_login', { timezone: 'America/Mexico_City' });
  const C = await addAccount(3, 'facebook_login', { timezone: 'Asia/Tokyo' });
  return { A, B, C };
}

async function schedule(acc: Acc, atMs: number, caption: string, mediaId = acc.mediaId) {
  const res = await api('POST', '/api/posts', {
    accountId: acc.id,
    type: 'image',
    caption,
    mediaIds: [mediaId],
    scheduledAt: new Date(t.clock.now.getTime() + atMs).toISOString(),
    action: 'schedule',
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().post as Json;
}

const post = (id: string) => t.ctx.posts.get(id)!;
const containerCalls = (calls: RecordedCall[]) => calls.filter((c) => c.method === 'POST' && c.path.endsWith('/media'));
const publishCalls = (calls: RecordedCall[]) => calls.filter((c) => c.path.endsWith('/media_publish'));
const forToken = (calls: RecordedCall[], token: string) => calls.filter((c) => c.params.access_token === token);

describe('multicuenta: publicación con credenciales propias', () => {
  beforeEach(async () => {
    await newApp();
  });

  it('cada publicación sale con el token, el host y el igUserId de SU cuenta', async () => {
    const { A, B, C } = await threeAccounts();
    const when = 3 * MIN;
    const pa = await schedule(A, when, 'de A');
    const pb = await schedule(B, when, 'de B');
    const pc = await schedule(C, when, 'de C');
    t.clock.advance(4 * MIN);
    expect(await t.scheduler.tick()).toBe(3);

    for (const p of [pa, pb, pc]) expect(post(p.id).status).toBe('published');

    for (const acc of [A, B, C]) {
      const mine = forToken(t.graph.calls, acc.token);
      expect(mine.length).toBeGreaterThan(0);
      const host = acc.mode === 'instagram_login' ? IG_HOST : FB_HOST;
      // Todas las llamadas con su token van a su host y a su igUserId (o a contenedores/medios suyos).
      for (const c of mine) expect(c.url.host).toBe(host);
      const containers = containerCalls(mine);
      expect(containers).toHaveLength(1);
      expect(containers[0]!.path).toContain(`/${acc.igUserId}/media`);
      expect(containers[0]!.params.image_url).toBe(acc.mediaUrl);
      expect(publishCalls(mine)).toHaveLength(1);
      expect(publishCalls(mine)[0]!.path).toContain(`/${acc.igUserId}/media_publish`);
    }
    // Ningún token se usa con el host de otro modo ni con el igUserId de otra cuenta.
    const ids = new Map([A, B, C].map((a) => [a.token, a.igUserId]));
    for (const c of t.graph.calls) {
      const owner = ids.get(c.params.access_token!)!;
      const other = [...ids.values()].filter((v) => v !== owner);
      for (const o of other) expect(c.path).not.toContain(`/${o}/`);
    }
    // Los captions no se cruzan.
    const captions = Object.fromEntries(
      [A, B, C].map((a) => [a.token, containerCalls(forToken(t.graph.calls, a.token))[0]!.params.caption]),
    );
    expect(captions).toEqual({ [A.token]: 'de A', [B.token]: 'de B', [C.token]: 'de C' });
  });

  it('procesa por orden de hora programada, sin importar la cuenta', async () => {
    const { A, B, C } = await threeAccounts();
    await schedule(C, 3 * MIN, 'primera');
    await schedule(A, 4 * MIN, 'segunda');
    await schedule(B, 5 * MIN, 'tercera');
    await schedule(A, 6 * MIN, 'cuarta');
    t.clock.advance(10 * MIN);
    expect(await t.scheduler.tick()).toBe(4);
    const order = containerCalls(t.graph.calls).map((c) => c.params.caption);
    expect(order).toEqual(['primera', 'segunda', 'tercera', 'cuarta']);
  });

  it('GET /api/posts?accountId= no mezcla datos entre cuentas', async () => {
    const { A, B, C } = await threeAccounts();
    const mine: Record<string, string[]> = { [A.id]: [], [B.id]: [], [C.id]: [] };
    for (const [acc, n] of [[A, 2], [B, 3], [C, 1]] as [Acc, number][]) {
      for (let i = 0; i < n; i++) mine[acc.id]!.push((await schedule(acc, (3 + i) * MIN, `${acc.id}-${i}`)).id);
    }
    for (const acc of [A, B, C]) {
      const res = await api('GET', `/api/posts?accountId=${acc.id}`);
      const posts = res.json().posts as Json[];
      expect(posts.map((p) => p.id).sort()).toEqual([...mine[acc.id]!].sort());
      for (const p of posts) {
        expect(p.accountId).toBe(acc.id);
        expect(p.mediaIds).toEqual([acc.mediaId]);
      }
    }
    // Sin filtro: todas.
    expect((await api('GET', '/api/posts')).json().posts).toHaveLength(6);
    // Con filtro de estado y de fechas, sigue filtrando por cuenta.
    const from = new Date(t.clock.now.getTime()).toISOString();
    const to = new Date(t.clock.now.getTime() + 60 * MIN).toISOString();
    const filtered = await api('GET', `/api/posts?accountId=${B.id}&status=scheduled&from=${from}&to=${to}`);
    expect((filtered.json().posts as Json[]).every((p) => p.accountId === B.id)).toBe(true);
    expect(filtered.json().posts).toHaveLength(3);
    // Cuenta inexistente: lista vacía, nunca "todas".
    expect((await api('GET', '/api/posts?accountId=no-existe')).json().posts).toEqual([]);
  });
});

describe('multicuenta: aislamiento de fallos', () => {
  it('un token inválido (B) y un rate limit (C) no afectan a A; C se recupera sola', async () => {
    let rateLimited = true;
    const graph = fakeGraph((call) => {
      const token = call.params.access_token;
      if (call.method === 'POST' && call.path.endsWith('/media')) {
        if (token === 'token-2-ig') {
          return { status: 400, body: { error: { message: 'Error validating access token: Session has expired', code: 190, error_subcode: 463 } } };
        }
        if (token === 'token-3-fb' && rateLimited) {
          return { status: 429, body: { error: { message: 'Application request limit reached', code: 4 } } };
        }
      }
      return graph.defaultHandler(call);
    });
    await newApp(graph);
    const { A, B, C } = await threeAccounts();
    // B primero en la cola y C después: A es la última, para comprobar que nada le bloquea.
    const pb = await schedule(B, 3 * MIN, 'de B');
    const pc = await schedule(C, 3 * MIN + 1000, 'de C');
    const pa = await schedule(A, 3 * MIN + 2000, 'de A');
    const pb2 = await schedule(B, 3 * MIN + 3000, 'de B (2)');
    t.clock.advance(5 * MIN);
    expect(await t.scheduler.tick()).toBe(4);

    expect(post(pa.id).status).toBe('published');
    expect(post(pb.id).status).toBe('failed');
    expect(post(pb.id).last_error).toContain('190');
    expect(post(pb2.id).status).toBe('failed');
    // El rate limit pausa solo a C: su publicación se reprograma sin contar intento ni fallar.
    expect(post(pc.id).status).toBe('scheduled');
    expect(post(pc.id).attempts).toBe(0);
    expect(post(pc.id).next_attempt_at).toBe(t.ctx.accounts.get(C.id)!.paused_until);
    expect(t.ctx.accounts.get(A.id)!.paused_until).toBeNull();
    expect(t.ctx.accounts.get(B.id)!.paused_until).toBeNull();

    // El estado de la cuenta con token inválido pasa a error; las demás no se tocan.
    const accounts = Object.fromEntries(((await api('GET', '/api/accounts')).json().accounts as Json[]).map((a) => [a.id, a]));
    expect(accounts[B.id].status).toBe('error');
    expect(accounts[A.id].status).not.toBe('error');
    expect(accounts[C.id].status).not.toBe('error');

    // El rate limit de C se levanta: reintenta solo C, A no se vuelve a publicar.
    rateLimited = false;
    t.clock.advance(1000);
    expect(await t.scheduler.tick()).toBe(0); // todavía en pausa
    t.clock.advance(16 * MIN);
    expect(await t.scheduler.tick()).toBe(1);
    expect(post(pc.id).status).toBe('published');
    expect(t.ctx.accounts.get(C.id)!.paused_until).toBeNull();
    expect(post(pa.id).attempts).toBe(1);
    expect(publishCalls(forToken(t.graph.calls, A.token))).toHaveLength(1);
    expect(publishCalls(forToken(t.graph.calls, C.token))).toHaveLength(1);
    expect(publishCalls(forToken(t.graph.calls, B.token))).toHaveLength(0);
    // B sigue fallida y solo se reintenta a mano.
    expect(post(pb.id).status).toBe('failed');
  });

  it('el fallo de contenedor (error permanente) de una cuenta no cambia el estado de las otras', async () => {
    const graph = fakeGraph((call) => {
      if (call.params.access_token === 'token-1-ig' && call.method === 'POST' && call.path.endsWith('/media')) {
        return { status: 400, body: { error: { message: 'Invalid parameter', code: 100 } } };
      }
      return graph.defaultHandler(call);
    });
    await newApp(graph);
    const { A, B, C } = await threeAccounts();
    const ids = [await schedule(A, 3 * MIN, 'a'), await schedule(B, 3 * MIN, 'b'), await schedule(C, 3 * MIN, 'c')];
    t.clock.advance(4 * MIN);
    await t.scheduler.tick();
    expect(ids.map((p) => post(p.id).status)).toEqual(['failed', 'published', 'published']);
  });

  // BUG-MC-3: el programador publica en paralelo entre cuentas (SCHEDULER_MAX_PARALLEL_ACCOUNTS) y en serie dentro de cada una.
  it('BUG-MC-3: una cuenta lenta no retrasa la publicación de las demás', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const graph = fakeGraph(async (call) => {
      if (call.params.access_token === 'token-1-ig' && call.path.endsWith('/media_publish')) await gate;
      return graph.defaultHandler(call);
    });
    await newApp(graph);
    const { A, B } = await threeAccounts();
    const pa = await schedule(A, 3 * MIN, 'lenta');
    const pb = await schedule(B, 3 * MIN + 1000, 'rápida');
    t.clock.advance(5 * MIN);
    const tick = t.scheduler.tick();
    try {
      await new Promise((r) => setTimeout(r, 300));
      expect(post(pa.id).status).toBe('publishing');
      expect(post(pb.id).status).toBe('published');
    } finally {
      release();
      await tick;
    }
  });
});

describe('multicuenta: medios y propiedad', () => {
  beforeEach(async () => {
    await newApp();
  });

  it('un medio subido para A no se puede usar en una publicación de B (crear, editar, publicar ya)', async () => {
    const { A, B } = await threeAccounts();
    const res = await api('POST', '/api/posts', {
      accountId: B.id,
      type: 'image',
      caption: 'robo',
      mediaIds: [A.mediaId],
      scheduledAt: new Date(t.clock.now.getTime() + 5 * MIN).toISOString(),
      action: 'schedule',
    });
    expect(res.statusCode).toBe(422);
    expect(JSON.stringify(res.json().error.details)).toContain('otra cuenta');
    for (const action of ['draft', 'publish_now']) {
      const r = await api('POST', '/api/posts', { accountId: B.id, type: 'image', caption: '', mediaIds: [A.mediaId], action });
      expect(r.statusCode, action).toBe(422);
    }
    // Editar una publicación de A para pasarla a B con el medio de A también se rechaza.
    const own = await schedule(A, 5 * MIN, 'mía');
    const moved = await api('PATCH', `/api/posts/${own.id}`, { accountId: B.id });
    expect(moved.statusCode).toBe(422);
    expect(post(own.id).account_id).toBe(A.id);
    // Y cambiar el medio de una publicación de B por el de A.
    const ob = await schedule(B, 5 * MIN, 'de B');
    const swap = await api('PATCH', `/api/posts/${ob.id}`, { mediaIds: [A.mediaId] });
    expect(swap.statusCode).toBe(422);
    expect(post(ob.id).media_ids).toEqual([B.mediaId]);
    // Nada salió hacia Instagram.
    expect(t.graph.calls).toHaveLength(0);
  });

  it('una publicación con cuenta inexistente se rechaza', async () => {
    const { A } = await threeAccounts();
    const res = await api('POST', '/api/posts', {
      accountId: 'no-existe',
      type: 'image',
      caption: '',
      mediaIds: [A.mediaId],
      action: 'draft',
    });
    expect(res.statusCode).toBe(422);
  });

  // BUG-MC-2: la web sube los medios con accountId; los que llegan sin dueño (clientes de API) pasan a
  // ser de la cuenta de la primera publicación que los use y ya no sirven a otras cuentas.
  it('BUG-MC-2: un medio sin dueño se asigna a la cuenta de la primera publicación que lo usa', async () => {
    const { A, B } = await threeAccounts();
    const up = await upload(t, s, await jpeg(1080, 1080), 'libre.jpg');
    const free = up.json().media as Json;
    expect(free.accountId).toBeNull();
    const pa = await schedule(A, 5 * MIN, 'a', free.id);
    expect(post(pa.id).media_ids).toEqual([free.id]);
    expect(((await api('GET', `/api/media/${free.id}`)).json().media as Json).accountId).toBe(A.id);
    const rejected = await api('POST', '/api/posts', {
      accountId: B.id,
      type: 'image',
      caption: 'b',
      mediaIds: [free.id],
      action: 'draft',
    });
    expect(rejected.statusCode).toBe(422);
    expect(JSON.stringify(rejected.json().error.details)).toContain('otra cuenta');
  });

  it('BUG-MC-2: un medio subido con accountId solo lo usa esa cuenta', async () => {
    const { A, B } = await threeAccounts();
    const up = await upload(t, s, await jpeg(1080, 1080), 'de-a.jpg', { accountId: A.id });
    const res = await api('POST', '/api/posts', {
      accountId: B.id,
      type: 'image',
      caption: '',
      mediaIds: [(up.json().media as Json).id],
      action: 'draft',
    });
    expect(res.statusCode).toBe(422);
  });

  it('subir un medio con un accountId inexistente → 422', async () => {
    const up = await upload(t, s, await jpeg(1080, 1080), 'x.jpg', { accountId: 'fantasma' });
    expect(up.statusCode).toBe(422);
  });
});

describe('multicuenta: altas, duplicados y límites', () => {
  beforeEach(async () => {
    await newApp();
  });

  // BUG-MC-1: un igUserId solo puede darse de alta una vez (409 ACCOUNT_DUPLICATE + índice UNIQUE).
  it('BUG-MC-1: dar de alta dos veces el mismo igUserId se rechaza', async () => {
    const body = { label: 'X', igUserId: '17840000000000099', appId: '1', accessToken: 't', apiMode: 'instagram_login' };
    expect((await api('POST', '/api/accounts', body)).statusCode).toBe(201);
    const dup = await api('POST', '/api/accounts', { ...body, label: 'Y' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('ACCOUNT_DUPLICATE');
    expect(dup.json().error.message).toContain('Ya existe una cuenta');
    expect((await api('GET', '/api/accounts')).json().accounts).toHaveLength(1);
  });

  it('BUG-MC-1b: editar una cuenta para que repita el igUserId de otra se rechaza', async () => {
    const a = await addAccount(1, 'instagram_login');
    const b = await addAccount(2, 'instagram_login');
    const res = await api('PATCH', `/api/accounts/${b.id}`, { igUserId: a.igUserId });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('ACCOUNT_DUPLICATE');
    // Guardar su propio igUserId (sin cambios) sí se admite.
    expect((await api('PATCH', `/api/accounts/${b.id}`, { igUserId: b.igUserId })).statusCode).toBe(200);
  });

  it('BUG-MC-1 (variante): el mismo igUserId con otro apiMode también se rechaza', async () => {
    const a = await addAccount(1, 'instagram_login');
    const dup = await api('POST', '/api/accounts', {
      label: 'misma cuenta, otro modo',
      igUserId: a.igUserId,
      appId: 'x',
      accessToken: 'otro',
      apiMode: 'facebook_login',
    });
    expect(dup.statusCode).toBe(409);
  });

  it('no hay límite de número de cuentas (30 cuentas, listado completo y ordenado)', async () => {
    for (let i = 0; i < 30; i++) {
      const res = await api('POST', '/api/accounts', {
        label: `Cuenta ${i}`,
        igUserId: `1784100000000${String(i).padStart(4, '0')}`,
        appId: '1',
        accessToken: `t${i}`,
        apiMode: i % 2 ? 'facebook_login' : 'instagram_login',
      });
      expect(res.statusCode).toBe(201);
    }
    const list = (await api('GET', '/api/accounts')).json().accounts as Json[];
    expect(list).toHaveLength(30);
    expect(new Set(list.map((a) => a.id)).size).toBe(30);
  });

  it('zona horaria por cuenta: se guarda y se devuelve por cuenta; una inválida se rechaza', async () => {
    const { A, B, C } = await threeAccounts();
    const list = Object.fromEntries(((await api('GET', '/api/accounts')).json().accounts as Json[]).map((a) => [a.id, a.timezone]));
    expect(list).toEqual({ [A.id]: 'Europe/Madrid', [B.id]: 'America/Mexico_City', [C.id]: 'Asia/Tokyo' });
    const bad = await api('PATCH', `/api/accounts/${A.id}`, { timezone: 'Marte/Olimpo' });
    expect(bad.statusCode).toBe(422);
    // El servidor guarda siempre UTC: la misma hora UTC es la misma publicación, sea cual sea la zona.
    const p1 = await schedule(A, 5 * MIN, 'a');
    const p2 = await schedule(C, 5 * MIN, 'c');
    expect(post(p1.id).scheduled_at).toBe(post(p2.id).scheduled_at);
  });
});

describe('multicuenta: modos mezclados, cuota y renovación de tokens', () => {
  it('verify usa /me en Instagram Login y /{igUserId} en Facebook Login; el mismatch solo aplica a Instagram Login', async () => {
    await newApp();
    const { A, C } = await threeAccounts();
    // La API simulada por defecto responde user_id=17840000000000000 en /me: no coincide con A.
    const va = await api('POST', `/api/accounts/${A.id}/verify`);
    expect(va.statusCode).toBe(422);
    expect(va.json().error.code).toBe('ACCOUNT_MISMATCH');
    const vc = await api('POST', `/api/accounts/${C.id}/verify`);
    expect(vc.statusCode).toBe(200);
    expect(vc.json().account.status).toBe('ok');
    const calls = t.graph.calls;
    expect(forToken(calls, A.token)[0]!.url.host).toBe(IG_HOST);
    expect(forToken(calls, A.token)[0]!.path).toMatch(/\/me$/);
    expect(forToken(calls, C.token)[0]!.url.host).toBe(FB_HOST);
    expect(forToken(calls, C.token)[0]!.path).toContain(`/${C.igUserId}`);
    // El error de A no contamina a C y viceversa.
    const accounts = Object.fromEntries(((await api('GET', '/api/accounts')).json().accounts as Json[]).map((a) => [a.id, a]));
    expect(accounts[A.id].status).toBe('error');
    expect(accounts[C.id].status).toBe('ok');
    // Renovación manual: solo Instagram Login.
    const rc = await api('POST', `/api/accounts/${C.id}/refresh-token`);
    expect(rc.statusCode).toBe(422);
    expect(rc.json().error.code).toBe('TOKEN_REFRESH_UNSUPPORTED');
  });

  it('la cuota se consulta por cuenta (token e igUserId propios)', async () => {
    const usage: Record<string, number> = { '17840000000000001': 7, '17840000000000002': 49, '17840000000000003': 0 };
    const graph = fakeGraph((call) => {
      if (call.path.endsWith('/content_publishing_limit')) {
        const ig = call.path.split('/').at(-2)!;
        return { body: { data: [{ quota_usage: usage[ig], config: { quota_total: 50 } }] } };
      }
      return graph.defaultHandler(call);
    });
    await newApp(graph);
    const { A, B, C } = await threeAccounts();
    const res = await Promise.all([A, B, C].map((a) => api('GET', `/api/accounts/${a.id}/publishing-limit`)));
    expect(res.map((r) => r.json().quotaUsage)).toEqual([7, 49, 0]);
    for (const acc of [A, B, C]) {
      const c = forToken(graph.calls, acc.token);
      expect(c).toHaveLength(1);
      expect(c[0]!.path).toContain(`/${acc.igUserId}/content_publishing_limit`);
      expect(c[0]!.url.host).toBe(acc.mode === 'instagram_login' ? IG_HOST : FB_HOST);
    }
  });

  it('la renovación diaria trata cada cuenta con su token; el fallo de una no impide renovar las demás', async () => {
    const graph = fakeGraph((call) => {
      if (call.path.endsWith('/refresh_access_token')) {
        const tok = call.params.access_token!;
        if (tok === 'token-1-ig') return { status: 400, body: { error: { message: 'boom', code: 1 } } };
        return { body: { access_token: `${tok}-nuevo`, expires_in: 5184000 } };
      }
      return graph.defaultHandler(call);
    });
    await newApp(graph);
    const { A, B, C } = await threeAccounts();
    const soon = new Date(t.clock.now.getTime() + 3 * 86400_000).toISOString();
    for (const acc of [A, B, C]) t.ctx.accounts.update(acc.id, { token_expires_at: soon, status: 'ok' });

    const res = await t.scheduler['accountsService'].refreshExpiringTokens();
    expect(res).toEqual({ refreshed: 1, failed: 1 });
    expect(t.ctx.box.decrypt(t.ctx.accounts.get(A.id)!.access_token_enc!)).toBe('token-1-ig'); // intacto
    expect(t.ctx.box.decrypt(t.ctx.accounts.get(B.id)!.access_token_enc!)).toBe('token-2-ig-nuevo');
    expect(t.ctx.box.decrypt(t.ctx.accounts.get(C.id)!.access_token_enc!)).toBe('token-3-fb'); // fb: no se renueva
    expect(t.ctx.accounts.get(C.id)!.status).toBe('token_expiring');
    expect(t.ctx.accounts.get(B.id)!.status).toBe('ok'); // nueva caducidad: 60 días
  });
});

describe('multicuenta: borrar una cuenta', () => {
  beforeEach(async () => {
    await newApp();
  });

  it('borra solo las publicaciones de esa cuenta; las demás siguen programadas y se publican', async () => {
    const { A, B } = await threeAccounts();
    const pa = await schedule(A, 5 * MIN, 'a');
    const pb = await schedule(B, 5 * MIN, 'b');
    expect((await api('DELETE', `/api/accounts/${A.id}`)).statusCode).toBe(204);
    expect(t.ctx.posts.get(pa.id)).toBeUndefined();
    expect(post(pb.id).status).toBe('scheduled');
    t.clock.advance(6 * MIN);
    await t.scheduler.tick();
    expect(post(pb.id).status).toBe('published');
    expect(containerCalls(t.graph.calls)).toHaveLength(1);
    expect(forToken(t.graph.calls, A.token)).toHaveLength(0);
  });

  it('con una publicación en curso de esa cuenta responde 409 ACCOUNT_BUSY y no toca nada', async () => {
    const { A, B } = await threeAccounts();
    const pa = await schedule(A, 5 * MIN, 'a');
    t.ctx.posts.update(pa.id, { status: 'publishing' });
    const res = await api('DELETE', `/api/accounts/${A.id}`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('ACCOUNT_BUSY');
    // Borrar otra cuenta sí es posible.
    expect((await api('DELETE', `/api/accounts/${B.id}`)).statusCode).toBe(204);
  });

  // BUG-MC-4: al borrar una cuenta se borran sus medios (archivos y filas): nada queda huérfano y reutilizable.
  it('BUG-MC-4: GET /usage avisa de publicaciones pendientes y medios; el borrado elimina los medios y sus archivos', async () => {
    const { A, B } = await threeAccounts();
    await schedule(A, 5 * MIN, 'pendiente');
    await schedule(B, 5 * MIN, 'de B');
    const usage = (await api('GET', `/api/accounts/${A.id}/usage`)).json();
    expect(usage).toMatchObject({ pendingPosts: 1, totalPosts: 1, publishedPosts: 0, mediaCount: 1 });
    expect(usage.mediaSizeBytes).toBeGreaterThan(0);
    expect((await api('GET', '/api/accounts/no-existe/usage')).statusCode).toBe(404);

    const file = path.join(path.resolve(t.ctx.config.UPLOADS_DIR), new URL(A.mediaUrl).pathname.split('/').pop()!);
    expect(existsSync(file)).toBe(true);
    expect((await api('DELETE', `/api/accounts/${A.id}`)).statusCode).toBe(204);
    expect((await api('GET', `/api/media/${A.mediaId}`)).statusCode).toBe(404);
    expect(existsSync(file)).toBe(false);
    // Los medios de B no se tocan.
    expect((await api('GET', `/api/media/${B.mediaId}`)).statusCode).toBe(200);
  });

  it('BUG-MC-4: un medio sin dueño que solo usaba esa cuenta también se borra; si lo usa otra cuenta se conserva', async () => {
    const { A, B } = await threeAccounts();
    const free = (await upload(t, s, await jpeg(1080, 1080), 'libre.jpg')).json().media as Json;
    t.ctx.posts.create({
      account_id: A.id, type: 'image', caption: '', share_to_feed: false, cover_url: null, location_id: null,
      alt_text: null, collaborators: [], scheduled_at: null, status: 'draft', media_ids: [free.id],
    });
    const shared = (await upload(t, s, await jpeg(1080, 1080), 'compartido.jpg')).json().media as Json;
    for (const acc of [A, B]) {
      t.ctx.posts.create({
        account_id: acc.id, type: 'image', caption: '', share_to_feed: false, cover_url: null, location_id: null,
        alt_text: null, collaborators: [], scheduled_at: null, status: 'draft', media_ids: [shared.id],
      });
    }
    expect((await api('DELETE', `/api/accounts/${A.id}`)).statusCode).toBe(204);
    expect((await api('GET', `/api/media/${free.id}`)).statusCode).toBe(404);
    expect((await api('GET', `/api/media/${shared.id}`)).statusCode).toBe(200);
  });
});

describe('migración 004 (índice único de igUserId)', () => {
  it('con cuentas duplicadas no falla: avisa y no crea el índice; sin duplicados lo crea', () => {
    const db = openDatabase(':memory:');
    const dir = mkdtempSync(path.join(tmpdir(), 'im-mig-'));
    for (const f of readdirSync(MIGRATIONS_DIR)) {
      if (f < '004') copyFileSync(path.join(MIGRATIONS_DIR, f), path.join(dir, f));
    }
    runMigrations(db, dir);
    const ins = db.prepare(
      `INSERT INTO accounts (id, label, ig_user_id, app_id, timezone, created_at, updated_at) VALUES (?, 'x', ?, '1', 'UTC', 'n', 'n')`,
    );
    ins.run('a', '111');
    ins.run('b', '111');
    const warnings: string[] = [];
    const applied = runMigrations(db, MIGRATIONS_DIR, { warn: (_o, msg) => warnings.push(msg) });
    expect(applied).not.toContain('004_cuentas_ig_user_id_unico');
    expect(applied).toContain('005_pausa_y_borrado');
    expect(warnings.join(' ')).toContain('111');
    db.prepare('DELETE FROM accounts WHERE id = ?').run('b');
    expect(runMigrations(db, MIGRATIONS_DIR)).toEqual(['004_cuentas_ig_user_id_unico']);
    expect(() => ins.run('c', '111')).toThrow(/UNIQUE/);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('cuentas no listas (ACCOUNT_NOT_READY)', () => {
  beforeEach(async () => {
    await newApp();
  });

  it('programar o publicar en una cuenta unverified o error → 422; el borrador sí se admite', async () => {
    const A = await addAccount(1, 'instagram_login');
    for (const status of ['unverified', 'error'] as const) {
      t.ctx.accounts.update(A.id, { status });
      const base = { accountId: A.id, type: 'image', caption: 'x', mediaIds: [A.mediaId] };
      for (const action of ['schedule', 'publish_now']) {
        const res = await api('POST', '/api/posts', {
          ...base,
          action,
          scheduledAt: new Date(t.clock.now.getTime() + 5 * MIN).toISOString(),
        });
        expect(res.statusCode, `${status}/${action}`).toBe(422);
        expect(res.json().error.code).toBe('ACCOUNT_NOT_READY');
      }
      expect((await api('POST', '/api/posts', { ...base, action: 'draft' })).statusCode).toBe(201);
    }
    t.ctx.accounts.update(A.id, { status: 'token_expiring' });
    const ok = await api('POST', '/api/posts', {
      accountId: A.id, type: 'image', caption: 'x', mediaIds: [A.mediaId], action: 'schedule',
      scheduledAt: new Date(t.clock.now.getTime() + 5 * MIN).toISOString(),
    });
    expect(ok.statusCode).toBe(201);
  });
});
