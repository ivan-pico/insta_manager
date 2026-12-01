import { es } from 'date-fns/locale';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

export const DEFAULT_TIMEZONE = 'Europe/Madrid';

export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function formatInTz(iso: string | Date, tz: string, pattern = "d MMM yyyy, HH:mm"): string {
  return formatInTimeZone(iso, tz, pattern, { locale: es });
}

/** Convierte fecha (yyyy-MM-dd) y hora (HH:mm) expresadas en `tz` a ISO UTC. */
export function zonedInputsToUtc(date: string, time: string, tz: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const d = fromZonedTime(`${date}T${time}:00`, tz);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Convierte un ISO UTC a valores de los campos fecha/hora en `tz`. */
export function utcToZonedInputs(iso: string, tz: string): { date: string; time: string } {
  return { date: formatInTimeZone(iso, tz, 'yyyy-MM-dd'), time: formatInTimeZone(iso, tz, 'HH:mm') };
}

/** Clave de día (yyyy-MM-dd) de un instante en `tz`. */
export function dayKeyInTz(iso: string | Date, tz: string): string {
  return formatInTimeZone(iso, tz, 'yyyy-MM-dd');
}

/** Inicio del día `yyyy-MM-dd` en `tz`, como ISO UTC. */
export function startOfDayUtc(date: string, tz: string): string {
  return fromZonedTime(`${date}T00:00:00`, tz).toISOString();
}

/** Fin del día `yyyy-MM-dd` en `tz` (23:59:59.999), como ISO UTC. */
export function endOfDayUtc(date: string, tz: string): string {
  return fromZonedTime(`${date}T23:59:59.999`, tz).toISOString();
}

/** Fecha relevante de una publicación para ordenarla / ubicarla en el calendario. */
export function postDate(p: { scheduledAt?: string | null; publishedAt: string | null }): string | null {
  return p.publishedAt ?? p.scheduledAt ?? null;
}

export function timezoneOptions(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone');
    if (list && list.length) return list.includes('UTC') ? list : ['UTC', ...list];
  } catch {
    // sin soporte: lista mínima
  }
  return ['Europe/Madrid', 'Atlantic/Canary', 'Europe/London', 'America/Mexico_City', 'America/Bogota', 'UTC'];
}
