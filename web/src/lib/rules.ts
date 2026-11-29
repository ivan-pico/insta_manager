import type { Media, MediaKind, PostType } from '../api/types';

// Reglas de validación compartidas (docs/API.md, "Reglas de validación").
export const LIMITS = {
  captionChars: 2200,
  hashtags: 30,
  mentions: 20,
  carouselMin: 2,
  carouselMax: 10,
  imageMaxBytes: 8 * 1024 * 1024,
  reelMaxBytes: 300 * 1024 * 1024,
  storyVideoMaxBytes: 100 * 1024 * 1024,
  minAspect: 4 / 5,
  maxAspect: 1.91,
  reelMinSec: 3,
  reelMaxSec: 15 * 60,
  storyMinSec: 3,
  storyMaxSec: 60,
  carouselVideoMaxBytes: 300 * 1024 * 1024,
  carouselVideoMinSec: 3,
  carouselVideoMaxSec: 60,
  altTextChars: 1000,
  collaborators: 3,
  scheduleMinMs: 2 * 60 * 1000,
  scheduleMaxDays: 75,
} as const;

export const IMAGE_MIME = ['image/jpeg'];
export const VIDEO_MIME = ['video/mp4', 'video/quicktime'];
export const ACCEPTED_MIME = [...IMAGE_MIME, ...VIDEO_MIME];

const HASHTAG_RE = /(^|[^\p{L}\p{N}_&])#([\p{L}\p{N}_]+)/gu;
const MENTION_RE = /(^|[^\p{L}\p{N}_.])@([A-Za-z0-9._]+)/gu;

/** Longitud en caracteres visibles (puntos de código), no en unidades UTF-16. */
export function captionLength(caption: string): number {
  return Array.from(caption).length;
}

export function countHashtags(caption: string): number {
  return Array.from(caption.matchAll(HASHTAG_RE)).length;
}

export function countMentions(caption: string): number {
  return Array.from(caption.matchAll(MENTION_RE)).length;
}

export function captionErrors(caption: string): string[] {
  const errors: string[] = [];
  const len = captionLength(caption);
  if (len > LIMITS.captionChars)
    errors.push(`El texto supera el máximo de ${LIMITS.captionChars} caracteres (${len}).`);
  const tags = countHashtags(caption);
  if (tags > LIMITS.hashtags) errors.push(`Máximo ${LIMITS.hashtags} hashtags (tienes ${tags}).`);
  const mentions = countMentions(caption);
  if (mentions > LIMITS.mentions) errors.push(`Máximo ${LIMITS.mentions} menciones (tienes ${mentions}).`);
  return errors;
}

/** Datos mínimos de un medio para validarlo (del servidor o medidos en el navegador). */
export type MediaMeta = Pick<Media, 'kind' | 'mimeType' | 'sizeBytes' | 'width' | 'height' | 'durationSec'>;

export function kindFromMime(mime: string): MediaKind | null {
  if (IMAGE_MIME.includes(mime) || mime.startsWith('image/')) return 'image';
  if (VIDEO_MIME.includes(mime) || mime.startsWith('video/')) return 'video';
  return null;
}

const MB = 1024 * 1024;
const fmtMb = (bytes: number) => `${Math.round(bytes / MB)} MB`;

/** Errores de un medio concreto dentro de una publicación de cierto tipo. */
export function mediaItemErrors(type: PostType, m: MediaMeta): string[] {
  const errors: string[] = [];
  if (m.kind === 'image') {
    if (type === 'reel') errors.push('Un reel debe ser un vídeo.');
    if (!IMAGE_MIME.includes(m.mimeType)) errors.push('Las imágenes deben ser JPEG.');
    if (m.sizeBytes > LIMITS.imageMaxBytes) errors.push(`La imagen supera ${fmtMb(LIMITS.imageMaxBytes)}.`);
    if (type !== 'story' && m.width && m.height) {
      const ratio = m.width / m.height;
      if (ratio < LIMITS.minAspect - 0.005 || ratio > LIMITS.maxAspect + 0.005)
        errors.push('La relación de aspecto debe estar entre 4:5 y 1.91:1.');
    }
  } else {
    if (type === 'image') errors.push('Una publicación de imagen no admite vídeo.');
    if (!VIDEO_MIME.includes(m.mimeType)) errors.push('Los vídeos deben ser MP4 o MOV.');
    const maxBytes =
      type === 'story'
        ? LIMITS.storyVideoMaxBytes
        : type === 'carousel'
          ? LIMITS.carouselVideoMaxBytes
          : LIMITS.reelMaxBytes;
    if (m.sizeBytes > maxBytes) errors.push(`El vídeo supera ${fmtMb(maxBytes)}.`);
    if (m.durationSec != null) {
      const [min, max] =
        type === 'story'
          ? [LIMITS.storyMinSec, LIMITS.storyMaxSec]
          : type === 'carousel'
            ? [LIMITS.carouselVideoMinSec, LIMITS.carouselVideoMaxSec]
            : [LIMITS.reelMinSec, LIMITS.reelMaxSec];
      if (m.durationSec < min || m.durationSec > max)
        errors.push(
          type === 'story'
            ? `El vídeo de una story debe durar entre ${min} y ${max} s.`
            : type === 'carousel'
              ? `Los vídeos de un carrusel deben durar entre ${min} y ${max} s.`
              : 'El vídeo debe durar entre 3 s y 15 min.',
        );
    }
  }
  return errors;
}

/** Errores de número de elementos según el tipo. */
export function mediaCountError(type: PostType, count: number): string | null {
  if (type === 'carousel') {
    if (count < LIMITS.carouselMin) return `Un carrusel necesita al menos ${LIMITS.carouselMin} elementos.`;
    if (count > LIMITS.carouselMax) return `Un carrusel admite como máximo ${LIMITS.carouselMax} elementos.`;
    return null;
  }
  if (count === 0) return type === 'reel' ? 'Añade un vídeo.' : 'Añade una imagen o un vídeo.';
  if (count > 1) return 'Este tipo de publicación admite un solo elemento.';
  return null;
}

export function maxItemsFor(type: PostType): number {
  return type === 'carousel' ? LIMITS.carouselMax : 1;
}

/** Valida una fecha de programación (UTC ISO). Devuelve el mensaje de error o null. */
export function scheduleError(iso: string, now: Date = new Date()): string | null {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return 'Fecha u hora no válidas.';
  if (t < now.getTime() + LIMITS.scheduleMinMs) return 'La fecha debe ser al menos 2 minutos en el futuro.';
  if (t > now.getTime() + LIMITS.scheduleMaxDays * 24 * 60 * 60 * 1000)
    return `Solo se puede programar hasta ${LIMITS.scheduleMaxDays} días vista.`;
  return null;
}

const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;

/** Convierte "@a, b  c" en ["a", "b", "c"] (sin @, sin vacíos). */
export function parseCollaborators(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((c) => c.trim().replace(/^@/, ''))
    .filter(Boolean);
}

/** Errores de la lista de colaboradores (mismas reglas que el servidor). */
export function collaboratorErrors(type: PostType, list: string[]): string[] {
  const errors: string[] = [];
  if (list.length === 0) return errors;
  if (type === 'story') errors.push('Las stories no admiten colaboradores.');
  if (list.length > LIMITS.collaborators) errors.push(`Máximo ${LIMITS.collaborators} colaboradores.`);
  for (const c of list) if (!USERNAME_RE.test(c)) errors.push(`«${c}» no es un nombre de usuario válido.`);
  if (new Set(list.map((c) => c.toLowerCase())).size !== list.length) errors.push('Hay colaboradores repetidos.');
  return errors;
}
