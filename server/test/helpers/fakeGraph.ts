import type { FetchLike } from '../../src/instagram/client.js';

export type RecordedCall = {
  method: string;
  url: URL;
  path: string;
  params: Record<string, string>;
};

type Handler = (call: RecordedCall) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;

/**
 * Simulador de la Graph API: registra las llamadas y responde según el handler.
 * Por defecto simula el flujo feliz completo.
 */
export function fakeGraph(handler?: Handler) {
  const calls: RecordedCall[] = [];
  let counter = 0;

  const defaultHandler: Handler = (call) => {
    if (call.method === 'POST' && call.path.endsWith('/media')) {
      counter += 1;
      return { body: { id: `container-${counter}` } };
    }
    if (call.method === 'POST' && call.path.endsWith('/media_publish')) {
      return { body: { id: `media-${call.params.creation_id}` } };
    }
    if (call.method === 'GET' && call.params.fields === 'status_code,status') {
      return { body: { status_code: 'FINISHED', status: 'Finished: Media has been uploaded' } };
    }
    if (call.method === 'GET' && call.params.fields === 'permalink') {
      return { body: { permalink: 'https://www.instagram.com/p/EJEMPLO/' } };
    }
    if (call.path.endsWith('/me')) {
      return {
        body: {
          id: 'app-scoped-id',
          user_id: '17840000000000000',
          username: 'cuenta_demo',
          account_type: 'BUSINESS',
          followers_count: 42,
          profile_picture_url: 'https://cdn.ejemplo.com/p.jpg',
        },
      };
    }
    if (call.method === 'GET' && call.params.fields === 'username,profile_picture_url,followers_count') {
      // Facebook Login: GET /{ig-user-id}
      return { body: { id: call.path.split('/').pop(), username: 'cuenta_demo', followers_count: 42 } };
    }
    if (call.path.endsWith('/refresh_access_token')) {
      return { body: { access_token: 'token-renovado', token_type: 'bearer', expires_in: 5184000 } };
    }
    if (call.path.endsWith('/content_publishing_limit')) {
      return { body: { data: [{ quota_usage: 3, config: { quota_total: 50, quota_duration: 86400 } }] } };
    }
    return { status: 404, body: { error: { message: 'Ruta no simulada', code: 803 } } };
  };

  const fetch: FetchLike = async (input, init) => {
    const url = new URL(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const params: Record<string, string> = {};
    url.searchParams.forEach((v, k) => (params[k] = v));
    if (typeof init?.body === 'string') {
      new URLSearchParams(init.body).forEach((v, k) => (params[k] = v));
    }
    const call: RecordedCall = { method, url, path: url.pathname, params };
    calls.push(call);
    const res = await (handler ?? defaultHandler)(call);
    return new Response(JSON.stringify(res.body), {
      status: res.status ?? 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  return { fetch, calls, defaultHandler };
}

export const noSleep = async () => {};
