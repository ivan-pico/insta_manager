import type { AppContext } from '../context.js';
import { describeError, isTransientError, pauseKindFor } from '../instagram/errors.js';
import { mediaPublicUrl } from '../repos/media.js';
import { parseCollaborators, type PostWithMedia } from '../repos/posts.js';
import { AccountsService } from '../services/accounts.js';
import { SyncService } from '../services/sync.js';

export type SchedulerOptions = {
  /** Intervalo del bucle principal (30 s por defecto). */
  intervalMs?: number;
  /** Reintentos automáticos máximos ante errores transitorios. */
  maxRetries?: number;
  /** Base del backoff exponencial: base, 2·base, 4·base... */
  retryBaseMs?: number;
  /** Intervalo de la tarea de renovación de tokens (24 h por defecto). */
  tokenRefreshIntervalMs?: number;
  /** Cuentas que pueden publicar a la vez (dentro de cada cuenta, siempre en serie). */
  maxParallelAccounts?: number;
  /** Pausa de una cuenta tras un rate limit. */
  rateLimitPauseMs?: number;
  /** Pausa de una cuenta con la cuota diaria agotada. */
  dailyLimitPauseMs?: number;
};

const DEFAULTS: Required<SchedulerOptions> = {
  intervalMs: 30_000,
  maxRetries: 3,
  retryBaseMs: 60_000,
  tokenRefreshIntervalMs: 24 * 60 * 60 * 1000,
  maxParallelAccounts: 2,
  rateLimitPauseMs: 15 * 60_000,
  dailyLimitPauseMs: 60 * 60_000,
};

/** Error permanente propio (datos que faltan, etc.): no se reintenta. */
class PublishPreconditionError extends Error {}

/** La cuota diaria de publicación de la cuenta está agotada (se comprueba antes de publicar). */
class QuotaExhaustedError extends Error {}

/**
 * Programador de publicaciones.
 * - Cada `intervalMs` toma de forma atómica las publicaciones `scheduled` vencidas,
 *   las pasa a `publishing`, publica y las marca `published` o `failed`.
 * - Publica en paralelo ENTRE cuentas (máx. `maxParallelAccounts`) y en serie DENTRO de cada cuenta.
 * - Rate limit (4, 17, 32, 613) o cuota diaria agotada (9/2207042, o `content_publishing_limit`):
 *   pausa solo esa cuenta (`paused_until`) y devuelve sus publicaciones a `scheduled` sin contar intento.
 * - Errores transitorios: vuelve a `scheduled` con `next_attempt_at` (backoff exponencial).
 * - Al arrancar recupera las publicaciones atascadas en `publishing`.
 * - Una vez al día renueva tokens próximos a caducar.
 */
export class Scheduler {
  private readonly opts: Required<SchedulerOptions>;
  private readonly accountsService: AccountsService;
  private readonly syncService: SyncService;
  private syncTimer: NodeJS.Timeout | null = null;
  private readonly syncs = new Set<Promise<unknown>>();
  private timer: NodeJS.Timeout | null = null;
  private tokenTimer: NodeJS.Timeout | null = null;
  private ticking: Promise<number> | null = null;
  private readonly inFlight = new Map<string, Promise<void>>();
  /** Carril de cada cuenta: cadena de promesas que serializa sus publicaciones. */
  private readonly lanes = new Map<string, Promise<void>>();
  private permits = 0;
  private readonly waiters: (() => void)[] = [];

  constructor(
    private readonly ctx: AppContext,
    opts: SchedulerOptions = {},
  ) {
    this.opts = {
      ...DEFAULTS,
      maxParallelAccounts: ctx.config.SCHEDULER_MAX_PARALLEL_ACCOUNTS,
      rateLimitPauseMs: ctx.config.SCHEDULER_RATE_LIMIT_PAUSE_MIN * 60_000,
      dailyLimitPauseMs: ctx.config.SCHEDULER_DAILY_LIMIT_PAUSE_MIN * 60_000,
      ...opts,
    };
    this.accountsService = new AccountsService(ctx);
    this.syncService = new SyncService(ctx);
  }

