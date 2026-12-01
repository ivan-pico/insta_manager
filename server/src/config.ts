import { z } from 'zod';

/** Convierte "true"/"false"/"1"/"0" en booleano. */
const booleanFromEnv = (defaultValue: boolean) =>
  z
    .enum(['true', 'false', '1', '0', 'yes', 'no'])
    .optional()
    .transform((v) => (v === undefined ? defaultValue : v === 'true' || v === '1' || v === 'yes'));

const emptyToUndefined = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Normaliza BASE_PATH: "" (raíz) o "/subruta" (con barra inicial y sin barra final). */
export function normalizeBasePath(raw: string): string {
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '');
  return trimmed === '' ? '' : `/${trimmed}`;
}

const basePathSchema = z.preprocess(
  (v) => (typeof v === 'string' ? normalizeBasePath(v) : v),
  z
    .string()
    .regex(/^(\/[A-Za-z0-9._~-]+)*$/, 'BASE_PATH solo admite segmentos con letras, números, "-", "_", "." (p. ej. /insta)')
    .default(''),
);

export const configSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Subruta bajo la que se sirve todo (API, /media y web). Vacío = raíz. Ej.: /insta */
  BASE_PATH: basePathSchema,
  PUBLIC_BASE_URL: z
    .url({ message: 'PUBLIC_BASE_URL debe ser una URL válida (p. ej. https://insta.ejemplo.com)' })
    // Instagram exige URLs de medios solo con caracteres ASCII.
    .refine((v) => /^[\x21-\x7e]+$/.test(v), {
      message: 'PUBLIC_BASE_URL solo puede contener caracteres ASCII (usa punycode para dominios internacionales)',
    })
    .transform((v) => v.replace(/\/+$/, '')),
  ENCRYPTION_KEY: z.string().refine(
    (v) => {
      try {
        return Buffer.from(v, 'base64').length === 32;
      } catch {
        return false;
      }
    },
    { message: 'ENCRYPTION_KEY debe ser una clave de 32 bytes en base64 (openssl rand -base64 32)' },
  ),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET debe tener al menos 32 caracteres'),
  ADMIN_USERNAME: z.string().min(1).default('admin'),
  ADMIN_PASSWORD: z.preprocess(
    emptyToUndefined,
    z.string().min(8, 'ADMIN_PASSWORD debe tener al menos 8 caracteres').optional(),
  ),
  DATABASE_PATH: z.string().min(1).default('./data/insta-manager.sqlite'),
  UPLOADS_DIR: z.string().min(1).default('./data/uploads'),
  DEFAULT_TIMEZONE: z
    .string()
    .default('Europe/Madrid')
    .refine(isValidTimezone, { message: 'DEFAULT_TIMEZONE no es una zona horaria IANA válida' }),
  IG_GRAPH_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/, 'IG_GRAPH_VERSION debe tener el formato vNN.N')
    .default('v27.0'),
  /**
   * Sustituye el host de la Graph API para todas las cuentas (tests, proxies). Si se deja
   * vacío, cada cuenta usa el de su modo: graph.instagram.com o graph.facebook.com.
   */
  IG_GRAPH_HOST: z.preprocess(
    emptyToUndefined,
    z
      .url()
      .transform((v) => v.replace(/\/+$/, ''))
      .optional(),
  ),
  /** Tiempo máximo esperando a que un contenedor de Instagram esté FINISHED. */
  IG_CONTAINER_TIMEOUT_MS: z.coerce.number().int().min(1000).default(5 * 60 * 1000),
  /** Sondeo del contenedor: intervalo inicial y máximo (Meta recomienda ~1/min). */
  IG_POLL_INTERVAL_MS: z.coerce.number().int().min(10).default(20_000),
  IG_POLL_MAX_INTERVAL_MS: z.coerce.number().int().min(10).default(60_000),
  /** Minutos entre sincronizaciones automáticas de publicaciones de Instagram (0 = desactivada). */
  IG_SYNC_INTERVAL_MIN: z.coerce.number().min(0).default(360),
  /** Máximo de publicaciones que se traen por sincronización. */
  IG_SYNC_MAX_ITEMS: z.coerce.number().int().min(1).default(500),
  /** Tamaño de página al leer /media. */
  IG_SYNC_PAGE_SIZE: z.coerce.number().int().min(1).max(100).default(50),
  /** Espera entre páginas (respeto a los límites de la API). */
  IG_SYNC_PAGE_DELAY_MS: z.coerce.number().int().min(0).default(1000),
  SCHEDULER_ENABLED: booleanFromEnv(true),
  SCHEDULER_INTERVAL_MS: z.coerce.number().int().min(1000).default(30_000),
  /**
   * Cuentas que el programador puede publicar a la vez. Dentro de cada cuenta siempre se publica
   * en serie. Por defecto 2 (el servidor típico tiene 1 vCPU y 1 GB de RAM).
   */
  SCHEDULER_MAX_PARALLEL_ACCOUNTS: z.coerce.number().int().min(1).max(20).default(2),
  /** Minutos que se pausa una cuenta tras un rate limit de Instagram (códigos 4, 17, 32, 613). */
  SCHEDULER_RATE_LIMIT_PAUSE_MIN: z.coerce.number().min(1).default(15),
  /** Minutos que se pausa una cuenta con la cuota diaria de publicación agotada. */
  SCHEDULER_DAILY_LIMIT_PAUSE_MIN: z.coerce.number().min(1).default(60),
  /** Directorio con el build de web/ (se sirve en producción si existe). */
  WEB_DIST_DIR: z.preprocess(emptyToUndefined, z.string().optional()),
  /** Cookies con atributo Secure. Por defecto, activado en producción. */
  COOKIE_SECURE: z.preprocess(
    emptyToUndefined,
    z
      .enum(['true', 'false', '1', '0', 'yes', 'no'])
      .optional()
      .transform((v) => (v === undefined ? undefined : v === 'true' || v === '1' || v === 'yes')),
  ),
  /** Confiar en cabeceras X-Forwarded-* (detrás de un proxy inverso). */
  TRUST_PROXY: booleanFromEnv(false),
  FFPROBE_PATH: z.string().default('ffprobe'),
  /** Hilos de sharp (1 = bajo consumo en VPS pequeños). */
  SHARP_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(1),
  /** Caché de libvips; desactivada por defecto para ahorrar memoria. */
  SHARP_CACHE: booleanFromEnv(false),
  /** Aviso cuando la carpeta de medios supera estos GB. */
  STORAGE_WARN_UPLOADS_GB: z.coerce.number().min(0).default(5),
  /** Aviso cuando el espacio libre del disco baja de este porcentaje. */
  STORAGE_WARN_DISK_FREE_PERCENT: z.coerce.number().min(0).max(100).default(15),
  /** Nivel crítico cuando el espacio libre baja de este porcentaje. */
  STORAGE_CRITICAL_DISK_FREE_PERCENT: z.coerce.number().min(0).max(100).default(5),
  /** Carpeta de copias de seguridad (por defecto, <directorio de la base de datos>/backups). */
  BACKUP_DIR: z.preprocess(emptyToUndefined, z.string().optional()),
  /** Nº de copias que se conservan. */
  BACKUP_KEEP: z.coerce.number().int().min(1).default(7),
}).superRefine((c, ctx) => {
  if (c.BASE_PATH) {
    const pathname = new URL(c.PUBLIC_BASE_URL).pathname.replace(/\/+$/, '');
    if (pathname !== c.BASE_PATH) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUBLIC_BASE_URL'],
        message: `con BASE_PATH=${c.BASE_PATH}, PUBLIC_BASE_URL debe terminar en ${c.BASE_PATH} (p. ej. https://dominio${c.BASE_PATH})`,
      });
    }
  }
});

export type Config = Omit<z.output<typeof configSchema>, 'COOKIE_SECURE'> & {
  COOKIE_SECURE: boolean;
};

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Configuración no válida:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((issue) => `${issue.path.join('.') || '(raíz)'}: ${issue.message}`),
    );
  }
  const data = parsed.data;
  return {
    ...data,
    COOKIE_SECURE: data.COOKIE_SECURE ?? data.NODE_ENV === 'production',
  };
}
