import type { AppContext } from '../context.js';
import { AppError, conflict } from '../errors.js';
import type { InstagramMediaItem } from '../instagram/client.js';
import { InstagramApiError, describeError } from '../instagram/errors.js';
import type { AccountRow } from '../repos/accounts.js';
import { AccountsService } from './accounts.js';

/** Códigos de la Graph API que indican límite de uso (se para y se deja para el siguiente ciclo). */
export const RATE_LIMIT_CODES: ReadonlySet<number> = new Set([4, 17, 32, 613]);

export function isRateLimitError(err: unknown): boolean {
  return err instanceof InstagramApiError && err.code !== null && RATE_LIMIT_CODES.has(err.code);
}

export type SyncStopReason = 'complete' | 'known' | 'limit' | 'rate_limited' | 'error';

export type SyncResult = {
  fetched: number;
  created: number;
  updated: number;
  /** Elementos que coinciden con publicaciones creadas en la app (no se duplican en listados). */
  linked: number;
  stopped: SyncStopReason;
  error: string | null;
};

const locks = new WeakMap<AppContext, Set<string>>();
const lockSet = (ctx: AppContext): Set<string> => {
  let s = locks.get(ctx);
  if (!s) locks.set(ctx, (s = new Set()));
  return s;
};

export class SyncService {
  private readonly accounts: AccountsService;
  constructor(private readonly ctx: AppContext) {
    this.accounts = new AccountsService(ctx);
  }

  isRunning(accountId: string): boolean {
    return lockSet(this.ctx).has(accountId);
  }

  /**
   * Sincroniza las publicaciones del perfil. Primera vez: hasta IG_SYNC_MAX_ITEMS elementos.
   * Después: páginas hasta encontrar una que ya contenga elementos conocidos.
   * No lanza por errores de Instagram: los devuelve en `result.error` y los guarda en la cuenta.
   * Lanza `SYNC_IN_PROGRESS` (409) si ya hay una sincronización de esa cuenta.
   */
  async syncAccount(accountId: string): Promise<SyncResult> {
    const account = this.accounts.getOr404(accountId);
    const locked = lockSet(this.ctx);
    if (locked.has(accountId)) throw conflict('SYNC_IN_PROGRESS', 'Ya hay una sincronización en curso para esta cuenta');
    locked.add(accountId);
    try {
      return await this.run(account);
    } finally {
      locked.delete(accountId);
    }
  }

  private async run(account: AccountRow): Promise<SyncResult> {
    const { ctx } = this;
    const config = ctx.config;
    const token = this.accounts.accessToken(account);
    const client = ctx.igClient(account.api_mode);
    const firstSync = !account.last_sync_at || ctx.instagramMedia.count(account.id) === 0;
    const result: SyncResult = { fetched: 0, created: 0, updated: 0, linked: 0, stopped: 'complete', error: null };
    let after: string | null = null;

    try {
      for (let page = 0; ; page++) {
        if (page > 0 && config.IG_SYNC_PAGE_DELAY_MS > 0) await ctx.sleep(config.IG_SYNC_PAGE_DELAY_MS);
        const remaining = config.IG_SYNC_MAX_ITEMS - result.fetched;
        const res: { items: InstagramMediaItem[]; nextAfter: string | null } = await client.listMedia(
          { igUserId: account.ig_user_id, accessToken: token },
          { after, limit: Math.min(config.IG_SYNC_PAGE_SIZE, remaining) },
        );
        const items = res.items.slice(0, remaining);
        const known = ctx.instagramMedia.knownIds(account.id, items.map((i) => i.id));
        const counts = ctx.instagramMedia.upsertMany(account.id, items, ctx.now().toISOString());
        result.fetched += items.length;
        result.created += counts.created;
        result.updated += counts.updated;
        result.linked += counts.linked;
        if (!res.nextAfter || items.length === 0) break;
        if (result.fetched >= config.IG_SYNC_MAX_ITEMS) {
          result.stopped = 'limit';
          break;
        }
        if (!firstSync && known.size > 0) {
          result.stopped = 'known';
          break;
        }
        after = res.nextAfter;
      }
      ctx.accounts.update(account.id, { last_sync_at: ctx.now().toISOString(), last_sync_error: null });
    } catch (err) {
      const message = describeError(err);
      result.error = message;
      result.stopped = isRateLimitError(err) ? 'rate_limited' : 'error';
      this.accounts.markAuthErrorIfNeeded(account.id, err);
      ctx.accounts.update(account.id, {
        last_sync_error:
          result.stopped === 'rate_limited'
            ? `Límite de la API alcanzado; se reintentará en el siguiente ciclo. ${message}`
            : message,
        // Con progreso parcial guardado, la fecha refleja ese intento.
        ...(result.fetched > 0 ? { last_sync_at: ctx.now().toISOString() } : {}),
      });
      ctx.logger.warn({ accountId: account.id, stopped: result.stopped, err: message }, 'Sincronización interrumpida');
    }
    return result;
  }

  /** Sincroniza las cuentas con estado ok (tarea periódica). Nunca lanza. */
  async syncAll(): Promise<{ synced: number; failed: number }> {
    let synced = 0;
    let failed = 0;
    for (const account of this.ctx.accounts.list()) {
      if (account.status !== 'ok' || !account.access_token_enc || this.isRunning(account.id)) continue;
      try {
        const res = await this.syncAccount(account.id);
        if (res.error) failed += 1;
        else synced += 1;
        if (res.stopped === 'rate_limited') break; // no seguir presionando la API
      } catch (err) {
        failed += 1;
        this.ctx.logger.warn({ accountId: account.id, err: describeError(err) }, 'No se pudo sincronizar');
      }
    }
    return { synced, failed };
  }
}

/** Error HTTP para la ruta manual (los límites de uso no son un fallo: la API responde 200 con el resultado). */
export function syncHttpError(result: SyncResult): AppError | null {
  if (!result.error || result.stopped === 'rate_limited') return null;
  return new AppError(502, 'INSTAGRAM_ERROR', result.error);
}
