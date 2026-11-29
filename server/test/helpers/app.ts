import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { buildApp, type BuiltApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config.js';
import { openDatabase } from '../../src/db/index.js';
import type { FetchLike } from '../../src/instagram/client.js';
import type { SchedulerOptions } from '../../src/scheduler/index.js';
import { fakeGraph, noSleep } from './fakeGraph.js';

export const ADMIN = { username: 'admin', password: 'contrasena-segura' };

export function testConfig(overrides: Record<string, string> = {}): Config & { tmpDir: string } {
  const tmpDir = mkdtempSync(path.join(tmpdir(), 'im-test-'));
  const config = loadConfig({
    NODE_ENV: 'test',
    PUBLIC_BASE_URL: 'https://insta.ejemplo.com',
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SESSION_SECRET: randomBytes(32).toString('hex'),
    ADMIN_USERNAME: ADMIN.username,
    ADMIN_PASSWORD: ADMIN.password,
    DATABASE_PATH: ':memory:',
    UPLOADS_DIR: path.join(tmpDir, 'uploads'),
    IG_CONTAINER_TIMEOUT_MS: '1000',
    IG_POLL_INTERVAL_MS: '10',
    IG_POLL_MAX_INTERVAL_MS: '10',
    SCHEDULER_ENABLED: 'false',
    LOG_LEVEL: 'silent',
    // Por defecto sin ffprobe: los vídeos quedan con metadatos null.
    FFPROBE_PATH: '/ruta/inexistente/ffprobe',
    ...overrides,
  });
  return { ...config, tmpDir };
}

export type TestApp = BuiltApp & {
  graph: ReturnType<typeof fakeGraph>;
  clock: { now: Date; advance: (ms: number) => void };
  close: () => Promise<void>;
};

export async function createTestApp(
  opts: {
    env?: Record<string, string>;
    fetch?: FetchLike;
    graph?: ReturnType<typeof fakeGraph>;
    scheduler?: SchedulerOptions;
  } = {},
): Promise<TestApp> {
  const config = testConfig(opts.env);
  const graph = opts.graph ?? fakeGraph();
  const clock = {
    now: new Date(),
    advance(ms: number) {
      this.now = new Date(this.now.getTime() + ms);
    },
  };
  const built = await buildApp(config, {
    db: openDatabase(':memory:'),
    logger: false,
    fetch: opts.fetch ?? graph.fetch,
    sleep: noSleep,
    now: () => clock.now,
    scheduler: { retryBaseMs: 1000, ...opts.scheduler },
  });
  return {
    ...built,
    graph,
    clock,
    close: async () => {
      await built.app.close();
      built.ctx.db.close();
      rmSync(config.tmpDir, { recursive: true, force: true });
    },
  };
}

export type Session = { cookie: string; csrf: string };

export async function login(t: TestApp): Promise<Session> {
  const res = await t.app.inject({ method: 'POST', url: '/api/auth/login', payload: ADMIN });
  if (res.statusCode !== 200) throw new Error(`login falló: ${res.statusCode} ${res.body}`);
  const setCookie = res.cookies.find((c) => c.name === 'im_session')!;
  const cookie = `im_session=${setCookie.value}`;
  const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
  return { cookie, csrf: (me.json() as { csrfToken: string }).csrfToken };
}

/** Petición autenticada con CSRF. */
export function authed(t: TestApp, s: Session) {
  return (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown) =>
    t.app.inject({
      method,
      url,
      headers: { cookie: s.cookie, 'x-csrf-token': s.csrf },
      ...(payload !== undefined ? { payload: payload as object } : {}),
    });
}

export async function jpeg(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 100, b: 50 } } })
    .jpeg()
    .toBuffer();
}

export async function png(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 4, background: { r: 0, g: 100, b: 200, alpha: 0.5 } } })
    .png()
    .toBuffer();
}

/** Cabecera MP4 mínima (ftyp isom) seguida de relleno: basta para la detección por magic bytes. */
export function fakeMp4(size = 2048): Buffer {
  const buf = Buffer.alloc(size);
  buf.writeUInt32BE(24, 0);
  buf.write('ftypisom', 4, 'ascii');
  buf.write('isomavc1', 16, 'ascii');
  return buf;
}

export function multipart(
  fields: Record<string, string>,
  file?: { name: string; content: Buffer; type?: string; field?: string },
) {
  const boundary = '----imtest' + randomBytes(8).toString('hex');
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  if (file) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${file.field ?? 'file'}"; filename="${file.name}"\r\nContent-Type: ${
          file.type ?? 'application/octet-stream'
        }\r\n\r\n`,
      ),
    );
    chunks.push(file.content, Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

export async function upload(t: TestApp, s: Session, content: Buffer, name = 'foto.jpg', fields: Record<string, string> = {}) {
  const mp = multipart(fields, { name, content });
  return t.app.inject({
    method: 'POST',
    url: '/api/media',
    headers: { cookie: s.cookie, 'x-csrf-token': s.csrf, 'content-type': mp.contentType },
    payload: mp.payload,
  });
}
