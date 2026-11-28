/** Errores tipados del cliente de Instagram. `transient` indica si tiene sentido reintentar. */
export abstract class InstagramError extends Error {
  abstract readonly transient: boolean;
}

/** Códigos de la Graph API que indican un problema temporal (límites, caídas). */
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 613, 80001, 80002]);
/** Subcódigos de "el contenedor aún no está listo" y similares. */
const TRANSIENT_SUBCODES = new Set([2207001, 2207003, 2207008, 2207027]);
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

export function isTransientError(err: unknown): boolean {
  return err instanceof InstagramError && err.transient;
}

/** Texto en español para guardar en `lastError`. */
export function describeError(err: unknown): string {
  if (err instanceof InstagramApiError) return err.describe();
  if (err instanceof Error) return err.message;
  return String(err);
}
