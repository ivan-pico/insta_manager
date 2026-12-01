import { describe, expect, it } from 'vitest';
import { COMMENT_FIELDS, COMMENT_FIELDS_BASIC, InstagramClient, type ApiMode } from '../src/instagram/client.js';
import { InstagramApiError, InstagramUnsupportedError } from '../src/instagram/errors.js';
import { fakeGraph, noSleep, type RecordedCall } from './helpers/fakeGraph.js';

const TOKEN = 'token-de-prueba';

function makeClient(graph: ReturnType<typeof fakeGraph>, mode: ApiMode = 'facebook_login') {
  return new InstagramClient({ version: 'v27.0', fetch: graph.fetch, sleep: noSleep, mode });
}

const ok = { body: { success: true } };

describe('InstagramClient.deleteMedia', () => {
  it('usa DELETE en graph.facebook.com con el token en la URL y sin cuerpo', async () => {
    const g = fakeGraph(() => ({ body: { success: true, deleted_id: '1789' } }));
    const res = await makeClient(g).deleteMedia('1789', TOKEN);
    expect(res).toEqual({ method: 'DELETE' });
    const call = g.calls[0]!;
    expect(call.method).toBe('DELETE');
    expect(call.url.host).toBe('graph.facebook.com');
    expect(call.path).toBe('/v27.0/1789');
    expect(call.params).toEqual({ access_token: TOKEN });
  });

  it('con Instagram Login no existe: error tipado y no se llama a la API', async () => {
    const g = fakeGraph();
    const client = makeClient(g, 'instagram_login');
    expect(client.canDeleteMedia).toBe(false);
    const err = await client.deleteMedia('1789', TOKEN).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstagramUnsupportedError);
    expect(g.calls).toHaveLength(0);
  });

  it('si DELETE no se admite (HTTP 405) reintenta con POST y method=delete', async () => {
    const g = fakeGraph((call: RecordedCall) =>
      call.method === 'DELETE'
        ? { status: 405, body: { error: { message: 'Method not allowed', code: 100 } } }
        : { body: { success: true } },
    );
    const res = await makeClient(g).deleteMedia('1789', TOKEN);
    expect(res).toEqual({ method: 'POST' });
    expect(g.calls.map((c) => c.method)).toEqual(['DELETE', 'POST']);
    expect(g.calls[1]!.params).toMatchObject({ method: 'delete', access_token: TOKEN });
  });

  it('si DELETE responde «Unsupported delete request» (código 100) también reintenta con POST', async () => {
    const g = fakeGraph((call: RecordedCall) =>
      call.method === 'DELETE'
        ? { status: 400, body: { error: { message: 'Unsupported delete request.', code: 100 } } }
        : { body: { success: true } },
    );
    expect(await makeClient(g).deleteMedia('1789', TOKEN)).toEqual({ method: 'POST' });
  });

  it('no reintenta por POST ante otros errores (permiso, tipo no admitido...)', async () => {
    const g = fakeGraph(() => ({ status: 400, body: { error: { message: 'Permissions error', code: 10 } } }));
    const err = (await makeClient(g).deleteMedia('1', TOKEN).catch((e: unknown) => e)) as InstagramApiError;
    expect(err).toBeInstanceOf(InstagramApiError);
    expect(err.isPermissionError).toBe(true);
    expect(g.calls).toHaveLength(1);
  });

  it.each([
    [10, true],
    [200, true],
    [190, false],
  ])('código %i → isPermissionError=%s', (code, expected) => {
    expect(new InstagramApiError(400, { message: 'x', code }).isPermissionError).toBe(expected);
  });

  it('el error -1 / 2207073 se identifica como tipo de medio no admitido (hijo de carrusel o anuncio)', async () => {
    const g = fakeGraph(() => ({
      status: 400,
      body: { error: { message: 'Media type not supported', code: -1, error_subcode: 2207073 } },
    }));
    const err = (await makeClient(g).deleteMedia('child', TOKEN).catch((e: unknown) => e)) as InstagramApiError;
    expect(err.isMediaTypeNotSupported).toBe(true);
    expect(err.transient).toBe(false);
    expect(g.calls).toHaveLength(1);
  });

  it('una respuesta sin success:true es un error', async () => {
    const g = fakeGraph(() => ({ body: { success: false } }));
    await expect(makeClient(g).deleteMedia('1', TOKEN)).rejects.toBeInstanceOf(InstagramApiError);
  });
});

