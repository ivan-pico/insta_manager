import { afterEach, describe, expect, it } from 'vitest';
import { InstagramClient } from '../src/instagram/client.js';
import { InstagramApiError } from '../src/instagram/errors.js';
import type { AccountRow, ApiMode } from '../src/repos/accounts.js';
import { SyncService } from '../src/services/sync.js';
import { authed, createTestApp, login, type TestApp } from './helpers/app.js';
import { fakeGraph, igItem, mediaFeed, noSleep } from './helpers/fakeGraph.js';

const IG = '17840000000000000';

function makeClient(graph: ReturnType<typeof fakeGraph>, mode?: ApiMode) {
  return new InstagramClient({ version: 'v27.0', fetch: graph.fetch, sleep: noSleep, mode });
}

describe('InstagramClient.listMedia', () => {
  const items = [igItem(1), igItem(2), igItem(3)];

  it('pagina por cursores y pide los campos esperados', async () => {
    const g = mediaFeed(items, 2);
    const c = makeClient(g);
    const p1 = await c.listMedia({ igUserId: IG, accessToken: 't' }, { limit: 2 });
    expect(p1.items.map((i) => i.id)).toEqual(['ig-1', 'ig-2']);
    expect(p1.nextAfter).toBe('2');
    const p2 = await c.listMedia({ igUserId: IG, accessToken: 't' }, { after: p1.nextAfter, limit: 2 });
    expect(p2.items.map((i) => i.id)).toEqual(['ig-3']);
    expect(p2.nextAfter).toBeNull();
    const first = g.calls[0]!;
    expect(first.path).toBe(`/v27.0/${IG}/media`);
    expect(first.params.fields).toContain('media_product_type');
    expect(first.params.fields).toContain('children{id,media_type,media_url,thumbnail_url}');
    expect(g.calls[1]!.params.after).toBe('2');
    expect(p1.items[0]).toMatchObject({ caption: 'Publicación 1', mediaProductType: 'FEED', likeCount: 1 });
  });

  it('usa el host de cada modo', async () => {
    const a = mediaFeed(items);
    await makeClient(a, 'instagram_login').listMedia({ igUserId: IG, accessToken: 't' });
    expect(a.calls[0]!.url.host).toBe('graph.instagram.com');
    const b = mediaFeed(items);
    await makeClient(b, 'facebook_login').listMedia({ igUserId: IG, accessToken: 't' });
    expect(b.calls[0]!.url.host).toBe('graph.facebook.com');
  });

  it('lee los hijos de un carrusel', async () => {
    const g = mediaFeed([
      igItem(1, {
        media_type: 'CAROUSEL_ALBUM',
        children: { data: [{ id: 'c1', media_type: 'IMAGE', media_url: 'u1' }, { id: 'c2', media_type: 'VIDEO', thumbnail_url: 't2' }] },
      }),
    ]);
    const res = await makeClient(g).listMedia({ igUserId: IG, accessToken: 't' });
    expect(res.items[0]!.children).toEqual([
      { id: 'c1', mediaType: 'IMAGE', mediaUrl: 'u1', thumbnailUrl: null },
      { id: 'c2', mediaType: 'VIDEO', mediaUrl: null, thumbnailUrl: 't2' },
    ]);
  });

  it('reintenta con campos básicos si la API rechaza un campo (código 100)', async () => {
    const g: ReturnType<typeof fakeGraph> = fakeGraph((call) => {
      if (call.params.fields?.includes('media_product_type')) {
        return { status: 400, body: { error: { message: 'Tried accessing nonexisting field (media_product_type)', code: 100 } } };
      }
      return { body: { data: [igItem(1)] } };
    });
    const res = await makeClient(g).listMedia({ igUserId: IG, accessToken: 't' });
    expect(res.items).toHaveLength(1);
    expect(g.calls[1]!.params.fields).not.toContain('media_product_type');
  });

  it.each([4, 17, 32, 613])('lanza un error transitorio con el código de límite %i', async (code) => {
    const g = fakeGraph(() => ({ status: 400, body: { error: { message: 'límite', code } } }));
    const err = await makeClient(g).listMedia({ igUserId: IG, accessToken: 't' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstagramApiError);
    expect((err as InstagramApiError).code).toBe(code);
    expect((err as InstagramApiError).transient).toBe(true);
  });
});

let t: TestApp;
afterEach(async () => {
  await t?.close();
});

let seedSeq = 0;
function seedAccount(extra: Partial<AccountRow> = {}, mode: ApiMode = 'instagram_login'): AccountRow {
  const row = t.ctx.accounts.create({
    label: 'Prueba',
    ig_user_id: seedSeq++ === 0 ? IG : `${IG}${seedSeq}`,
    api_mode: mode,
    app_id: '1',
    app_secret_enc: null,
    access_token_enc: t.ctx.box.encrypt('token'),
    timezone: 'Europe/Madrid',
  });
  return t.ctx.accounts.update(row.id, { status: 'ok', ...extra })!;
}

describe('repositorio instagram_media', () => {
  it('hace upsert sin duplicar y refresca las URLs', async () => {
    t = await createTestApp();
    const acc = seedAccount();
    const mk = (url: string) => ({
      id: 'ig-1', caption: 'a', mediaType: 'IMAGE', mediaProductType: 'FEED', mediaUrl: url, thumbnailUrl: null,
      permalink: 'https://www.instagram.com/p/A/', timestamp: '2026-11-01T10:00:00+0000', likeCount: 1, commentsCount: 0, children: [],
    });
    expect(t.ctx.instagramMedia.upsertMany(acc.id, [mk('https://cdn/1')], 'x')).toMatchObject({ created: 1, updated: 0 });
    expect(t.ctx.instagramMedia.upsertMany(acc.id, [mk('https://cdn/2')], 'y')).toMatchObject({ created: 0, updated: 1 });
    const rows = t.ctx.instagramMedia.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.media_url).toBe('https://cdn/2');
    expect(rows[0]!.timestamp).toBe('2026-11-01T10:00:00.000Z');
  });

  it('enlaza con publicaciones de la app y no las duplica en el listado', async () => {
    t = await createTestApp();
    const acc = seedAccount();
    const post = t.ctx.posts.create({
      account_id: acc.id, type: 'image', caption: 'mía', share_to_feed: false, cover_url: null, location_id: null,
      alt_text: null, collaborators: [], scheduled_at: null, status: 'published', media_ids: [],
    });
    t.ctx.posts.update(post.id, { ig_media_id: 'ig-1' });
    const base = { caption: null, mediaType: 'IMAGE', mediaProductType: null, mediaUrl: null, thumbnailUrl: null, timestamp: '2026-11-01T10:00:00Z', likeCount: null, commentsCount: null, children: [] };
    const res = t.ctx.instagramMedia.upsertMany(
      acc.id,
      [{ ...base, id: 'ig-1', permalink: 'https://www.instagram.com/p/A/' }, { ...base, id: 'ig-2', permalink: null }],
      'x',
    );
    expect(res.linked).toBe(1);
    expect(t.ctx.instagramMedia.list().map((r) => r.ig_media_id)).toEqual(['ig-2']);
    expect(t.ctx.posts.get(post.id)!.permalink).toBe('https://www.instagram.com/p/A/');
  });
});

