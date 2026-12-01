declare global {
  interface Window {
    /** Lo inyecta el servidor en index.html en tiempo de ejecución (BASE_PATH). */
    __BASE_PATH__?: string;
  }
}

/** Subruta de la aplicación: "" (raíz) o "/insta". Se lee en cada llamada para poder probarla. */
export function getBasePath(): string {
  const raw = typeof window !== 'undefined' ? window.__BASE_PATH__ : undefined;
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}` : '';
}

/** Antepone la subruta a una ruta absoluta del servidor (p. ej. /api/posts → /insta/api/posts). */
export function withBasePath(path: string): string {
  return path.startsWith('/') ? `${getBasePath()}${path}` : path;
}
