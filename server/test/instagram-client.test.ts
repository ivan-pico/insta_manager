import { describe, expect, it } from 'vitest';
import { InstagramClient, type PublishRequest } from '../src/instagram/client.js';
import {
  InstagramApiError,
  InstagramContainerError,
  InstagramNetworkError,
  InstagramTimeoutError,
  isTransientError,
} from '../src/instagram/errors.js';
import { fakeGraph, noSleep } from './helpers/fakeGraph.js';

const IG = '17840000000000000';
const TOKEN = 'token-de-prueba';

function makeClient(fetch: ReturnType<typeof fakeGraph>['fetch'], extra: Partial<ConstructorParameters<typeof InstagramClient>[0]> = {}) {
  return new InstagramClient({
    version: 'v27.0',
    fetch,
    sleep: noSleep,
    pollIntervalMs: 10,
    containerTimeoutMs: 1000,
    ...extra,
  });
}

const base: Omit<PublishRequest, 'type' | 'items'> = {
  igUserId: IG,
  accessToken: TOKEN,
  caption: 'Hola #viaje',
  locationId: null,
  shareToFeed: true,
  coverUrl: null,
};

describe('InstagramClient: publicación', () => {
  it('publica una imagen con image_url', async () => {
    const g = fakeGraph();
    const created: string[] = [];
    const res = await makeClient(g.fetch).publish(
      { ...base, type: 'image', items: [{ kind: 'image', url: 'https://insta.ejemplo.com/media/a.jpg' }] },
      { onContainerCreated: (id) => created.push(id) },
    );
    expect(res).toEqual({ containerId: 'container-1', mediaId: 'media-container-1', permalink: 'https://www.instagram.com/p/EJEMPLO/' });
    expect(created).toEqual(['container-1']);
    const create = g.calls[0]!;
    expect(create.method).toBe('POST');
    expect(create.path).toBe(`/v27.0/${IG}/media`);
    expect(create.params).toMatchObject({ image_url: 'https://insta.ejemplo.com/media/a.jpg', caption: 'Hola #viaje', access_token: TOKEN });
    expect(create.params.media_type).toBeUndefined();
    const publish = g.calls.find((c) => c.path.endsWith('/media_publish'))!;
    expect(publish.params.creation_id).toBe('container-1');
  });

  it('publica un carrusel: hijos is_carousel_item y contenedor CAROUSEL', async () => {
    const g = fakeGraph();
    const res = await makeClient(g.fetch).publish({
      ...base,
      type: 'carousel',
      items: [
        { kind: 'image', url: 'https://x/1.jpg' },
        { kind: 'video', url: 'https://x/2.mp4' },
        { kind: 'image', url: 'https://x/3.jpg' },
      ],
    });
    const creates = g.calls.filter((c) => c.method === 'POST' && c.path.endsWith('/media'));
    expect(creates).toHaveLength(4);
    expect(creates[0]!.params).toMatchObject({ is_carousel_item: 'true', image_url: 'https://x/1.jpg' });
    expect(creates[1]!.params).toMatchObject({ is_carousel_item: 'true', media_type: 'VIDEO', video_url: 'https://x/2.mp4' });
    expect(creates[0]!.params.caption).toBeUndefined();
    expect(creates[3]!.params).toMatchObject({ media_type: 'CAROUSEL', children: 'container-1,container-2,container-3', caption: 'Hola #viaje' });
    expect(res.containerId).toBe('container-4');
    // Se sondean los 3 hijos y el contenedor final
    expect(g.calls.filter((c) => c.params.fields === 'status_code,status')).toHaveLength(4);
  });

  it('envía alt_text y collaborators en imágenes', async () => {
    const g = fakeGraph();
    await makeClient(g.fetch).publish({
      ...base,
      type: 'image',
      altText: 'Una playa al atardecer',
      collaborators: ['amigo_uno', 'amigo_dos'],
      items: [{ kind: 'image', url: 'https://x/a.jpg' }],
    });
    expect(g.calls[0]!.params.alt_text).toBe('Una playa al atardecer');
    expect(JSON.parse(g.calls[0]!.params.collaborators!)).toEqual(['amigo_uno', 'amigo_dos']);
  });

  it('rechaza carruseles con menos de 2 elementos', async () => {
    const g = fakeGraph();
    await expect(
      makeClient(g.fetch).publish({ ...base, type: 'carousel', items: [{ kind: 'image', url: 'https://x/1.jpg' }] }),
    ).rejects.toThrow(/entre 2 y 10/);
    expect(g.calls).toHaveLength(0);
  });

  it('publica un reel con REELS, video_url, share_to_feed y cover_url', async () => {
    const g = fakeGraph();
    await makeClient(g.fetch).publish({
      ...base,
      type: 'reel',
      shareToFeed: false,
      coverUrl: 'https://x/portada.jpg',
      locationId: '123456',
      items: [{ kind: 'video', url: 'https://x/v.mp4' }],
    });
    expect(g.calls[0]!.params).toMatchObject({
      media_type: 'REELS',
      video_url: 'https://x/v.mp4',
      share_to_feed: 'false',
      cover_url: 'https://x/portada.jpg',
      location_id: '123456',
    });
  });

  it('publica stories de imagen y de vídeo', async () => {
    const g1 = fakeGraph();
    await makeClient(g1.fetch).publish({ ...base, type: 'story', items: [{ kind: 'image', url: 'https://x/s.jpg' }] });
    expect(g1.calls[0]!.params).toMatchObject({ media_type: 'STORIES', image_url: 'https://x/s.jpg' });
    expect(g1.calls[0]!.params.caption).toBeUndefined();

    const g2 = fakeGraph();
    await makeClient(g2.fetch).publish({ ...base, type: 'story', items: [{ kind: 'video', url: 'https://x/s.mp4' }] });
    expect(g2.calls[0]!.params).toMatchObject({ media_type: 'STORIES', video_url: 'https://x/s.mp4' });
  });

  it('sondea con backoff hasta FINISHED', async () => {
    let polls = 0;
    const sleeps: number[] = [];
    const g = fakeGraph((call) => {
      if (call.params.fields === 'status_code,status') {
        polls += 1;
        return { body: { status_code: polls < 4 ? 'IN_PROGRESS' : 'FINISHED' } };
      }
      return g.defaultHandler(call);
    });
    const client = makeClient(g.fetch, {
      sleep: async (ms) => void sleeps.push(ms),
      pollIntervalMs: 100,
      maxPollIntervalMs: 200,
      containerTimeoutMs: 60_000,
    });
    await client.publish({ ...base, type: 'reel', items: [{ kind: 'video', url: 'https://x/v.mp4' }] });
    expect(polls).toBe(4);
    expect(sleeps).toEqual([100, 150, 200]);
  });

  it('lanza InstagramContainerError (permanente) si el contenedor queda en ERROR', async () => {
    const g = fakeGraph((call) => {
      if (call.params.fields === 'status_code,status') {
        return { body: { status_code: 'ERROR', status: 'Error: formato de vídeo no soportado' } };
      }
      return g.defaultHandler(call);
    });
    const err = await makeClient(g.fetch)
      .publish({ ...base, type: 'reel', items: [{ kind: 'video', url: 'https://x/v.mp4' }] })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstagramContainerError);
    expect((err as InstagramContainerError).message).toContain('formato de vídeo');
    expect(isTransientError(err)).toBe(false);
    expect(g.calls.some((c) => c.path.endsWith('/media_publish'))).toBe(false);
  });

  it('lanza InstagramTimeoutError (transitorio) si no termina a tiempo', async () => {
    let t = 0;
    const g = fakeGraph((call) => {
      if (call.params.fields === 'status_code,status') return { body: { status_code: 'IN_PROGRESS' } };
      return g.defaultHandler(call);
    });
    const client = makeClient(g.fetch, {
      now: () => t,
      sleep: async (ms) => void (t += ms),
      pollIntervalMs: 100,
      containerTimeoutMs: 1000,
    });
    const err = await client
      .publish({ ...base, type: 'image', items: [{ kind: 'image', url: 'https://x/a.jpg' }] })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstagramTimeoutError);
    expect(isTransientError(err)).toBe(true);
    expect(t).toBeLessThanOrEqual(1000);
  });

  it('no falla si no puede obtener el permalink', async () => {
    const g = fakeGraph((call) => {
      if (call.params.fields === 'permalink') return { status: 500, body: { error: { message: 'boom', code: 2 } } };
      return g.defaultHandler(call);
    });
    const res = await makeClient(g.fetch).publish({ ...base, type: 'image', items: [{ kind: 'image', url: 'https://x/a.jpg' }] });
    expect(res.mediaId).toBe('media-container-1');
    expect(res.permalink).toBeNull();
  });
});

