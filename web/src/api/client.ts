import { withBasePath } from '../lib/basePath';
import type { ApiErrorBody, MeResponse, ValidationDetail } from './types';

/** Error normalizado de la API: `{ error: { code, message, details? } }`. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: ValidationDetail[];

  constructor(status: number, code: string, message: string, details: ValidationDetail[] = []) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

let csrfToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function getCsrfToken(): string | null {
  return csrfToken;
}

/** Registra la función a la que se llama cuando la API responde 401 (sesión caducada). */
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function notifyUnauthorized(): void {
  csrfToken = null;
  unauthorizedHandler?.();
}

/** Rutas en las que un 401 no significa "sesión caducada". */
const NO_REDIRECT_ON_401 = ['/api/auth/login', '/api/auth/me', '/api/auth/password'];

export async function parseError(res: Response): Promise<ApiError> {
  let body: Partial<ApiErrorBody> | null = null;
  try {
    body = (await res.json()) as Partial<ApiErrorBody>;
  } catch {
    body = null;
  }
  const code = body?.error?.code ?? `HTTP_${res.status}`;
  const message = body?.error?.message ?? defaultMessage(res.status);
  return new ApiError(res.status, code, message, body?.error?.details ?? []);
}

function defaultMessage(status: number): string {
  if (status === 401) return 'Tu sesión ha caducado. Vuelve a iniciar sesión.';
  if (status === 403) return 'No tienes permiso para realizar esta acción.';
  if (status === 404) return 'No se ha encontrado el recurso.';
  if (status === 413) return 'El archivo es demasiado grande.';
  if (status === 429) return 'Demasiadas peticiones. Espera un momento.';
  if (status >= 500) return 'Error del servidor. Inténtalo de nuevo más tarde.';
  return 'Ha ocurrido un error inesperado.';
}

/** Obtiene (o renueva) el token CSRF desde GET /api/auth/me. */
export async function fetchMe(): Promise<MeResponse | null> {
  const res = await fetch(absoluteUrl('/api/auth/me'), { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (res.status === 401) {
    csrfToken = null;
    return null;
  }
  if (!res.ok) throw await parseError(res);
  const data = (await res.json()) as MeResponse;
  csrfToken = data.csrfToken;
  return data;
}

export async function ensureCsrfToken(): Promise<string | null> {
  if (csrfToken) return csrfToken;
  await fetchMe();
  return csrfToken;
}

type RequestOptions = {
  method?: string;
  body?: unknown;
  query?: Record<string, string | undefined | null>;
  signal?: AbortSignal;
};

/** URL absoluta en el mismo origen (necesario también en tests, donde fetch no admite rutas relativas). */
export function absoluteUrl(path: string): string {
  const full = withBasePath(path);
  return typeof window !== 'undefined' ? new URL(full, window.location.origin).toString() : full;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  if (!query) return absoluteUrl(path);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, value);
  }
  const qs = params.toString();
  return absoluteUrl(qs ? `${path}?${qs}` : path);
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}, isRetry = false): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const needsCsrf = MUTATING.has(method) && path !== '/api/auth/login';
  if (needsCsrf) {
    const token = await ensureCsrfToken();
    if (token) headers['X-CSRF-Token'] = token;
  }

  const res = await fetch(buildUrl(path, options.query), {
    method,
    headers,
    credentials: 'same-origin',
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  if (res.status === 401 && !NO_REDIRECT_ON_401.includes(path)) {
    notifyUnauthorized();
    throw await parseError(res);
  }

  // Token CSRF caducado o inválido: se renueva una vez y se reintenta.
  if (res.status === 403 && needsCsrf && !isRetry) {
    const err = await parseError(res.clone());
    if (err.code.includes('CSRF')) {
      csrfToken = null;
      return apiRequest<T>(path, options, true);
    }
  }

  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Ha ocurrido un error inesperado.';
}
