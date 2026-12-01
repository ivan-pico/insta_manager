import { afterEach, describe, expect, it } from 'vitest';
import type { AccountRow } from '../src/repos/accounts.js';
import type { PostWithMedia } from '../src/repos/posts.js';
import { createTestApp, type TestApp } from './helpers/app.js';
import { fakeGraph, type RecordedCall } from './helpers/fakeGraph.js';

let t: TestApp;
afterEach(async () => {
  await t?.close();
});

const DAY = 86400_000;

let seq = 0;
function seedAccount(extra: Partial<AccountRow> = {}): AccountRow {
  const row = t.ctx.accounts.create({
    label: 'Prueba',
    ig_user_id: `1784${String(++seq).padStart(12, '0')}`,
    api_mode: 'instagram_login',
    app_id: '1',
    app_secret_enc: null,
    access_token_enc: t.ctx.box.encrypt('token-original'),
    timezone: 'Europe/Madrid',
  });
  return Object.keys(extra).length ? t.ctx.accounts.update(row.id, extra)! : row;
}

function seedPost(accountId: string, extra: Partial<PostWithMedia> = {}): PostWithMedia {
  const media = t.ctx.media.create({
    account_id: null,
    kind: 'image',
    mime_type: 'image/jpeg',
    size_bytes: 1000,
    width: 1080,
    height: 1080,
    duration_sec: null,
    filename: `${Math.random().toString(16).slice(2).padEnd(32, '0').slice(0, 32)}.jpg`,
  });
  const post = t.ctx.posts.create({
    account_id: accountId,
    type: 'image',
    caption: 'hola',
    share_to_feed: false,
    cover_url: null,
    location_id: null,
    alt_text: null,
    collaborators: [],
    scheduled_at: new Date(t.clock.now.getTime() - 1000).toISOString(),
    status: 'scheduled',
    media_ids: [media.id],
  });
  return Object.keys(extra).length ? t.ctx.posts.update(post.id, extra)! : post;
}

const publishCalls = (calls: RecordedCall[]) => calls.filter((c) => c.path.endsWith('/media_publish'));

/** Simulador que falla en media_publish con el error indicado las primeras `times` veces. */
function failingPublish(error: Record<string, unknown>, times = Infinity, status = 400) {
  let failures = 0;
  const graph = fakeGraph((call) => {
    if (call.path.endsWith('/media_publish') && failures < times) {
      failures += 1;
      return { status, body: { error } };
    }
    return graph.defaultHandler(call);
  });
  return graph;
}