describe('InstagramClient: errores de la Graph API', () => {
  const failing = (status: number, error: Record<string, unknown>) =>
    fakeGraph(() => ({ status, body: { error } }));

  it('mapea código, subcódigo, mensaje e is_transient', async () => {
    const g = failing(400, {
      message: 'Media ID is not available',
      type: 'OAuthException',
      code: 9007,
      error_subcode: 2207027,
      is_transient: false,
      fbtrace_id: 'abc',
    });
    const err = (await makeClient(g.fetch).publishContainer(IG, TOKEN, 'c1').catch((e: unknown) => e)) as InstagramApiError;
    expect(err).toBeInstanceOf(InstagramApiError);
    expect(err.code).toBe(9007);
    expect(err.subcode).toBe(2207027);
    expect(err.httpStatus).toBe(400);
    expect(err.fbtraceId).toBe('abc');
    expect(err.transient).toBe(true); // subcódigo de "aún no listo"
    expect(err.describe()).toContain('código 9007');
  });

  it('is_transient=true se considera transitorio', async () => {
    const g = failing(500, { message: 'Unknown error', code: 1, is_transient: true });
    const err = await makeClient(g.fetch).getPublishingLimit(IG, TOKEN).catch((e: unknown) => e);
    expect(isTransientError(err)).toBe(true);
  });

  it('límite de peticiones (código 4) es transitorio', async () => {
    const g = failing(400, { message: 'Application request limit reached', code: 4 });
    expect(isTransientError(await makeClient(g.fetch).getProfile(IG, TOKEN).catch((e: unknown) => e))).toBe(true);
  });

  it('token no válido (190) es permanente y de autenticación', async () => {
    const g = failing(400, { message: 'Error validating access token', type: 'OAuthException', code: 190 });
    const err = (await makeClient(g.fetch).getProfile(IG, TOKEN).catch((e: unknown) => e)) as InstagramApiError;
    expect(err.transient).toBe(false);
    expect(err.isAuthError).toBe(true);
  });

  it('parámetro no válido (100) es permanente', async () => {
    const g = failing(400, { message: 'Invalid parameter', code: 100, error_subcode: 2207052 });
    const err = await makeClient(g.fetch)
      .publish({ ...base, type: 'image', items: [{ kind: 'image', url: 'https://x/a.jpg' }] })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstagramApiError);
    expect(isTransientError(err)).toBe(false);
  });

  it('errores de red son transitorios', async () => {
    const client = makeClient(async () => {
      throw new TypeError('fetch failed');
    });
    const err = await client.getProfile(IG, TOKEN).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstagramNetworkError);
    expect(isTransientError(err)).toBe(true);
  });

  it('HTTP 5xx sin cuerpo JSON es transitorio', async () => {
    const client = makeClient(async () => new Response('<html>Bad gateway</html>', { status: 502 }));
    const err = await client.getProfile(IG, TOKEN).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InstagramApiError);
    expect(isTransientError(err)).toBe(true);
  });
});