  start(): void {
    if (this.timer) return;
    this.recoverStuck();
    this.timer = setInterval(() => void this.tick(), this.opts.intervalMs);
    this.timer.unref();
    this.tokenTimer = setInterval(() => void this.refreshTokens(), this.opts.tokenRefreshIntervalMs);
    this.tokenTimer.unref();
    const syncMs = this.ctx.config.IG_SYNC_INTERVAL_MIN * 60_000;
    if (syncMs > 0) {
      this.syncTimer = setInterval(() => void this.syncAllAccounts(), syncMs);
      this.syncTimer.unref();
      void this.syncAllAccounts();
    }
    void this.tick();
    void this.refreshTokens();
    this.ctx.logger.info({ intervalMs: this.opts.intervalMs }, 'Programador iniciado');
  }

  /** Detiene los temporizadores y espera a que terminen las publicaciones en curso. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (this.tokenTimer) clearInterval(this.tokenTimer);
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = null;
    this.timer = null;
    this.tokenTimer = null;
    await this.idle();
  }

  /** Espera a que terminen el tick y las publicaciones en curso (útil en tests). */
  async idle(): Promise<void> {
    while (this.ticking || this.inFlight.size > 0 || this.syncs.size > 0) {
      await Promise.allSettled([this.ticking, ...this.inFlight.values(), ...this.syncs]);
    }
  }

  /** Una pasada: publica todas las publicaciones vencidas. Devuelve cuántas procesó. */
  tick(): Promise<number> {
    if (this.ticking) return this.ticking;
    this.ticking = (async () => {
      let processed = 0;
      // Cada trabajador toma la siguiente publicación vencida de una cuenta que no esté ocupada ni en pausa.
      const worker = async () => {
        for (;;) {
          const post = this.ctx.posts.claimNextDue(this.ctx.now().toISOString(), [...this.lanes.keys()]);
          if (!post) return;
          processed += 1;
          await this.run(post);
        }
      };
      try {
        this.ctx.accounts.clearExpiredPauses(this.ctx.now().toISOString());
        await Promise.all(Array.from({ length: Math.max(1, this.opts.maxParallelAccounts) }, worker));
      } catch (err) {
        this.ctx.logger.error({ err }, 'Error en el bucle del programador');
      }
      return processed;
    })().finally(() => {
      this.ticking = null;
    });
    return this.ticking;
  }

  /**
   * Publica en segundo plano una publicación que ya está en `publishing`
   * (la ha reclamado una ruta de "publicar ahora" / "reintentar").
   */
  dispatch(post: PostWithMedia): void {
    void this.run(post);
  }

  private run(post: PostWithMedia): Promise<void> {
    const existing = this.inFlight.get(post.id);
    if (existing) return existing;
    // Solo se publica lo que está realmente reclamado (`publishing`) en la BD.
    const fresh = this.ctx.posts.get(post.id);
    if (!fresh || fresh.status !== 'publishing') return Promise.resolve();
    const accountId = fresh.account_id;
    // En serie dentro de la cuenta (carril) y con tope global de publicaciones simultáneas.
    const previous = this.lanes.get(accountId) ?? Promise.resolve();
    const p = previous
      .then(async () => {
        await this.acquire();
        try {
          await this.publishClaimed(fresh);
        } finally {
          this.release();
        }
      })
      .finally(() => this.inFlight.delete(post.id));
    this.inFlight.set(post.id, p);
    const tail = p.then(
      () => undefined,
      () => undefined,
    );
    this.lanes.set(accountId, tail);
    void tail.then(() => {
      if (this.lanes.get(accountId) === tail) this.lanes.delete(accountId);
    });
    return p;
  }

