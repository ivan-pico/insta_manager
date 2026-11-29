import { existsSync } from 'node:fs';
import path from 'node:path';
import { buildApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';

/** Carga `.env` (del directorio actual o de la raíz del repositorio) si existe. */
function loadDotEnv(): void {
  for (const candidate of [path.resolve('.env'), path.resolve(import.meta.dirname, '../../.env')]) {
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
  }
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  const { app, scheduler } = await buildApp(config);

  if (config.NODE_ENV === 'production' && !config.PUBLIC_BASE_URL.startsWith('https://')) {
    app.log.warn('PUBLIC_BASE_URL no usa HTTPS: Instagram no podrá descargar los medios');
  }

  await app.listen({ host: config.HOST, port: config.PORT });
  if (config.SCHEDULER_ENABLED) scheduler.start();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Cerrando...');
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error al cerrar');
      process.exit(1);
    }
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  if (err instanceof ConfigError) {
    console.error(err.message);
  } else {
    console.error('Error al arrancar:', err);
  }
  process.exit(1);
});
