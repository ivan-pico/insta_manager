import type { AppContext } from '../context.js';
import { AppError, notFound } from '../errors.js';
import { InstagramApiError, describeError, isTransientError } from '../instagram/errors.js';
import type { AccountRow, AccountStatus } from '../repos/accounts.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Se avisa / renueva cuando faltan menos de estos días para que caduque el token. */
export const TOKEN_EXPIRY_WARNING_MS = 10 * DAY_MS;

function instagramError(err: unknown): AppError {
  return new AppError(502, 'INSTAGRAM_ERROR', describeError(err));
}

/** Estado "sano" de una cuenta según la caducidad del token. */
function healthyStatus(account: AccountRow, now: Date): AccountStatus {
  if (account.token_expires_at && Date.parse(account.token_expires_at) - now.getTime() < TOKEN_EXPIRY_WARNING_MS) {
    return 'token_expiring';
  }
  return 'ok';
}

export class AccountsService {
  constructor(private readonly ctx: AppContext) {}

  getOr404(id: string): AccountRow {
    const account = this.ctx.accounts.get(id);
    if (!account) throw notFound('Cuenta');
    return account;
  }

  accessToken(account: AccountRow): string {
    if (!account.access_token_enc) {
      throw new AppError(422, 'MISSING_ACCESS_TOKEN', 'La cuenta no tiene token de acceso');
    }
    return this.ctx.box.decrypt(account.access_token_enc);
  }

  /** Registra un error de Instagram en la cuenta; los permanentes la marcan como `error`. */
  private recordError(account: AccountRow, err: unknown): void {
    const permanent = !isTransientError(err);
    this.ctx.accounts.update(account.id, {
      last_error: describeError(err),
      ...(permanent ? { status: 'error' as const } : {}),
    });
  }

  /** Marca la cuenta como `error` si Instagram dice que el token no es válido. */
  markAuthErrorIfNeeded(accountId: string, err: unknown): void {
    if (err instanceof InstagramApiError && err.isAuthError) {
      this.ctx.accounts.update(accountId, { status: 'error', last_error: describeError(err) });
    }
  }

  async verify(id: string): Promise<AccountRow> {
    const account = this.getOr404(id);
    const token = this.accessToken(account);
    let profile;
    try {
      profile = await this.ctx.igClient(account.api_mode).getProfile(account.ig_user_id, token);
    } catch (err) {
      this.recordError(account, err);
      throw instagramError(err);
    }
    if (account.api_mode === 'instagram_login' && profile.userId && profile.userId !== account.ig_user_id) {
      const message = `El token pertenece a otra cuenta de Instagram (user_id ${profile.userId}, se esperaba ${account.ig_user_id})`;
      this.ctx.accounts.update(id, { status: 'error', last_error: message });
      throw new AppError(422, 'ACCOUNT_MISMATCH', message);
    }
    return this.ctx.accounts.update(id, {
      username: profile.username,
      profile_picture_url: profile.profilePictureUrl,
      followers_count: profile.followersCount,
      status: healthyStatus(account, this.ctx.now()),
      last_error: null,
    })!;
  }

  async refreshToken(id: string): Promise<AccountRow> {
    const account = this.getOr404(id);
    const client = this.ctx.igClient(account.api_mode);
    if (!client.canRefreshToken) {
      throw new AppError(
        422,
        'TOKEN_REFRESH_UNSUPPORTED',
        'Las cuentas con Facebook Login usan tokens de usuario de sistema: genera uno nuevo en Business Manager',
      );
    }
    const token = this.accessToken(account);
    const now = this.ctx.now();
    if (account.token_expires_at && Date.parse(account.token_expires_at) <= now.getTime()) {
      const message = 'El token ha caducado: genera uno nuevo y guárdalo en la cuenta';
      this.ctx.accounts.update(id, { status: 'error', last_error: message });
      throw new AppError(422, 'TOKEN_EXPIRED', message);
    }
    let res;
    try {
      res = await client.refreshToken(token);
    } catch (err) {
      const expiresSoonButValid = account.token_expires_at && Date.parse(account.token_expires_at) > now.getTime();
      this.ctx.accounts.update(id, {
        last_error: `No se pudo renovar el token: ${describeError(err)}`,
        ...(isTransientError(err) ? {} : { status: expiresSoonButValid ? 'token_expiring' : 'error' }),
      });
      throw instagramError(err);
    }
    const expiresAt = res.expiresInSec !== null ? new Date(now.getTime() + res.expiresInSec * 1000).toISOString() : null;
    const updated: AccountRow = { ...account, token_expires_at: expiresAt };
    return this.ctx.accounts.update(id, {
      access_token_enc: this.ctx.box.encrypt(res.accessToken),
      token_expires_at: expiresAt,
      token_updated_at: now.toISOString(),
      status: account.status === 'unverified' ? 'unverified' : healthyStatus(updated, now),
      last_error: null,
    })!;
  }

  async publishingLimit(id: string): Promise<{ quotaUsage: number; quotaTotal: number }> {
    const account = this.getOr404(id);
    const token = this.accessToken(account);
    try {
      return await this.ctx.igClient(account.api_mode).getPublishingLimit(account.ig_user_id, token);
    } catch (err) {
      this.markAuthErrorIfNeeded(account.id, err);
      throw instagramError(err);
    }
  }

  /**
   * Tarea diaria: renueva los tokens de Instagram Login que caducan en < 10 días (o cuya
   * caducidad se desconoce y tienen > 24 h) y marca `token_expiring` / `error` cuando procede.
   * Las cuentas de Facebook Login sin caducidad no se tocan.
   */
  async refreshExpiringTokens(): Promise<{ refreshed: number; failed: number }> {
    const now = this.ctx.now();
    let refreshed = 0;
    let failed = 0;
    for (const account of this.ctx.accounts.list()) {
      if (!account.access_token_enc) continue;
      const expiresAt = account.token_expires_at ? Date.parse(account.token_expires_at) : null;

      if (expiresAt !== null && expiresAt <= now.getTime()) {
        if (account.status !== 'error') {
          this.ctx.accounts.update(account.id, {
            status: 'error',
            last_error: 'El token ha caducado: genera uno nuevo y guárdalo en la cuenta',
          });
        }
        continue;
      }

      const expiringSoon = expiresAt !== null && expiresAt - now.getTime() < TOKEN_EXPIRY_WARNING_MS;

      if (account.api_mode === 'facebook_login') {
        if (expiringSoon && account.status === 'ok') {
          this.ctx.accounts.update(account.id, {
            status: 'token_expiring',
            last_error: 'El token caduca en menos de 10 días: genera uno nuevo en Business Manager',
          });
        }
        continue;
      }

      const unknownAndOldEnough =
        expiresAt === null &&
        !!account.token_updated_at &&
        now.getTime() - Date.parse(account.token_updated_at) > DAY_MS;
      if (!expiringSoon && !unknownAndOldEnough) continue;

      try {
        await this.refreshToken(account.id);
        refreshed += 1;
      } catch (err) {
        failed += 1;
        this.ctx.logger.warn({ accountId: account.id, err: describeError(err) }, 'No se pudo renovar el token');
      }
    }
    return { refreshed, failed };
  }
}
