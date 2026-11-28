import { randomUUID } from 'node:crypto';
import type { DB } from '../db/index.js';
import { sha256 } from '../crypto.js';

export type UserRow = {
  id: string;
  username: string;
  password_hash: string;
  created_at: string;
  updated_at: string;
};

export type SessionRow = {
  id: string;
  user_id: string;
  csrf_token: string;
  created_at: string;
  expires_at: string;
};

export class UsersRepo {
  constructor(private readonly db: DB) {}

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  }

  findByUsername(username: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE username = ?').get(username) as UserRow | undefined;
  }

  findById(id: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  }

  create(username: string, passwordHash: string): UserRow {
    const now = new Date().toISOString();
    const row: UserRow = { id: randomUUID(), username, password_hash: passwordHash, created_at: now, updated_at: now };
    this.db
      .prepare(
        'INSERT INTO users (id, username, password_hash, created_at, updated_at) VALUES (@id, @username, @password_hash, @created_at, @updated_at)',
      )
      .run(row);
    return row;
  }

  updatePassword(id: string, passwordHash: string): void {
    this.db
      .prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(passwordHash, new Date().toISOString(), id);
  }
}

export class SessionsRepo {
  constructor(private readonly db: DB) {}

  /** Crea una sesión; en BD solo se guarda el hash del token. */
  create(userId: string, token: string, csrfToken: string, ttlMs: number): SessionRow {
    const now = new Date();
    const row: SessionRow = {
      id: sha256(token),
      user_id: userId,
      csrf_token: csrfToken,
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + ttlMs).toISOString(),
    };
    this.db
      .prepare(
        'INSERT INTO sessions (id, user_id, csrf_token, created_at, expires_at) VALUES (@id, @user_id, @csrf_token, @created_at, @expires_at)',
      )
      .run(row);
    return row;
  }

  findValid(token: string): SessionRow | undefined {
    return this.db
      .prepare('SELECT * FROM sessions WHERE id = ? AND expires_at > ?')
      .get(sha256(token), new Date().toISOString()) as SessionRow | undefined;
  }

  delete(token: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sha256(token));
  }

  deleteForUserExcept(userId: string, keepSessionId: string): void {
    this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(userId, keepSessionId);
  }

  purgeExpired(): number {
    return this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString()).changes;
  }
}
