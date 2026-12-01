// Arnés E2E: arranca el servidor REAL (server/dist) con una base de datos temporal, la web compilada
// (web/dist) y el simulador de la Graph API de Instagram, todo en un mismo proceso.
//
// Requiere haber ejecutado antes `npm run build` en la raíz del repositorio.
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSimulator } from './simulator.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const serverEntry = path.join(root, 'server/dist/app.js');
const webDist = path.join(root, 'web/dist');
if (!existsSync(serverEntry) || !existsSync(path.join(webDist, 'index.html'))) {
  console.error('Faltan server/dist o web/dist: ejecuta `npm run build` en la raíz antes de `npm run e2e`.');
  process.exit(1);
}

const { buildApp } = await import(pathToFileURL(serverEntry).href);
const { loadConfig } = await import(pathToFileURL(path.join(root, 'server/dist/config.js')).href);

export const E2E = {
  port: Number(process.env.E2E_PORT ?? 3100),
  simPort: Number(process.env.E2E_SIM_PORT ?? 3101),
  basePath: process.env.E2E_BASE_PATH ?? '',
  adminUser: 'admin',
  adminPassword: 'e2e-password-123',
};

const dataDir = mkdtempSync(path.join(tmpdir(), 'insta-manager-e2e-'));
const serverUrl = `http://127.0.0.1:${E2E.port}${E2E.basePath}`;
const simUrl = `http://127.0.0.1:${E2E.simPort}`;

// Reloj del servidor ajustable desde los tests (para probar la programación sin esperar minutos).
let clockOffsetMs = 0;
const now = () => new Date(Date.now() + clockOffsetMs);

const sim = createSimulator({
  baseUrl: simUrl,
  setClockOffset: (ms) => {
    clockOffsetMs = ms;
  },
  getClockOffset: () => clockOffsetMs,
});
await new Promise((resolve) => sim.server.listen(E2E.simPort, '127.0.0.1', resolve));

const config = loadConfig({
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  PORT: String(E2E.port),
  BASE_PATH: E2E.basePath,
  LOG_LEVEL: process.env.E2E_LOG_LEVEL ?? 'silent',
  PUBLIC_BASE_URL: serverUrl,
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  SESSION_SECRET: randomBytes(32).toString('hex'),
  ADMIN_USERNAME: E2E.adminUser,
  ADMIN_PASSWORD: E2E.adminPassword,
  DATABASE_PATH: path.join(dataDir, 'e2e.sqlite'),
  UPLOADS_DIR: path.join(dataDir, 'uploads'),
  WEB_DIST_DIR: webDist,
  COOKIE_SECURE: 'false',
  // Detrás de "proxy": el test de bloqueo usa X-Forwarded-For para no bloquear al resto de pruebas.
  TRUST_PROXY: 'true',
  IG_GRAPH_HOST: simUrl,
  IG_POLL_INTERVAL_MS: '50',
  IG_POLL_MAX_INTERVAL_MS: '200',
  IG_CONTAINER_TIMEOUT_MS: '20000',
  SCHEDULER_ENABLED: 'true',
  SCHEDULER_INTERVAL_MS: '1000',
});

const { app, scheduler } = await buildApp(config, {
  now,
  // Backoff de reintentos acelerado: 2 s, 4 s, 8 s en lugar de 1, 2 y 4 minutos.
  scheduler: { intervalMs: 1000, retryBaseMs: 2000 },
});
await app.listen({ host: '127.0.0.1', port: E2E.port });
scheduler.start();

// Control del reloj accesible también desde el puerto del servidor de pruebas no es necesario:
// los tests usan el endpoint del simulador (/__sim/clock).
console.log(`E2E listo: app ${serverUrl} · simulador ${simUrl} · datos ${dataDir}`);

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  try {
    await app.close();
    await new Promise((resolve) => sim.server.close(resolve));
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
    process.exit(0);
  }
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