  private async acquire(): Promise<void> {
    if (this.permits < Math.max(1, this.opts.maxParallelAccounts)) {
      this.permits += 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.permits -= 1;
  }

  /** Publica una publicación ya reclamada (estado `publishing`). Nunca lanza. */
  async publishClaimed(post: PostWithMedia): Promise<void> {
    const log = this.ctx.logger.child({ postId: post.id, type: post.type });
    try {
      const account = this.ctx.accounts.get(post.account_id);
      if (!account) throw new PublishPreconditionError('La cuenta ya no existe');
      if (!account.access_token_enc) throw new PublishPreconditionError('La cuenta no tiene token de acceso');
      const nowIso = this.ctx.now().toISOString();
      if (account.paused_until && account.paused_until > nowIso) {
        // Cuenta en pausa (p. ej. publicar ya / reintentar durante un rate limit): se aplaza.
        this.requeueForPause(post, account.id, account.paused_until, account.pause_reason ?? 'Cuenta en pausa');
        return;
      }
      const media = this.ctx.media.getMany(post.media_ids);
      if (media.length === 0 || media.length !== post.media_ids.length) {
        throw new PublishPreconditionError('Falta alguno de los medios de la publicación');
      }
      const token = this.ctx.box.decrypt(account.access_token_enc);
      const client = this.ctx.igClient(account.api_mode);

      // Cuota diaria: si ya está agotada no se intenta (se pausa la cuenta). Un fallo al consultarla
      // no impide publicar; si es un rate limit, también pausa.
      try {
        const quota = await client.getPublishingLimit(account.ig_user_id, token);
        if (quota.quotaUsage >= quota.quotaTotal) {
          throw new QuotaExhaustedError(
            `Cuota diaria de publicación agotada (${quota.quotaUsage} de ${quota.quotaTotal} en 24 h)`,
          );
        }
      } catch (err) {
        if (err instanceof QuotaExhaustedError || pauseKindFor(err)) throw err;
        log.debug({ err: describeError(err) }, 'No se pudo consultar la cuota de publicación; se continúa');
      }

      log.info('Publicando en Instagram');
      const result = await client.publish(
        {
          igUserId: account.ig_user_id,
          accessToken: token,
          type: post.type,
          caption: post.caption,
          locationId: post.location_id,
          items: media.map((m) => ({ kind: m.kind, url: mediaPublicUrl(this.ctx.config.PUBLIC_BASE_URL, m.filename) })),
          shareToFeed: post.share_to_feed === 1,
          coverUrl: post.cover_url,
          altText: post.alt_text,
          collaborators: parseCollaborators(post.collaborators),
        },
        {
          onContainerCreated: (containerId) => {
            this.ctx.posts.update(post.id, { ig_container_id: containerId });
          },
        },
      );

      this.ctx.posts.transition(post.id, ['publishing'], {
        status: 'published',
        attempts: post.attempts + 1,
        ig_media_id: result.mediaId,
        permalink: result.permalink,
        published_at: this.ctx.now().toISOString(),
        last_error: null,
        next_attempt_at: null,
        locked_at: null,
      });
      log.info({ igMediaId: result.mediaId }, 'Publicación completada');
      this.trackSync(this.syncAfterPublish(account.id));
    } catch (err) {
      this.handleFailure(post, err);
    }
  }

  /** Pausa solo esta cuenta y devuelve la publicación a `scheduled` (no cuenta como intento). */
  private pauseAccount(post: PostWithMedia, kind: 'rate_limit' | 'daily_limit', reason: string): void {
    const ms = kind === 'daily_limit' ? this.opts.dailyLimitPauseMs : this.opts.rateLimitPauseMs;
    const account = this.ctx.accounts.get(post.account_id);
    let until = new Date(this.ctx.now().getTime() + ms).toISOString();
    if (account?.paused_until && account.paused_until > until) until = account.paused_until;
    this.ctx.accounts.update(post.account_id, { paused_until: until, pause_reason: reason });
    this.ctx.logger.warn({ accountId: post.account_id, kind, pausedUntil: until }, 'Cuenta en pausa');
    this.requeueForPause(post, post.account_id, until, reason);
  }

  private requeueForPause(post: PostWithMedia, accountId: string, until: string, reason: string): void {
    this.ctx.posts.transition(post.id, ['publishing'], {
      status: 'scheduled',
      next_attempt_at: until,
      last_error: `${reason}. Cuenta en pausa hasta ${until}; se reintentará automáticamente`,
      ig_container_id: null,
      locked_at: null,
    });
    this.ctx.logger.info({ postId: post.id, accountId, until }, 'Publicación aplazada por pausa de la cuenta');
  }

  private handleFailure(post: PostWithMedia, err: unknown): void {
    const attempts = post.attempts + 1;
    const message = describeError(err);
    this.accountsService.markAuthErrorIfNeeded(post.account_id, err);

    const kind = err instanceof QuotaExhaustedError ? 'daily_limit' : pauseKindFor(err);
    if (kind) {
      this.pauseAccount(post, kind, message);
      return;
    }

    if (isTransientError(err) && attempts <= this.opts.maxRetries) {
      const delay = this.opts.retryBaseMs * 2 ** (attempts - 1);
      const next = new Date(this.ctx.now().getTime() + delay).toISOString();
      this.ctx.posts.transition(post.id, ['publishing'], {
        status: 'scheduled',
        attempts,
        next_attempt_at: next,
        last_error: `${message} (reintento ${attempts} de ${this.opts.maxRetries} programado)`,
        ig_container_id: null,
        locked_at: null,
      });
      this.ctx.logger.warn({ postId: post.id, attempts, next, err: message }, 'Error transitorio; se reintentará');
      return;
    }
    this.ctx.posts.transition(post.id, ['publishing'], {
      status: 'failed',
      attempts,
      last_error: message,
      next_attempt_at: null,
      locked_at: null,
    });
    this.ctx.logger.error({ postId: post.id, attempts, err: message }, 'La publicación ha fallado');
  }

  /**
   * Recupera publicaciones atascadas en `publishing` (p. ej. tras un reinicio).
   * - Sin contenedor creado: no se llegó a enviar nada a Instagram → vuelve a `scheduled`.
   * - Con contenedor: pudo llegar a publicarse → `failed` para revisión manual
   *   (así nunca se publica dos veces).
   */
  recoverStuck(): number {
    const stuck = this.ctx.posts.listByStatus('publishing').filter((p) => !this.inFlight.has(p.id));
    for (const post of stuck) {
      if (!post.ig_container_id) {
        this.ctx.posts.transition(post.id, ['publishing'], { status: 'scheduled', locked_at: null });
      } else {
        this.ctx.posts.transition(post.id, ['publishing'], {
          status: 'failed',
          locked_at: null,
          last_error:
            'La publicación se interrumpió (reinicio del servidor) después de enviarse a Instagram. ' +
            'Comprueba en Instagram si se publicó antes de reintentar.',
        });
      }
    }
    if (stuck.length > 0) this.ctx.logger.warn({ count: stuck.length }, 'Publicaciones atascadas recuperadas');
    return stuck.length;
  }

  private trackSync(p: Promise<unknown>): void {
    this.syncs.add(p);
    void p.finally(() => this.syncs.delete(p));
  }

  /** Sincronización de una cuenta tras publicar con éxito (no bloquea ni propaga errores). */
  private async syncAfterPublish(accountId: string): Promise<void> {
    if (this.ctx.config.IG_SYNC_INTERVAL_MIN <= 0 || this.syncService.isRunning(accountId)) return;
    try {
      await this.syncService.syncAccount(accountId);
    } catch (err) {
      this.ctx.logger.warn({ accountId, err: describeError(err) }, 'No se pudo sincronizar tras publicar');
    }
  }

  /** Tarea periódica: sincroniza las cuentas con estado ok. Nunca lanza. */
  syncAllAccounts(): Promise<{ synced: number; failed: number }> {
    const p = this.syncService.syncAll().then(
      (res) => {
        if (res.synced || res.failed) this.ctx.logger.info(res, 'Sincronización de publicaciones de Instagram');
        return res;
      },
      (err) => {
        this.ctx.logger.error({ err }, 'Error en la sincronización periódica');
        return { synced: 0, failed: 0 };
      },
    );
    this.trackSync(p);
    return p;
  }

  async refreshTokens(): Promise<void> {
    try {
      const res = await this.accountsService.refreshExpiringTokens();
      if (res.refreshed || res.failed) this.ctx.logger.info(res, 'Renovación de tokens');
    } catch (err) {
      this.ctx.logger.error({ err }, 'Error en la renovación de tokens');
    }
  }
}
