import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountRow, ApiMode } from '../src/repos/accounts.js';
import { authed, createTestApp, login, type Session, type TestApp } from './helpers/app.js';
import { fakeGraph, igItem, type RecordedCall } from './helpers/fakeGraph.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

let t: TestApp;
let s: Session;
let api: ReturnType<typeof authed>;

afterEach(async () => {
  await t?.close();
});

let seq = 0;

async function boot(handler?: (call: RecordedCall) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>) {
  const graph = fakeGraph(handler ? (call) => handler(call) : () => ({ body: { success: true } }));
  t = await createTestApp({ graph });
  s = await login(t);
  api = authed(t, s);
  return graph;
}

function seedAccount(mode: ApiMode = 'facebook_login'): AccountRow {
  seq += 1;
  const row = t.ctx.accounts.create({
    label: `Cuenta ${seq}`,
    ig_user_id: `1784${String(seq).padStart(12, '0')}`,
    api_mode: mode,
    app_id: '1',
    app_secret_enc: null,
    access_token_enc: t.ctx.box.encrypt('token-secreto-NO-DEBE-LOGUEARSE'),
    timezone: 'Europe/Madrid',
  });
  return t.ctx.accounts.update(row.id, { status: 'ok' })!;
}

/** Siembra una publicación sincronizada y devuelve su fila. */
function seedIgMedia(accountId: string, n = 1) {
  t.ctx.instagramMedia.upsertMany(accountId, [{ ...mediaItem(n) }], t.clock.now.toISOString());
  return t.ctx.instagramMedia.findByIgId(accountId, `ig-${n}`)!;
}

function mediaItem(n: number) {
  const it = igItem(n) as Json;
  return {
    id: it.id as string,
    caption: it.caption as string,
    mediaType: 'IMAGE',
    mediaProductType: 'FEED',
    mediaUrl: it.media_url as string,
    thumbnailUrl: null,
    permalink: it.permalink as string,
    timestamp: it.timestamp as string,
    likeCount: 1,
    commentsCount: 0,
    children: [],
  };
}

function seedPublishedPost(accountId: string, igMediaId: string) {
  const media = t.ctx.media.create({
    account_id: accountId, kind: 'image', mime_type: 'image/jpeg', size_bytes: 10, width: 1080, height: 1080,
    duration_sec: null, filename: `${Math.random().toString(16).slice(2).padEnd(32, '0').slice(0, 32)}.jpg`,
  });
  const post = t.ctx.posts.create({
    account_id: accountId, type: 'image', caption: 'creada en la app', share_to_feed: false, cover_url: null,
    location_id: null, alt_text: null, collaborators: [], scheduled_at: null, status: 'draft', media_ids: [media.id],
  });
  return t.ctx.posts.update(post.id, {
    status: 'published', ig_media_id: igMediaId, permalink: 'https://www.instagram.com/p/APP/', published_at: t.clock.now.toISOString(),
  })!;
}

const deleteBody = { confirm: 'BORRAR' };

