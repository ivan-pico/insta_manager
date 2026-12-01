import type { AppContext } from '../context.js';
import { describeError, isTransientError } from '../instagram/errors.js';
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
};

const DEFAULTS: Required<SchedulerOptions> = {
  intervalMs: 30_000,
  maxRetries: 3,
  retryBaseMs: 60_000,
  tokenRefreshIntervalMs: 24 * 60 * 60 * 1000,
};

/** Error permanente propio (datos que faltan, etc.): no se reintenta. */
class PublishPreconditionError extends Error {}

/**
 * Programador de publicaciones.
 * - Cada `intervalMs` toma de forma atómica las publicaciones `scheduled` vencidas,
 *   las pasa a `publishing`, publica y las marca `published` o `failed`.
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

  constructor(
    private readonly ctx: AppContext,
    opts: SchedulerOptions = {},
  ) {
    this.opts = { ...DEFAULTS, ...opts };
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
      try {
        for (;;) {
          const post = this.ctx.posts.claimNextDue(this.ctx.now().toISOString());
          if (!post) break;
          processed += 1;
          await this.run(post);
        }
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
    const p = this.publishClaimed(fresh).finally(() => this.inFlight.delete(post.id));
    this.inFlight.set(post.id, p);
    return p;
  }

  /** Publica una publicación ya reclamada (estado `publishing`). Nunca lanza. */
  async publishClaimed(post: PostWithMedia): Promise<void> {
    const log = this.ctx.logger.child({ postId: post.id, type: post.type });
    try {
      const account = this.ctx.accounts.get(post.account_id);
      if (!account) throw new PublishPreconditionError('La cuenta ya no existe');
      if (!account.access_token_enc) throw new PublishPreconditionError('La cuenta no tiene token de acceso');
      const media = this.ctx.media.getMany(post.media_ids);
      if (media.length === 0 || media.length !== post.media_ids.length) {
        throw new PublishPreconditionError('Falta alguno de los medios de la publicación');
      }
      const token = this.ctx.box.decrypt(account.access_token_enc);
      const client = this.ctx.igClient(account.api_mode);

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

  private handleFailure(post: PostWithMedia, err: unknown): void {
    const attempts = post.attempts + 1;
    const message = describeError(err);
    this.accountsService.markAuthErrorIfNeeded(post.account_id, err);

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