describe('POST /api/accounts/:id/sync-media y GET /api/instagram-media', () => {
  it('sincroniza todas las páginas y las expone con source instagram', async () => {
    const graph = mediaFeed([igItem(1), igItem(2), igItem(3), igItem(4), igItem(5)], 2);
    t = await createTestApp({ graph });
    const acc = seedAccount();
    const s = await login(t);
    const req = authed(t, s);
    const res = await req('POST', `/api/accounts/${acc.id}/sync-media`);
    expect(res.statusCode).toBe(200);
    const body = res.json() as { account: { lastSyncAt: string; lastSyncError: null }; sync: { fetched: number; created: number; stopped: string } };
    expect(body.sync).toMatchObject({ fetched: 5, created: 5, stopped: 'complete' });
    expect(body.account.lastSyncAt).toBeTruthy();
    expect(body.account.lastSyncError).toBeNull();

    const list = (await req('GET', `/api/instagram-media?accountId=${acc.id}`)).json() as {
      media: { source: string; status: string; publishedAt: string; permalink: string; igMediaId: string }[];
    };
    expect(list.media).toHaveLength(5);
    expect(list.media[0]).toMatchObject({ source: 'instagram', status: 'published', igMediaId: 'ig-1' });

    // Filtros por fechas y cuenta.
    const from = list.media[3]!.publishedAt;
    const to = list.media[1]!.publishedAt;
    const filtered = (await req('GET', `/api/instagram-media?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)).json() as { media: unknown[] };
    expect(filtered.media).toHaveLength(3);
    const other = (await req('GET', '/api/instagram-media?accountId=otra')).json() as { media: unknown[] };
    expect(other.media).toHaveLength(0);

    // Las publicaciones de la app llevan source "app".
    const posts = (await req('GET', '/api/posts')).json() as { posts: unknown[] };
    expect(posts.posts).toEqual([]);
  });

  it('en sincronizaciones posteriores solo avanza hasta encontrar elementos conocidos', async () => {
    const graph = mediaFeed([igItem(1), igItem(2), igItem(3), igItem(4), igItem(5), igItem(6)], 2);
    t = await createTestApp({ graph });
    const acc = seedAccount();
    const sync = new SyncService(t.ctx);
    await sync.syncAccount(acc.id);
    const before = graph.calls.filter((c) => c.path.endsWith('/media')).length;
    expect(before).toBe(3);
    const res = await sync.syncAccount(acc.id);
    expect(res.stopped).toBe('known');
    expect(graph.calls.filter((c) => c.path.endsWith('/media')).length - before).toBe(1);
  });

  it('respeta IG_SYNC_MAX_ITEMS en la primera sincronización', async () => {
    const graph = mediaFeed(Array.from({ length: 10 }, (_, i) => igItem(i + 1)), 3);
    t = await createTestApp({ graph, env: { IG_SYNC_MAX_ITEMS: '5', IG_SYNC_PAGE_SIZE: '3' } });
    const acc = seedAccount();
    const res = await new SyncService(t.ctx).syncAccount(acc.id);
    expect(res).toMatchObject({ fetched: 5, stopped: 'limit' });
    expect(t.ctx.instagramMedia.count(acc.id)).toBe(5);
  });

  it('se detiene ante un límite de la API, conserva lo guardado y deja el error en la cuenta', async () => {
    let n = 0;
    const graph = fakeGraph((call) => {
      if (call.path.endsWith('/media') && call.method === 'GET') {
        n += 1;
        return n >= 2
          ? { status: 400, body: { error: { message: 'Application request limit reached', code: 4 } } }
          : { body: { data: [igItem(1), igItem(2)], paging: { cursors: { after: '2' }, next: 'https://x/next' } } };
      }
      return graph.defaultHandler(call);
    });
    t = await createTestApp({ graph });
    const acc = seedAccount();
    const res = await new SyncService(t.ctx).syncAccount(acc.id);
    expect(res.stopped).toBe('rate_limited');
    expect(res.fetched).toBe(2);
    expect(t.ctx.instagramMedia.count(acc.id)).toBe(2);
    const row = t.ctx.accounts.get(acc.id)!;
    expect(row.last_sync_error).toContain('Límite');
    expect(row.status).toBe('ok');
    // La ruta manual responde 200 (no es un fallo) y lo refleja en la cuenta.
    const s = await login(t);
    const http = await authed(t, s)('POST', `/api/accounts/${acc.id}/sync-media`);
    expect(http.statusCode).toBe(200);
    expect((http.json() as { sync: { stopped: string }; account: { lastSyncError: string } }).sync.stopped).toBe('rate_limited');
  });

  it('la ruta responde 409 si ya hay una sincronización en curso y 502 ante errores permanentes', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const graph = fakeGraph(async () => {
      await gate;
      return { body: { data: [] } };
    });
    t = await createTestApp({ graph });
    const acc = seedAccount();
    const s = await login(t);
    const req = authed(t, s);
    const first = req('POST', `/api/accounts/${acc.id}/sync-media`);
    await new Promise((r) => setTimeout(r, 50));
    const second = await req('POST', `/api/accounts/${acc.id}/sync-media`);
    expect(second.statusCode).toBe(409);
    expect((second.json() as { error: { code: string } }).error.code).toBe('SYNC_IN_PROGRESS');
    release();
    expect((await first).statusCode).toBe(200);
  });

  it('error permanente: 502 y lastSyncError; token inválido marca la cuenta en error', async () => {
    const graph = fakeGraph(() => ({ status: 400, body: { error: { message: 'Invalid OAuth access token', code: 190 } } }));
    t = await createTestApp({ graph });
    const acc = seedAccount();
    const s = await login(t);
    const res = await authed(t, s)('POST', `/api/accounts/${acc.id}/sync-media`);
    expect(res.statusCode).toBe(502);
    const row = t.ctx.accounts.get(acc.id)!;
    expect(row.last_sync_error).toContain('Invalid OAuth');
    expect(row.status).toBe('error');
  });
});

describe('programador: sincronización', () => {
  it('syncAllAccounts sincroniza solo cuentas con estado ok', async () => {
    const graph = mediaFeed([igItem(1)]);
    t = await createTestApp({ graph });
    const ok = seedAccount();
    const bad = seedAccount({ status: 'error' });
    const res = await t.scheduler.syncAllAccounts();
    expect(res).toEqual({ synced: 1, failed: 0 });
    expect(t.ctx.instagramMedia.count(ok.id)).toBe(1);
    expect(t.ctx.instagramMedia.count(bad.id)).toBe(0);
  });

  it('sincroniza tras una publicación correcta', async () => {
    const graph = mediaFeed([igItem(1)]);
    t = await createTestApp({ graph });
    const acc = seedAccount();
    const media = t.ctx.media.create({
      account_id: null, kind: 'image', mime_type: 'image/jpeg', size_bytes: 1, width: 1080, height: 1080,
      duration_sec: null, filename: 'a'.repeat(32) + '.jpg',
    });
    t.ctx.posts.create({
      account_id: acc.id, type: 'image', caption: 'hola', share_to_feed: false, cover_url: null, location_id: null,
      alt_text: null, collaborators: [], scheduled_at: new Date(t.clock.now.getTime() - 1000).toISOString(),
      status: 'scheduled', media_ids: [media.id],
    });
    await t.scheduler.tick();
    await t.scheduler.idle();
    expect(graph.calls.some((c) => c.method === 'GET' && c.path.endsWith('/media'))).toBe(true);
    expect(t.ctx.accounts.get(acc.id)!.last_sync_at).toBeTruthy();
  });

  it('no solapa dos sincronizaciones de la misma cuenta', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const graph = fakeGraph(async () => {
      await gate;
      return { body: { data: [] } };
    });
    t = await createTestApp({ graph });
    const acc = seedAccount();
    const sync = new SyncService(t.ctx);
    const first = sync.syncAccount(acc.id);
    await expect(sync.syncAccount(acc.id)).rejects.toMatchObject({ code: 'SYNC_IN_PROGRESS' });
    expect(await t.scheduler.syncAllAccounts()).toEqual({ synced: 0, failed: 0 });
    release();
    await first;
  });
});