describe('DELETE /api/instagram-media/:id (borrar de Instagram)', () => {
  it('exige confirm: "BORRAR" en el cuerpo y no llama a Instagram sin él', async () => {
    const g = await boot();
    const row = seedIgMedia(seedAccount().id);
    for (const payload of [undefined, {}, { confirm: 'borrar' }, { confirm: true }, { confirm: 'SI' }]) {
      const res = await api('DELETE', `/api/instagram-media/${row.id}`, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(422);
      expect(res.json().error.code).toBe('CONFIRMATION_REQUIRED');
    }
    expect(g.calls).toHaveLength(0);
    expect(t.ctx.instagramMedia.get(row.id)).toBeDefined();
  });

  it('borra en Instagram (DELETE en graph.facebook.com) y elimina la fila local', async () => {
    const g = await boot(() => ({ body: { success: true, deleted_id: 'ig-1' } }));
    const acc = seedAccount();
    const row = seedIgMedia(acc.id);
    const res = await api('DELETE', `/api/instagram-media/${row.id}`, deleteBody);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ deleted: true, igMediaId: 'ig-1', via: 'DELETE', alreadyGone: false, postIds: [] });
    expect(g.calls).toHaveLength(1);
    expect(g.calls[0]).toMatchObject({ method: 'DELETE', path: '/v27.0/ig-1' });
    expect(g.calls[0]!.url.host).toBe('graph.facebook.com');
    expect(g.calls[0]!.params.access_token).toBe('token-secreto-NO-DEBE-LOGUEARSE');
    expect(t.ctx.instagramMedia.get(row.id)).toBeUndefined();
    expect((await api('GET', '/api/instagram-media')).json().media).toEqual([]);
  });

  it('con una cuenta de Instagram Login responde 422 DELETE_UNSUPPORTED_MODE sin llamar a la API', async () => {
    const g = await boot();
    const row = seedIgMedia(seedAccount('instagram_login').id);
    const res = await api('DELETE', `/api/instagram-media/${row.id}`, deleteBody);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('DELETE_UNSUPPORTED_MODE');
    expect(res.json().error.message).toContain('Facebook Login');
    expect(g.calls).toHaveLength(0);
    expect(t.ctx.instagramMedia.get(row.id)).toBeDefined();
  });

  it.each([10, 200])('el error de permiso %i se traduce a un aviso sobre instagram_manage_contents y no borra nada local', async (code) => {
    await boot(() => ({ status: 403, body: { error: { message: `(#${code}) Permission denied`, code } } }));
    const row = seedIgMedia(seedAccount().id);
    const res = await api('DELETE', `/api/instagram-media/${row.id}`, deleteBody);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('INSTAGRAM_PERMISSION_MISSING');
    expect(res.json().error.message).toBe(
      'Falta el permiso instagram_manage_contents en la app de Meta; añádelo y genera un token nuevo',
    );
    expect(t.ctx.instagramMedia.get(row.id)).toBeDefined();
  });

  it('un hijo de carrusel o un anuncio (-1 / 2207073) → 422 MEDIA_NOT_DELETABLE', async () => {
    await boot(() => ({ status: 400, body: { error: { message: 'media type not supported', code: -1, error_subcode: 2207073 } } }));
    const row = seedIgMedia(seedAccount().id);
    const res = await api('DELETE', `/api/instagram-media/${row.id}`, deleteBody);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('MEDIA_NOT_DELETABLE');
    expect(res.json().error.message).toContain('carrusel');
    expect(t.ctx.instagramMedia.get(row.id)).toBeDefined();
  });

  it('si DELETE no se admite reintenta con POST + method=delete y lo indica en la respuesta', async () => {
    const g = await boot((call) =>
      call.method === 'DELETE' ? { status: 405, body: { error: { message: 'nope', code: 100 } } } : { body: { success: true } },
    );
    const row = seedIgMedia(seedAccount().id);
    const res = await api('DELETE', `/api/instagram-media/${row.id}`, deleteBody);
    expect(res.statusCode).toBe(200);
    expect(res.json().via).toBe('POST');
    expect(g.calls.map((c) => c.method)).toEqual(['DELETE', 'POST']);
    expect(g.calls[1]!.params.method).toBe('delete');
  });

  it('si la publicación ya no existe en Instagram (100/33) limpia lo local y lo indica', async () => {
    await boot(() => ({ status: 400, body: { error: { message: 'Object does not exist', code: 100, error_subcode: 33 } } }));
    const row = seedIgMedia(seedAccount().id);
    const res = await api('DELETE', `/api/instagram-media/${row.id}`, deleteBody);
    expect(res.statusCode).toBe(200);
    expect(res.json().alreadyGone).toBe(true);
    expect(t.ctx.instagramMedia.get(row.id)).toBeUndefined();
  });

  it('otros errores de Instagram → 502 y no se toca lo local; un token inválido deja la cuenta en error', async () => {
    await boot(() => ({ status: 400, body: { error: { message: 'Error validating access token', code: 190 } } }));
    const acc = seedAccount();
    const row = seedIgMedia(acc.id);
    const res = await api('DELETE', `/api/instagram-media/${row.id}`, deleteBody);
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('INSTAGRAM_ERROR');
    expect(t.ctx.instagramMedia.get(row.id)).toBeDefined();
    expect(t.ctx.accounts.get(acc.id)!.status).toBe('error');
  });

  it('una publicación enlazada con un post de la app lo marca con deletedOnInstagramAt (sigue published)', async () => {
    await boot();
    const acc = seedAccount();
    const row = seedIgMedia(acc.id);
    const post = seedPublishedPost(acc.id, row.ig_media_id);
    const res = await api('DELETE', `/api/instagram-media/${row.id}`, deleteBody);
    expect(res.statusCode).toBe(200);
    expect(res.json().postIds).toEqual([post.id]);
    const after = (await api('GET', `/api/posts/${post.id}`)).json().post;
    expect(after.status).toBe('published');
    expect(after.deletedOnInstagramAt).toBe(t.clock.now.toISOString());
    expect(after.igMediaId).toBe(row.ig_media_id);
  });

  it('404 si no existe, y exige sesión y CSRF', async () => {
    await boot();
    expect((await api('DELETE', '/api/instagram-media/no-existe', deleteBody)).statusCode).toBe(404);
    const row = seedIgMedia(seedAccount().id);
    const noSession = await t.app.inject({ method: 'DELETE', url: `/api/instagram-media/${row.id}`, payload: deleteBody });
    expect(noSession.statusCode).toBe(401);
    const noCsrf = await t.app.inject({
      method: 'DELETE', url: `/api/instagram-media/${row.id}`, payload: deleteBody, headers: { cookie: s.cookie },
    });
    expect(noCsrf.statusCode).toBe(403);
    expect(t.ctx.instagramMedia.get(row.id)).toBeDefined();
  });

  it('se registra con nivel info y sin tokens', async () => {
    await boot();
    const info = vi.spyOn(t.ctx.logger, 'info');
    const row = seedIgMedia(seedAccount().id);
    await api('DELETE', `/api/instagram-media/${row.id}`, deleteBody);
    const logged = JSON.stringify(info.mock.calls);
    expect(info).toHaveBeenCalled();
    expect(logged).toContain('Publicación borrada de Instagram');
    expect(logged).toContain('ig-1');
    expect(logged).not.toContain('token-secreto');
  });
});