describe('InstagramClient: comentarios', () => {
  const raw = {
    data: [
      {
        id: 'c1',
        text: 'Qué bonito',
        username: 'ana',
        timestamp: '2026-11-30T10:00:00+0000',
        like_count: 3,
        hidden: false,
        replies: { data: [{ id: 'r1', text: 'Gracias', username: 'mi_cuenta', timestamp: '2026-11-30T11:00:00+0000' }] },
      },
      { id: 'c2', text: 'Spam', username: 'bot', hidden: true },
    ],
    paging: { cursors: { after: 'AFTER1' }, next: 'https://graph.facebook.com/next' },
  };

  it('listComments pide los campos, pagina y normaliza respuestas y ocultos', async () => {
    const g = fakeGraph(() => ({ body: raw }));
    const res = await makeClient(g).listComments('m1', TOKEN, { after: 'X', limit: 10 });
    const call = g.calls[0]!;
    expect(call.method).toBe('GET');
    expect(call.path).toBe('/v27.0/m1/comments');
    expect(call.params).toMatchObject({ fields: COMMENT_FIELDS, limit: '10', after: 'X' });
    expect(res.nextAfter).toBe('AFTER1');
    expect(res.comments[0]).toMatchObject({ id: 'c1', text: 'Qué bonito', username: 'ana', likeCount: 3, hidden: false });
    expect(res.comments[0]!.replies).toEqual([
      { id: 'r1', text: 'Gracias', username: 'mi_cuenta', timestamp: '2026-11-30T11:00:00+0000', likeCount: null, hidden: false, replies: [] },
    ]);
    expect(res.comments[1]).toMatchObject({ id: 'c2', hidden: true, replies: [] });
  });

  it('listComments sin más páginas devuelve nextAfter null y usa graph.instagram.com con Instagram Login', async () => {
    const g = fakeGraph(() => ({ body: { data: [] } }));
    const res = await makeClient(g, 'instagram_login').listComments('m1', TOKEN);
    expect(res).toEqual({ comments: [], nextAfter: null });
    expect(g.calls[0]!.url.host).toBe('graph.instagram.com');
  });

  it('listComments reintenta con los campos básicos si la API rechaza alguno (código 100)', async () => {
    let n = 0;
    const g = fakeGraph(() => {
      n += 1;
      return n === 1
        ? { status: 400, body: { error: { message: 'Invalid field hidden', code: 100 } } }
        : { body: { data: [{ id: 'c1', text: 'ok' }] } };
    });
    const res = await makeClient(g).listComments('m1', TOKEN);
    expect(g.calls[1]!.params.fields).toBe(COMMENT_FIELDS_BASIC);
    expect(res.comments).toHaveLength(1);
  });

  it('replyToComment hace POST /{comment}/replies?message= y devuelve el id', async () => {
    const g = fakeGraph(() => ({ body: { id: 'r9' } }));
    expect(await makeClient(g).replyToComment('c1', '¡Gracias!', TOKEN)).toBe('r9');
    const call = g.calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.path).toBe('/v27.0/c1/replies');
    expect(call.params).toMatchObject({ message: '¡Gracias!', access_token: TOKEN });
  });

  it.each([true, false])('hideComment(hidden=%s) hace POST /{comment}?hide=', async (hidden) => {
    const g = fakeGraph(() => ok);
    await makeClient(g).hideComment('c1', hidden, TOKEN);
    const call = g.calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.path).toBe('/v27.0/c1');
    expect(call.params.hide).toBe(String(hidden));
  });

  it('deleteComment usa DELETE /{comment} y, si no se admite, POST con method=delete', async () => {
    const g = fakeGraph(() => ok);
    expect(await makeClient(g).deleteComment('c1', TOKEN)).toEqual({ method: 'DELETE' });
    expect(g.calls[0]!.method).toBe('DELETE');

    const g2 = fakeGraph((call: RecordedCall) =>
      call.method === 'DELETE' ? { status: 405, body: { error: { message: 'nope', code: 100 } } } : ok,
    );
    expect(await makeClient(g2).deleteComment('c1', TOKEN)).toEqual({ method: 'POST' });
  });

  it('los comentarios funcionan en ambos modos (no hay restricción de modo)', async () => {
    for (const mode of ['instagram_login', 'facebook_login'] as const) {
      const g = fakeGraph(() => ok);
      await makeClient(g, mode).hideComment('c1', true, TOKEN);
      await makeClient(g, mode).deleteComment('c1', TOKEN);
      expect(g.calls).toHaveLength(2);
    }
  });

  it('propaga los errores tipados de la API (permiso 200)', async () => {
    const g = fakeGraph(() => ({ status: 403, body: { error: { message: '(#200) Requires permission', code: 200 } } }));
    const err = (await makeClient(g).replyToComment('c1', 'hola', TOKEN).catch((e: unknown) => e)) as InstagramApiError;
    expect(err.isPermissionError).toBe(true);
    expect(err.httpStatus).toBe(403);
  });
});
