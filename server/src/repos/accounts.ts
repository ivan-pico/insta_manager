import { randomUUID } from 'node:crypto';
import type { DB } from '../db/index.js';

export type AccountStatus = 'unverified' | 'ok' | 'token_expiring' | 'error';
export type ApiMode = 'instagram_login' | 'facebook_login';
export const API_MODES: readonly ApiMode[] = ['instagram_login', 'facebook_login'];

export type AccountRow = {
  id: string;
  label: string;
  ig_user_id: string;
  username: string | null;
  profile_picture_url: string | null;
  followers_count: number | null;
  api_mode: ApiMode;
  app_id: string;
  app_secret_enc: string | null;
  access_token_enc: string | null;
  token_expires_at: string | null;
  token_updated_at: string | null;
  timezone: string;
  status: AccountStatus;
  last_error: string | null;
  last_sync_at: string | null;
  last_sync_error: string | null;
  paused_until: string | null;
  pause_reason: string | null;
  created_at: string;
  updated_at: string;
};

/** Representación pública (contrato `Account`); nunca incluye secretos. */
export type AccountDto = {
  id: string;
  label: string;
  igUserId: string;
  username: string | null;
  profilePictureUrl: string | null;
  followersCount: number | null;
  apiMode: ApiMode;
  appId: string;
  hasAppSecret: boolean;
  hasAccessToken: boolean;
  tokenExpiresAt: string | null;
  timezone: string;
  status: AccountStatus;
  lastError: string | null;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  /** Si es futuro, el programador no publica en esta cuenta (rate limit o cuota diaria agotada). */
  pausedUntil: string | null;
  pauseReason: string | null;
  createdAt: string;
  updatedAt: string;
};

export function toAccountDto(row: AccountRow): AccountDto {
  return {
    id: row.id,
    label: row.label,
    igUserId: row.ig_user_id,
    username: row.username,
    profilePictureUrl: row.profile_picture_url,
    followersCount: row.followers_count,
    apiMode: row.api_mode,
    appId: row.app_id,
    hasAppSecret: !!row.app_secret_enc,
    hasAccessToken: !!row.access_token_enc,
    tokenExpiresAt: row.token_expires_at,
    timezone: row.timezone,
    status: row.status,
    lastError: row.last_error,
    lastSyncAt: row.last_sync_at,
    lastSyncError: row.last_sync_error,
    pausedUntil: row.paused_until,
    pauseReason: row.pause_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

type Updatable = Partial<Omit<AccountRow, 'id' | 'created_at' | 'updated_at'>>;

const UPDATABLE_COLUMNS: (keyof Updatable)[] = [
  'label',
  'ig_user_id',
  'username',
  'profile_picture_url',
  'followers_count',
  'api_mode',
  'app_id',
  'app_secret_enc',
  'access_token_enc',
  'token_expires_at',
  'token_updated_at',
  'timezone',
  'status',
  'last_error',
  'last_sync_at',
  'last_sync_error',
  'paused_until',
  'pause_reason',
];

export class AccountsRepo {
  constructor(private readonly db: DB) {}

  list(): AccountRow[] {
    return this.db.prepare('SELECT * FROM accounts ORDER BY created_at ASC').all() as AccountRow[];
  }

  get(id: string): AccountRow | undefined {
    return this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as AccountRow | undefined;
  }

  /** Cuenta con ese igUserId (excluyendo `exceptId`), si existe. */
  findByIgUserId(igUserId: string, exceptId?: string): AccountRow | undefined {
    return this.db
      .prepare('SELECT * FROM accounts WHERE ig_user_id = ? AND id <> ?')
      .get(igUserId, exceptId ?? '') as AccountRow | undefined;
  }

  create(input: {
    label: string;
    ig_user_id: string;
    api_mode: ApiMode;
    app_id: string;
    app_secret_enc: string | null;
    access_token_enc: string | null;
    timezone: string;
  }): AccountRow {
    const now = new Date().toISOString();
    const row: AccountRow = {
      id: randomUUID(),
      label: input.label,
      ig_user_id: input.ig_user_id,
      username: null,
      profile_picture_url: null,
      followers_count: null,
      api_mode: input.api_mode,
      app_id: input.app_id,
      app_secret_enc: input.app_secret_enc,
      access_token_enc: input.access_token_enc,
      token_expires_at: null,
      token_updated_at: input.access_token_enc ? now : null,
      timezone: input.timezone,
      status: 'unverified',
      last_error: null,
      last_sync_at: null,
      last_sync_error: null,
      paused_until: null,
      pause_reason: null,
      created_at: now,
      updated_at: now,
    };
    this.db
      .prepare(
        `INSERT INTO accounts (${Object.keys(row).join(', ')})
         VALUES (${Object.keys(row)
           .map((k) => `@${k}`)
           .join(', ')})`,
      )
      .run(row);
    return row;
  }

  update(id: string, patch: Updatable): AccountRow | undefined {
    const entries = Object.entries(patch).filter(
      ([k, v]) => v !== undefined && UPDATABLE_COLUMNS.includes(k as keyof Updatable),
    );
    if (entries.length > 0) {
      const sets = entries.map(([k]) => `${k} = @${k}`).join(', ');
      this.db
        .prepare(`UPDATE accounts SET ${sets}, updated_at = @updated_at WHERE id = @id`)
        .run({ ...Object.fromEntries(entries), updated_at: new Date().toISOString(), id });
    }
    return this.get(id);
  }

  /** Quita las pausas ya vencidas. */
  clearExpiredPauses(nowIso: string): void {
    this.db
      .prepare('UPDATE accounts SET paused_until = NULL, pause_reason = NULL WHERE paused_until IS NOT NULL AND paused_until <= ?')
      .run(nowIso);
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id).changes > 0;
  }
}