describe('programador: publicación', () => {
  it('publica las vencidas y no las futuras', async () => {
    t = await createTestApp();
    const acc = seedAccount();
    const due = seedPost(acc.id);
    const future = seedPost(acc.id, { scheduled_at: new Date(t.clock.now.getTime() + 3600_000).toISOString() });
    expect(await t.scheduler.tick()).toBe(1);
    expect(t.ctx.posts.get(due.id)!.status).toBe('published');
    expect(t.ctx.posts.get(future.id)!.status).toBe('scheduled');
  });

  it('nunca publica dos veces la misma publicación', async () => {
    // Respuestas lentas para que se solapen ticks y dispatch
    const graph = fakeGraph(async (call) => {
      await new Promise((r) => setTimeout(r, 5));
      return graph.defaultHandler(call);
    });
    t = await createTestApp({ graph });
    const acc = seedAccount();
    const post = seedPost(acc.id);
    await Promise.all([t.scheduler.tick(), t.scheduler.tick(), t.scheduler.tick()]);
    t.scheduler.dispatch(t.ctx.posts.get(post.id)!); // ya publicada: no debe reintentar
    await t.scheduler.idle();
    expect(publishCalls(t.graph.calls)).toHaveLength(1);
    expect(t.ctx.posts.get(post.id)!.status).toBe('published');
  });

  it('el bloqueo atómico solo entrega cada fila una vez', async () => {
    t = await createTestApp();
    const acc = seedAccount();
    seedPost(acc.id);
    const now = t.clock.now.toISOString();
    const first = t.ctx.posts.claimNextDue(now);
    const second = t.ctx.posts.claimNextDue(now);
    expect(first?.status).toBe('publishing');
    expect(second).toBeUndefined();
  });

  it('reintenta errores transitorios con backoff exponencial (máx. 3 reintentos)', async () => {
    const graph = failingPublish({ message: 'An unexpected error has occurred', code: 2, is_transient: true }, Infinity, 500);
    t = await createTestApp({ graph, scheduler: { retryBaseMs: 1000, maxRetries: 3 } });
    const acc = seedAccount();
    const post = seedPost(acc.id);

    const expectedDelays = [1000, 2000, 4000];
    for (const [i, delay] of expectedDelays.entries()) {
      expect(await t.scheduler.tick()).toBe(1);
      const p = t.ctx.posts.get(post.id)!;
      expect(p.status).toBe('scheduled');
      expect(p.attempts).toBe(i + 1);
      expect(Date.parse(p.next_attempt_at!) - t.clock.now.getTime()).toBe(delay);
      expect(p.last_error).toContain(`reintento ${i + 1} de 3`);
      // Antes de tiempo no se reintenta
      t.clock.advance(delay - 1);
      expect(await t.scheduler.tick()).toBe(0);
      t.clock.advance(1);
    }
    expect(await t.scheduler.tick()).toBe(1);
    const final = t.ctx.posts.get(post.id)!;
    expect(final.status).toBe('failed');
    expect(final.attempts).toBe(4);
    expect(publishCalls(t.graph.calls)).toHaveLength(4);
  });

  it('se recupera si el error transitorio desaparece', async () => {
    t = await createTestApp({ graph: failingPublish({ message: 'Rate limit', code: 4 }, 1) });
    const acc = seedAccount();
    const post = seedPost(acc.id);
    await t.scheduler.tick();
    expect(t.ctx.posts.get(post.id)!.status).toBe('scheduled');
    // Rate limit: se pausa la cuenta y la publicación no cuenta el intento.
    expect(t.ctx.posts.get(post.id)!.attempts).toBe(0);
    t.clock.advance(1000);
    expect(await t.scheduler.tick()).toBe(0);
    t.clock.advance(15 * 60_000);
    await t.scheduler.tick();
    const p = t.ctx.posts.get(post.id)!;
    expect(p.status).toBe('published');
    expect(p.attempts).toBe(1);
    expect(p.last_error).toBeNull();
  });

  it('los errores permanentes no se reintentan', async () => {
    t = await createTestApp({ graph: failingPublish({ message: 'Invalid parameter', code: 100 }) });
    const acc = seedAccount();
    const post = seedPost(acc.id);
    await t.scheduler.tick();
    const p = t.ctx.posts.get(post.id)!;
    expect(p.status).toBe('failed');
    expect(p.attempts).toBe(1);
    expect(p.last_error).toContain('Invalid parameter');
    t.clock.advance(DAY);
    expect(await t.scheduler.tick()).toBe(0);
  });

  it('token no válido (190): falla y marca la cuenta en error', async () => {
    t = await createTestApp({ graph: failingPublish({ message: 'Error validating access token', code: 190 }) });
    const acc = seedAccount({ status: 'ok' });
    const post = seedPost(acc.id);
    await t.scheduler.tick();
    expect(t.ctx.posts.get(post.id)!.status).toBe('failed');
    expect(t.ctx.accounts.get(acc.id)!.status).toBe('error');
  });

  it('contenedor en ERROR → failed sin media_publish', async () => {
    const graph = fakeGraph((call) =>
      call.params.fields === 'status_code,status'
        ? { body: { status_code: 'ERROR', status: 'Error: no se pudo descargar el medio' } }
        : graph.defaultHandler(call),
    );
    t = await createTestApp({ graph });
    const post = seedPost(seedAccount().id);
    await t.scheduler.tick();
    const p = t.ctx.posts.get(post.id)!;
    expect(p.status).toBe('failed');
    expect(p.last_error).toContain('no se pudo descargar');
    expect(publishCalls(t.graph.calls)).toHaveLength(0);
  });

  it('cuenta sin token → failed', async () => {
    t = await createTestApp();
    const acc = seedAccount();
    t.ctx.db.prepare('UPDATE accounts SET access_token_enc = NULL WHERE id = ?').run(acc.id);
    const post = seedPost(acc.id);
    await t.scheduler.tick();
    expect(t.ctx.posts.get(post.id)!.status).toBe('failed');
    expect(t.graph.calls).toHaveLength(0);
  });
});

