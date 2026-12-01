/** Errores tipados del cliente de Instagram. `transient` indica si tiene sentido reintentar. */
export abstract class InstagramError extends Error {
  abstract readonly transient: boolean;
}

/** Códigos de la Graph API que indican un problema temporal (límites, caídas). */
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 613, 80001, 80002]);
/** Subcódigos de "el contenedor aún no está listo" y similares. */
const TRANSIENT_SUBCODES = new Set([2207001, 2207003, 2207008, 2207027]);
/** Límites de uso (rate limit) a nivel de app, de usuario o de caso de uso de negocio. */
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613]);
/** Permiso que falta en la app o el token. */
const PERMISSION_CODES = new Set([10, 200]);
/** Token caducado, revocado o sin permisos. */
const AUTH_CODES = new Set([102, 190]);

export type GraphErrorBody = {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  is_transient?: boolean;
  error_user_title?: string;
  error_user_msg?: string;
  fbtrace_id?: string;
};

/** Error devuelto por la Graph API (`{ error: { ... } }`). */
export class InstagramApiError extends InstagramError {
  readonly transient: boolean;
  readonly httpStatus: number;
  readonly code: number | null;
  readonly subcode: number | null;
  readonly type: string | null;
  readonly userMessage: string | null;
  readonly fbtraceId: string | null;

  constructor(httpStatus: number, body: GraphErrorBody | undefined) {
    const apiMessage = body?.error_user_msg || body?.message || `Error HTTP ${httpStatus} de la API de Instagram`;
    super(apiMessage);
    this.name = 'InstagramApiError';
    this.httpStatus = httpStatus;
    this.code = typeof body?.code === 'number' ? body.code : null;
    this.subcode = typeof body?.error_subcode === 'number' ? body.error_subcode : null;
    this.type = body?.type ?? null;
    this.userMessage = body?.error_user_msg ?? null;
    this.fbtraceId = body?.fbtrace_id ?? null;
    this.transient =
      body?.is_transient === true ||
      (this.code !== null && TRANSIENT_CODES.has(this.code)) ||
      (this.subcode !== null && TRANSIENT_SUBCODES.has(this.subcode)) ||
      httpStatus >= 500 ||
      httpStatus === 429;
  }

  /** El token no es válido o ha caducado: hay que revisar la cuenta. */
  get isAuthError(): boolean {
    return this.code !== null && AUTH_CODES.has(this.code);
  }

  /** Rate limit de la API (4, 17, 32, 613): hay que esperar antes de volver a llamar. */
  get isRateLimit(): boolean {
    return this.code !== null && RATE_LIMIT_CODES.has(this.code);
  }

  /** Límite diario de publicación alcanzado (código 9, subcódigo 2207042). */
  get isDailyLimit(): boolean {
    return this.code === 9 && this.subcode === 2207042;
  }

  /** Falta un permiso en la app/token (códigos 10 o 200). */
  get isPermissionError(): boolean {
    return this.code !== null && PERMISSION_CODES.has(this.code);
  }

  /** Borrar un hijo de carrusel o una publicación de anuncio: code -1 / subcode 2207073. */
  get isMediaTypeNotSupported(): boolean {
    return this.code === -1 && this.subcode === 2207073;
  }

  /** El objeto ya no existe en Instagram (code 100 / subcode 33, o "does not exist"). */
  get isObjectMissing(): boolean {
    return this.code === 100 && this.subcode === 33;
  }

  /** La API no admite este método HTTP en este nodo (para reintentar DELETE como POST + method=delete). */
  get isMethodNotSupported(): boolean {
    return (
      this.httpStatus === 405 ||
      (this.code === 100 && /unsupported (delete|http|request)|method.*not (allowed|supported)|(delete|http method).*not supported/i.test(this.message))
    );
  }

  /** Mensaje legible en español con el detalle técnico. */
  describe(): string {
    const parts = [`Instagram respondió con un error: ${this.message}`];
    const codes = [this.code !== null ? `código ${this.code}` : null, this.subcode !== null ? `subcódigo ${this.subcode}` : null]
      .filter(Boolean)
      .join(', ');
    if (codes) parts.push(`(${codes})`);
    return parts.join(' ');
  }
}

/** Fallo de red al contactar con la API (DNS, conexión, respuesta no JSON...). */
export class InstagramNetworkError extends InstagramError {
  readonly transient = true;
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'InstagramNetworkError';
  }
}

/** El contenedor terminó en ERROR o EXPIRED: Instagram no pudo procesar el medio. */
export class InstagramContainerError extends InstagramError {
  readonly transient = false;
  constructor(
    readonly containerId: string,
    readonly statusCode: string,
    readonly statusDetail: string | null,
  ) {
    super(
      `Instagram no pudo procesar el medio (contenedor ${containerId} en estado ${statusCode}${
        statusDetail ? `: ${statusDetail}` : ''
      })`,
    );
    this.name = 'InstagramContainerError';
  }
}

/** El contenedor no llegó a FINISHED dentro del tiempo máximo. */
export class InstagramTimeoutError extends InstagramError {
  readonly transient = true;
  constructor(
    readonly containerId: string,
    readonly timeoutMs: number,
  ) {
    super(`El contenedor ${containerId} no estuvo listo tras ${Math.round(timeoutMs / 1000)} s`);
    this.name = 'InstagramTimeoutError';
  }
}

/** La operación solo existe en otro modo de API (p. ej. borrar publicaciones con Instagram Login). */
export class InstagramUnsupportedError extends InstagramError {
  readonly transient = false;
  constructor(message: string) {
    super(message);
    this.name = 'InstagramUnsupportedError';
  }
}

/** Pausa de una cuenta tras un rate limit o la cuota diaria: nunca se marca la publicación como fallida. */
export function pauseKindFor(err: unknown): 'rate_limit' | 'daily_limit' | null {
  if (!(err instanceof InstagramApiError)) return null;
  if (err.isDailyLimit) return 'daily_limit';
  if (err.isRateLimit) return 'rate_limit';
  return null;
}

export function isTransientError(err: unknown): boolean {
  return err instanceof InstagramError && err.transient;
}

/** Texto en español para guardar en `lastError`. */
export function describeError(err: unknown): string {
  if (err instanceof InstagramApiError) return err.describe();
  if (err instanceof Error) return err.message;
  return String(err);
}