describe('POST /api/posts/:id/delete-on-instagram', () => {
  it('exige confirm, borra en Instagram, marca el post y elimina la fila sincronizada enlazada', async () => {
    const g = await boot();
    const acc = seedAccount();
    const row = seedIgMedia(acc.id);
    const post = seedPublishedPost(acc.id, row.ig_media_id);
    const noConfirm = await api('POST', `/api/posts/${post.id}/delete-on-instagram`, {});
    expect(noConfirm.statusCode).toBe(422);
    expect(noConfirm.json().error.code).toBe('CONFIRMATION_REQUIRED');
    expect(g.calls).toHaveLength(0);

    const res = await api('POST', `/api/posts/${post.id}/delete-on-instagram`, deleteBody);
    expect(res.statusCode).toBe(200);
    expect(res.json().post).toMatchObject({ id: post.id, status: 'published', deletedOnInstagramAt: t.clock.now.toISOString() });
    expect(g.calls[0]).toMatchObject({ method: 'DELETE', path: '/v27.0/ig-1' });
    expect(t.ctx.instagramMedia.get(row.id)).toBeUndefined();

    // Ya borrada: no se puede repetir.
    const again = await api('POST', `/api/posts/${post.id}/delete-on-instagram`, deleteBody);
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('ALREADY_DELETED_ON_INSTAGRAM');
  });

  it('funciona sin fila sincronizada y rechaza posts no publicados', async () => {
    const g = await boot();
    const acc = seedAccount();
    const post = seedPublishedPost(acc.id, 'ig-77');
    expect((await api('POST', `/api/posts/${post.id}/delete-on-instagram`, deleteBody)).statusCode).toBe(200);
    expect(g.calls[0]!.path).toBe('/v27.0/ig-77');

    const draft = t.ctx.posts.update(seedPublishedPost(acc.id, 'ig-78').id, { status: 'draft', ig_media_id: null as unknown as string })!;
    const res = await api('POST', `/api/posts/${draft.id}/delete-on-instagram`, deleteBody);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('POST_NOT_PUBLISHED');
    expect((await api('POST', '/api/posts/no-existe/delete-on-instagram', deleteBody)).statusCode).toBe(404);
  });

  it('con Instagram Login → 422 y el post queda intacto', async () => {
    const g = await boot();
    const acc = seedAccount('instagram_login');
    const post = seedPublishedPost(acc.id, 'ig-5');
    const res = await api('POST', `/api/posts/${post.id}/delete-on-instagram`, deleteBody);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('DELETE_UNSUPPORTED_MODE');
    expect(g.calls).toHaveLength(0);
    expect(t.ctx.posts.get(post.id)!.deleted_on_instagram_at).toBeNull();
  });

  it('un error de permiso no marca el post', async () => {
    await boot(() => ({ status: 400, body: { error: { message: '(#200) Requires permission', code: 200 } } }));
    const post = seedPublishedPost(seedAccount().id, 'ig-5');
    const res = await api('POST', `/api/posts/${post.id}/delete-on-instagram`, deleteBody);
    expect(res.statusCode).toBe(403);
    expect(t.ctx.posts.get(post.id)!.deleted_on_instagram_at).toBeNull();
  });
});