describe('programador: recuperación al arrancar', () => {
  it('reprograma las atascadas sin contenedor y marca como fallidas las que ya tenían contenedor', async () => {
    t = await createTestApp();
    const acc = seedAccount();
    const noContainer = seedPost(acc.id, { status: 'publishing' });
    const withContainer = seedPost(acc.id, { status: 'publishing', ig_container_id: 'container-x' });
    expect(t.scheduler.recoverStuck()).toBe(2);
    expect(t.ctx.posts.get(noContainer.id)!.status).toBe('scheduled');
    const failed = t.ctx.posts.get(withContainer.id)!;
    expect(failed.status).toBe('failed');
    expect(failed.last_error).toContain('Comprueba en Instagram');

    // La reprogramada se publica en el siguiente tick; la otra no.
    expect(await t.scheduler.tick()).toBe(1);
    expect(t.ctx.posts.get(noContainer.id)!.status).toBe('published');
    expect(publishCalls(t.graph.calls)).toHaveLength(1);
  });

  it('start() recupera y publica; stop() espera a terminar', async () => {
    t = await createTestApp();
    const post = seedPost(seedAccount().id, { status: 'publishing' });
    t.scheduler.start();
    await t.scheduler.stop();
    expect(t.ctx.posts.get(post.id)!.status).toBe('published');
  });
});

describe('programador: renovación diaria de tokens', () => {
  it('renueva tokens de Instagram Login que caducan en < 10 días', async () => {
    t = await createTestApp();
    const soon = seedAccount({ status: 'token_expiring', token_expires_at: new Date(t.clock.now.getTime() + 5 * DAY).toISOString() });
    const later = seedAccount({ status: 'ok', token_expires_at: new Date(t.clock.now.getTime() + 40 * DAY).toISOString() });
    await t.scheduler.refreshTokens();
    const r = t.ctx.accounts.get(soon.id)!;
    expect(r.status).toBe('ok');
    expect(t.ctx.box.decrypt(r.access_token_enc!)).toBe('token-renovado');
    expect(Date.parse(r.token_expires_at!)).toBe(t.clock.now.getTime() + 5184000 * 1000);
    expect(t.ctx.box.decrypt(t.ctx.accounts.get(later.id)!.access_token_enc!)).toBe('token-original');
    expect(t.graph.calls.filter((c) => c.path.endsWith('/refresh_access_token'))).toHaveLength(1);
  });

  it('renueva tokens sin caducidad conocida con más de 24 h, no los recientes', async () => {
    t = await createTestApp();
    const fresh = seedAccount({ status: 'ok' });
    const old = seedAccount({ status: 'ok', token_updated_at: new Date(t.clock.now.getTime() - 2 * DAY).toISOString() });
    await t.scheduler.refreshTokens();
    expect(t.ctx.accounts.get(fresh.id)!.token_expires_at).toBeNull();
    expect(t.ctx.accounts.get(old.id)!.token_expires_at).not.toBeNull();
  });

  it('si la renovación falla, marca token_expiring (aún válido) o error (caducado)', async () => {
    const graph = fakeGraph((call) =>
      call.path.endsWith('/refresh_access_token')
        ? { status: 400, body: { error: { message: 'Session has expired', code: 190 } } }
        : graph.defaultHandler(call),
    );
    t = await createTestApp({ graph });
    const soon = seedAccount({ status: 'ok', token_expires_at: new Date(t.clock.now.getTime() + 3 * DAY).toISOString() });
    const expired = seedAccount({ status: 'ok', token_expires_at: new Date(t.clock.now.getTime() - DAY).toISOString() });
    await t.scheduler.refreshTokens();
    expect(t.ctx.accounts.get(soon.id)!.status).toBe('token_expiring');
    expect(t.ctx.accounts.get(soon.id)!.last_error).toContain('No se pudo renovar');
    expect(t.ctx.accounts.get(expired.id)!.status).toBe('error');
    // El caducado no se intenta renovar
    expect(t.graph.calls.filter((c) => c.path.endsWith('/refresh_access_token'))).toHaveLength(1);
  });

  it('Facebook Login: sin caducidad no se toca; si caduca pronto, token_expiring sin renovar', async () => {
    t = await createTestApp();
    const forever = seedAccount({ api_mode: 'facebook_login', status: 'ok', token_updated_at: new Date(0).toISOString() });
    const soon = seedAccount({
      api_mode: 'facebook_login',
      status: 'ok',
      token_expires_at: new Date(t.clock.now.getTime() + 2 * DAY).toISOString(),
    });
    await t.scheduler.refreshTokens();
    expect(t.ctx.accounts.get(forever.id)!.status).toBe('ok');
    expect(t.ctx.accounts.get(soon.id)!.status).toBe('token_expiring');
    expect(t.graph.calls).toHaveLength(0);
  });
});