describe('InstagramClient: cuenta', () => {
  it('verifica con /me y los campos de Instagram Login', async () => {
    const g = fakeGraph();
    const profile = await makeClient(g.fetch).getProfile(IG, TOKEN);
    expect(profile).toEqual({
      userId: IG,
      username: 'cuenta_demo',
      followersCount: 42,
      profilePictureUrl: 'https://cdn.ejemplo.com/p.jpg',
      accountType: 'BUSINESS',
    });
    expect(g.calls[0]!.url.host).toBe('graph.instagram.com');
    expect(g.calls[0]!.path).toBe('/v27.0/me');
    expect(g.calls[0]!.params.fields).toBe('user_id,username,profile_picture_url,followers_count,account_type');
  });

  it('en modo facebook_login usa graph.facebook.com y /{ig-user-id}', async () => {
    const g = fakeGraph(() => ({ body: { id: IG, username: 'cuenta_demo' } }));
    const client = makeClient(g.fetch, { mode: 'facebook_login' });
    const profile = await client.getProfile(IG, TOKEN);
    expect(g.calls[0]!.url.host).toBe('graph.facebook.com');
    expect(g.calls[0]!.path).toBe(`/v27.0/${IG}`);
    expect(g.calls[0]!.params.fields).toBe('username,profile_picture_url,followers_count');
    expect(profile.userId).toBe(IG);
    expect(client.canRefreshToken).toBe(false);
    await expect(client.refreshToken(TOKEN)).rejects.toBeInstanceOf(InstagramApiError);
  });

  it('en modo facebook_login publica con los mismos endpoints', async () => {
    const g = fakeGraph();
    await makeClient(g.fetch, { mode: 'facebook_login' }).publish({
      ...base,
      type: 'image',
      items: [{ kind: 'image', url: 'https://x/a.jpg' }],
    });
    expect(g.calls[0]!.url.host).toBe('graph.facebook.com');
    expect(g.calls[0]!.path).toBe(`/v27.0/${IG}/media`);
    expect(g.calls.some((c) => c.path === `/v27.0/${IG}/media_publish`)).toBe(true);
  });

  it('renueva el token con ig_refresh_token', async () => {
    const g = fakeGraph();
    const res = await makeClient(g.fetch).refreshToken(TOKEN);
    expect(res).toEqual({ accessToken: 'token-renovado', expiresInSec: 5184000 });
    expect(g.calls[0]!.path).toBe('/refresh_access_token');
    expect(g.calls[0]!.params.grant_type).toBe('ig_refresh_token');
  });

  it('lee el límite de publicación', async () => {
    const g = fakeGraph();
    expect(await makeClient(g.fetch).getPublishingLimit(IG, TOKEN)).toEqual({ quotaUsage: 3, quotaTotal: 50 });
    expect(g.calls[0]!.path).toBe(`/v27.0/${IG}/content_publishing_limit`);
    expect(g.calls[0]!.params.fields).toBe('quota_usage,config');
  });
});
