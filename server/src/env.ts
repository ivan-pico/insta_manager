import { existsSync } from 'node:fs';
import path from 'node:path';

/** Carga `.env` (del directorio actual o de la raíz del repositorio) si existe. No pisa variables ya definidas. */
export function loadDotEnv(): void {
  for (const candidate of [path.resolve('.env'), path.resolve(import.meta.dirname, '../../.env')]) {
    if (existsSync(candidate)) {
      process.loadEnvFile(candidate);
      return;
    }
  }
}