describe('programador: paralelismo, pausas y cuota por cuenta', () => {
  const token = (c: RecordedCall) => c.params.access_token;

  it('publica en paralelo entre cuentas (tope configurable) y en serie dentro de cada cuenta', async () => {
    let running = 0;
    let peak = 0;
    const perAccount = new Map<string, number>();
    let peakInAccount = 0;
    const graph = fakeGraph(async (call) => {
      if (call.path.endsWith('/media_publish')) {
        running += 1;
        peak = Math.max(peak, running);
        const n = (perAccount.get(token(call)!) ?? 0) + 1;
        perAccount.set(token(call)!, n);
        peakInAccount = Math.max(peakInAccount, n);
        await new Promise((r) => setTimeout(r, 15));
        running -= 1;
        perAccount.set(token(call)!, n - 1);
      }
      return graph.defaultHandler(call);
    });
    t = await createTestApp({ graph, scheduler: { maxParallelAccounts: 2 } });
    const accounts = [1, 2, 3].map((n) => {
      const a = seedAccount();
      t.ctx.accounts.update(a.id, { access_token_enc: t.ctx.box.encrypt(`tok-${n}`) });
      return a;
    });
    const posts = accounts.flatMap((a) => [seedPost(a.id), seedPost(a.id)]);
    expect(await t.scheduler.tick()).toBe(6);
    expect(posts.every((p) => t.ctx.posts.get(p.id)!.status === 'published')).toBe(true);
    expect(peak).toBe(2); // nunca más de 2 cuentas a la vez
    expect(peakInAccount).toBe(1); // nunca dos publicaciones simultáneas de una misma cuenta
  });

  it('con maxParallelAccounts=1 todo va en serie', async () => {
    let running = 0;
    let peak = 0;
    const graph = fakeGraph(async (call) => {
      if (call.path.endsWith('/media_publish')) {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 10));
        running -= 1;
      }
      return graph.defaultHandler(call);
    });
    t = await createTestApp({ graph, scheduler: { maxParallelAccounts: 1 } });
    const a = seedAccount();
    const b = seedAccount();
    seedPost(a.id);
    seedPost(b.id);
    expect(await t.scheduler.tick()).toBe(2);
    expect(peak).toBe(1);
  });

  it('el máximo por defecto sale de SCHEDULER_MAX_PARALLEL_ACCOUNTS (2)', async () => {
    t = await createTestApp();
    expect(t.ctx.config.SCHEDULER_MAX_PARALLEL_ACCOUNTS).toBe(2);
  });

  it.each([
    ['rate limit 613', { message: 'Calls to this api have exceeded the rate limit', code: 613 }],
    ['rate limit 17', { message: 'User request limit reached', code: 17 }],
    ['rate limit 32', { message: 'Page request limit reached', code: 32 }],
    ['límite diario 9/2207042', { message: 'Application request limit reached', code: 9, error_subcode: 2207042 }],
  ])('%s: pausa solo esa cuenta y reprograma sus publicaciones sin fallar', async (_n, error) => {
    const graph = fakeGraph((call) => {
      if (call.path.endsWith('/media_publish') && token(call) === 'limitada') return { status: 400, body: { error } };
      return graph.defaultHandler(call);
    });
    t = await createTestApp({ graph });
    const limited = seedAccount();
    t.ctx.accounts.update(limited.id, { access_token_enc: t.ctx.box.encrypt('limitada') });
    const other = seedAccount();
    const p1 = seedPost(limited.id);
    const p2 = seedPost(limited.id, { scheduled_at: new Date(t.clock.now.getTime() - 500).toISOString() });
    const po = seedPost(other.id);
    await t.scheduler.tick();
    const acc = t.ctx.accounts.get(limited.id)!;
    expect(acc.paused_until).not.toBeNull();
    expect(acc.pause_reason).toContain(String((error as { code: number }).code));
    expect(t.ctx.accounts.get(other.id)!.paused_until).toBeNull();
    expect(t.ctx.posts.get(po.id)!.status).toBe('published');
    const first = t.ctx.posts.get(p1.id)!;
    expect(first.status).toBe('scheduled');
    expect(first.attempts).toBe(0);
    expect(first.next_attempt_at).toBe(acc.paused_until);
    // La otra sigue programada, intacta: no se reclama mientras la cuenta esté en pausa.
    const second = t.ctx.posts.get(p2.id)!;
    expect(second.status).toBe('scheduled');
    expect(second.attempts).toBe(0);
    expect(second.last_error).toBeNull();
    // Solo se intentó una publicación de la cuenta pausada (la segunda ni se reclamó).
    expect(publishCalls(t.graph.calls).filter((c) => token(c) === 'limitada')).toHaveLength(1);
    t.clock.advance(61 * 60_000);
    expect(await t.scheduler.tick()).toBeGreaterThan(0); // acabada la pausa vuelve a intentarlo
  });

  it('cuota agotada en content_publishing_limit: no se publica, la cuenta se pausa y se reintenta después', async () => {
    let used = 50;
    const graph = fakeGraph((call) => {
      if (call.path.endsWith('/content_publishing_limit')) {
        return { body: { data: [{ quota_usage: used, config: { quota_total: 50, quota_duration: 86400 } }] } };
      }
      return graph.defaultHandler(call);
    });
    t = await createTestApp({ graph });
    const acc = seedAccount();
    const post = seedPost(acc.id);
    await t.scheduler.tick();
    expect(publishCalls(t.graph.calls)).toHaveLength(0);
    expect(t.graph.calls.some((c) => c.path.endsWith('/media') && c.method === 'POST')).toBe(false);
    const row = t.ctx.posts.get(post.id)!;
    expect(row.status).toBe('scheduled');
    expect(row.attempts).toBe(0);
    expect(row.last_error).toContain('Cuota diaria');
    expect(Date.parse(t.ctx.accounts.get(acc.id)!.paused_until!) - t.clock.now.getTime()).toBe(60 * 60_000);
    // Pasada la pausa y con cuota libre, publica.
    used = 3;
    t.clock.advance(61 * 60_000);
    expect(await t.scheduler.tick()).toBe(1);
    expect(t.ctx.posts.get(post.id)!.status).toBe('published');
    expect(t.ctx.accounts.get(acc.id)!.paused_until).toBeNull();
  });

  it('un fallo al consultar la cuota no impide publicar', async () => {
    const graph = fakeGraph((call) => {
      if (call.path.endsWith('/content_publishing_limit')) return { status: 400, body: { error: { message: 'x', code: 100 } } };
      return graph.defaultHandler(call);
    });
    t = await createTestApp({ graph });
    const post = seedPost(seedAccount().id);
    await t.scheduler.tick();
    expect(t.ctx.posts.get(post.id)!.status).toBe('published');
  });

  it('publicar ya en una cuenta en pausa aplaza la publicación hasta el fin de la pausa', async () => {
    t = await createTestApp();
    const until = new Date(t.clock.now.getTime() + 600_000).toISOString();
    const acc = seedAccount({ paused_until: until, pause_reason: 'Rate limit' });
    const post = seedPost(acc.id, { status: 'publishing' });
    t.scheduler.dispatch(t.ctx.posts.get(post.id)!);
    await t.scheduler.idle();
    const row = t.ctx.posts.get(post.id)!;
    expect(row.status).toBe('scheduled');
    expect(row.next_attempt_at).toBe(until);
    expect(publishCalls(t.graph.calls)).toHaveLength(0);
  });
});
