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
];

export class AccountsRepo {
  constructor(private readonly db: DB) {}

  list(): AccountRow[] {
    return this.db.prepare('SELECT * FROM accounts ORDER BY created_at ASC').all() as AccountRow[];
  }

  get(id: string): AccountRow | undefined {
    return this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as AccountRow | undefined;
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

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id).changes > 0;
  }

  /**
   * Cuentas cuyo token hay que renovar: caduca antes de `before`, o no conocemos la
   * caducidad y el token tiene más de 24 h (Instagram exige esa antigüedad para renovar).
   */
  listNeedingRefresh(before: string, tokenOlderThan: string): AccountRow[] {
    return this.db
      .prepare(
        `SELECT * FROM accounts
         WHERE access_token_enc IS NOT NULL
           AND (
             (token_expires_at IS NOT NULL AND token_expires_at < @before)
             OR (token_expires_at IS NULL AND token_updated_at IS NOT NULL AND token_updated_at < @older)
           )`,
      )
      .all({ before, older: tokenOlderThan }) as AccountRow[];
  }
}