describe('comentarios', () => {
  const commentsPayload = {
    data: [
      { id: 'c1', text: 'Genial', username: 'ana', timestamp: '2026-11-30T10:00:00+0000', like_count: 2, hidden: false, replies: { data: [{ id: 'r1', text: 'Gracias', username: 'yo' }] } },
    ],
    paging: { cursors: { after: 'N1' }, next: 'x' },
  };

  it('lista con paginación y respuestas, tanto por la publicación sincronizada como por el post de la app', async () => {
    const g = await boot(() => ({ body: commentsPayload }));
    const acc = seedAccount();
    const row = seedIgMedia(acc.id);
    const post = seedPublishedPost(acc.id, 'ig-app');
    const a = await api('GET', `/api/instagram-media/${row.id}/comments?after=PREV&limit=5`);
    expect(a.statusCode).toBe(200);
    expect(a.json().nextAfter).toBe('N1');
    expect(a.json().comments[0]).toMatchObject({ id: 'c1', text: 'Genial', username: 'ana', likeCount: 2, hidden: false });
    expect(a.json().comments[0].replies[0]).toMatchObject({ id: 'r1', text: 'Gracias' });
    expect(g.calls[0]).toMatchObject({ method: 'GET', path: '/v27.0/ig-1/comments' });
    expect(g.calls[0]!.params).toMatchObject({ after: 'PREV', limit: '5' });

    const b = await api('GET', `/api/posts/${post.id}/comments`);
    expect(b.statusCode).toBe(200);
    expect(g.calls[1]!.path).toBe('/v27.0/ig-app/comments');
    expect((await api('GET', '/api/instagram-media/nada/comments')).statusCode).toBe(404);
    expect((await api('GET', `/api/posts/${post.id}/comments?limit=500`)).statusCode).toBe(422);
  });

  it('responder, ocultar/mostrar y borrar llaman a la API con el id del comentario', async () => {
    const g = await boot((call) => (call.path.endsWith('/replies') ? { body: { id: 'r99' } } : { body: { success: true } }));
    const row = seedIgMedia(seedAccount().id);
    const base = `/api/instagram-media/${row.id}/comments/c1`;

    const reply = await api('POST', `${base}/replies`, { message: '  ¡Gracias!  ' });
    expect(reply.statusCode).toBe(201);
    expect(reply.json()).toEqual({ id: 'r99' });
    expect(g.calls[0]).toMatchObject({ method: 'POST', path: '/v27.0/c1/replies' });
    expect(g.calls[0]!.params.message).toBe('¡Gracias!');

    const hide = await api('PATCH', base, { hidden: true });
    expect(hide.json()).toEqual({ id: 'c1', hidden: true });
    expect(g.calls[1]).toMatchObject({ method: 'POST', path: '/v27.0/c1' });
    expect(g.calls[1]!.params.hide).toBe('true');
    await api('PATCH', base, { hidden: false });
    expect(g.calls[2]!.params.hide).toBe('false');

    const del = await api('DELETE', base);
    expect(del.statusCode).toBe(204);
    expect(g.calls[3]).toMatchObject({ method: 'DELETE', path: '/v27.0/c1' });
  });

  it('valida la respuesta y el cuerpo de ocultar', async () => {
    const g = await boot();
    const row = seedIgMedia(seedAccount().id);
    const base = `/api/instagram-media/${row.id}/comments/c1`;
    expect((await api('POST', `${base}/replies`, { message: '   ' })).statusCode).toBe(422);
    expect((await api('POST', `${base}/replies`, { message: 'x'.repeat(2201) })).statusCode).toBe(422);
    expect((await api('PATCH', base, { hidden: 'si' })).statusCode).toBe(422);
    expect((await api('DELETE', `/api/instagram-media/${row.id}/comments/..%2Fx`)).statusCode).toBe(422);
    expect(g.calls).toHaveLength(0);
  });

  it('funcionan en ambos modos, cada uno con su host', async () => {
    const g = await boot();
    const fb = seedIgMedia(seedAccount('facebook_login').id);
    const ig = seedIgMedia(seedAccount('instagram_login').id, 2);
    await api('PATCH', `/api/instagram-media/${fb.id}/comments/c1`, { hidden: true });
    await api('PATCH', `/api/instagram-media/${ig.id}/comments/c1`, { hidden: true });
    expect(g.calls.map((c) => c.url.host)).toEqual(['graph.facebook.com', 'graph.instagram.com']);
  });

  it('el error de permiso 10/200 nombra el permiso según el modo', async () => {
    await boot(() => ({ status: 403, body: { error: { message: '(#10) Application does not have permission', code: 10 } } }));
    const fb = seedIgMedia(seedAccount('facebook_login').id);
    const ig = seedIgMedia(seedAccount('instagram_login').id, 2);
    const a = await api('GET', `/api/instagram-media/${fb.id}/comments`);
    expect(a.statusCode).toBe(403);
    expect(a.json().error.message).toContain('instagram_manage_comments');
    expect(a.json().error.message).toContain('pages_read_engagement');
    const b = await api('GET', `/api/instagram-media/${ig.id}/comments`);
    expect(b.json().error.message).toContain('instagram_business_manage_comments');
  });

  it('un post borrado de Instagram o sin publicar no tiene comentarios', async () => {
    await boot();
    const acc = seedAccount();
    const post = seedPublishedPost(acc.id, 'ig-x');
    t.ctx.posts.markDeletedOnInstagram(acc.id, 'ig-x', t.clock.now.toISOString());
    const res = await api('GET', `/api/posts/${post.id}/comments`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('ALREADY_DELETED_ON_INSTAGRAM');
    const draft = t.ctx.posts.update(seedPublishedPost(acc.id, 'ig-y').id, { status: 'draft' })!;
    expect((await api('GET', `/api/posts/${draft.id}/comments`)).json().error.code).toBe('POST_NOT_PUBLISHED');
  });

  it('un comentario inexistente en Instagram (100/33) → 404 COMMENT_NOT_FOUND', async () => {
    await boot(() => ({ status: 400, body: { error: { message: 'Object does not exist', code: 100, error_subcode: 33 } } }));
    const row = seedIgMedia(seedAccount().id);
    const res = await api('DELETE', `/api/instagram-media/${row.id}/comments/c404`);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('COMMENT_NOT_FOUND');
  });
});
