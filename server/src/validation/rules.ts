import type { ErrorDetail } from '../errors.js';
import type { MediaRow } from '../repos/media.js';
import type { PostType } from '../repos/posts.js';

/** Límites compartidos (ver docs/API.md → "Reglas de validación"). */
export const LIMITS = {
  captionMaxChars: 2200,
  captionMaxHashtags: 30,
  captionMaxMentions: 20,
  imageMaxBytes: 8 * 1024 * 1024,
  imageMinAspect: 4 / 5,
  imageMaxAspect: 1.91,
  reelMaxBytes: 300 * 1024 * 1024,
  storyVideoMaxBytes: 100 * 1024 * 1024,
  carouselVideoMaxBytes: 300 * 1024 * 1024,
  videoMinSec: 3,
  reelMaxSec: 15 * 60,
  storyMaxSec: 60,
  carouselVideoMaxSec: 60,
  carouselMin: 2,
  carouselMax: 10,
  scheduleMinLeadMs: 2 * 60 * 1000,
  scheduleMaxAheadMs: 75 * 24 * 60 * 60 * 1000,
  collaboratorsMax: 3,
  altTextMaxChars: 1000,
  /** Tamaño máximo aceptado en la subida (el mayor de todos). */
  uploadMaxBytes: 300 * 1024 * 1024,
} as const;

export const IMAGE_MIME = 'image/jpeg';
export const VIDEO_MIMES = ['video/mp4', 'video/quicktime'];

const HASHTAG_RE = /(^|[^\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu;
const MENTION_RE = /(^|[^\p{L}\p{N}_.])@[A-Za-z0-9._]+/gu;
const USERNAME_RE = /^[A-Za-z0-9._]{1,30}$/;

export function countHashtags(text: string): number {
  return text.match(HASHTAG_RE)?.length ?? 0;
}

export function countMentions(text: string): number {
  return text.match(MENTION_RE)?.length ?? 0;
}

export function validateCaption(caption: string, field = 'caption'): ErrorDetail[] {
  const errors: ErrorDetail[] = [];
  // Se cuentan puntos de código, no unidades UTF-16 (los emojis cuentan como uno).
  const length = [...caption].length;
  if (length > LIMITS.captionMaxChars) {
    errors.push({ field, message: `El texto supera los ${LIMITS.captionMaxChars} caracteres (${length})` });
  }
  const hashtags = countHashtags(caption);
  if (hashtags > LIMITS.captionMaxHashtags) {
    errors.push({ field, message: `Máximo ${LIMITS.captionMaxHashtags} hashtags (hay ${hashtags})` });
  }
  const mentions = countMentions(caption);
  if (mentions > LIMITS.captionMaxMentions) {
    errors.push({ field, message: `Máximo ${LIMITS.captionMaxMentions} menciones (hay ${mentions})` });
  }
  return errors;
}

export function validateScheduledAt(iso: string, now: Date, field = 'scheduledAt'): ErrorDetail[] {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return [{ field, message: 'Fecha no válida' }];
  if (t < now.getTime() + LIMITS.scheduleMinLeadMs) {
    return [{ field, message: 'La fecha debe ser al menos 2 minutos en el futuro' }];
  }
  if (t > now.getTime() + LIMITS.scheduleMaxAheadMs) {
    return [{ field, message: 'La fecha no puede ser posterior a 75 días desde hoy' }];
  }
  return [];
}

export function validateCollaborators(type: PostType, collaborators: string[]): ErrorDetail[] {
  if (collaborators.length === 0) return [];
  const errors: ErrorDetail[] = [];
  if (type === 'story') {
    errors.push({ field: 'collaborators', message: 'Las stories no admiten colaboradores' });
  }
  if (collaborators.length > LIMITS.collaboratorsMax) {
    errors.push({ field: 'collaborators', message: `Máximo ${LIMITS.collaboratorsMax} colaboradores` });
  }
  collaborators.forEach((c, i) => {
    if (!USERNAME_RE.test(c)) {
      errors.push({ field: `collaborators.${i}`, message: `"${c}" no es un nombre de usuario válido` });
    }
  });
  if (new Set(collaborators.map((c) => c.toLowerCase())).size !== collaborators.length) {
    errors.push({ field: 'collaborators', message: 'Hay colaboradores repetidos' });
  }
  return errors;
}

const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

function checkImage(m: MediaRow, field: string, anyAspect: boolean): ErrorDetail[] {
  const errors: ErrorDetail[] = [];
  if (m.mime_type !== IMAGE_MIME) errors.push({ field, message: 'La imagen debe ser JPEG' });
  if (m.size_bytes > LIMITS.imageMaxBytes) {
    errors.push({ field, message: `La imagen supera ${mb(LIMITS.imageMaxBytes)}` });
  }
  if (!anyAspect && m.width && m.height) {
    const ratio = m.width / m.height;
    // Pequeña tolerancia por redondeo de píxeles.
    if (ratio < LIMITS.imageMinAspect - 0.005 || ratio > LIMITS.imageMaxAspect + 0.005) {
      errors.push({
        field,
        message: `Relación de aspecto ${ratio.toFixed(2)} fuera del rango permitido (entre 4:5 y 1.91:1)`,
      });
    }
  }
  return errors;
}

function checkVideo(m: MediaRow, field: string, maxBytes: number, maxSec: number): ErrorDetail[] {
  const errors: ErrorDetail[] = [];
  if (!VIDEO_MIMES.includes(m.mime_type)) errors.push({ field, message: 'El vídeo debe ser MP4 o MOV' });
  if (m.size_bytes > maxBytes) errors.push({ field, message: `El vídeo supera ${mb(maxBytes)}` });
  if (m.duration_sec !== null) {
    if (m.duration_sec < LIMITS.videoMinSec) {
      errors.push({ field, message: `El vídeo debe durar al menos ${LIMITS.videoMinSec} s` });
    } else if (m.duration_sec > maxSec) {
      errors.push({
        field,
        message:
          maxSec >= 60 && maxSec % 60 === 0 && maxSec > 60
            ? `El vídeo no puede durar más de ${maxSec / 60} min`
            : `El vídeo no puede durar más de ${maxSec} s`,
      });
    }
  }
  return errors;
}

/** Valida número, tipo, tamaño, aspecto y duración de los medios para un tipo de publicación. */
export function validatePostMedia(type: PostType, media: MediaRow[]): ErrorDetail[] {
  const errors: ErrorDetail[] = [];
  if (type === 'carousel') {
    if (media.length < LIMITS.carouselMin || media.length > LIMITS.carouselMax) {
      errors.push({
        field: 'mediaIds',
        message: `Un carrusel necesita entre ${LIMITS.carouselMin} y ${LIMITS.carouselMax} elementos`,
      });
    }
  } else if (media.length !== 1) {
    errors.push({ field: 'mediaIds', message: 'Este tipo de publicación necesita exactamente un medio' });
  }

  media.forEach((m, i) => {
    const field = `mediaIds.${i}`;
    switch (type) {
      case 'image':
        if (m.kind !== 'image') errors.push({ field, message: 'Una publicación de imagen necesita una imagen' });
        else errors.push(...checkImage(m, field, false));
        break;
      case 'reel':
        if (m.kind !== 'video') errors.push({ field, message: 'Un reel necesita un vídeo' });
        else errors.push(...checkVideo(m, field, LIMITS.reelMaxBytes, LIMITS.reelMaxSec));
        break;
      case 'story':
        if (m.kind === 'image') errors.push(...checkImage(m, field, true));
        else errors.push(...checkVideo(m, field, LIMITS.storyVideoMaxBytes, LIMITS.storyMaxSec));
        break;
      case 'carousel':
        if (m.kind === 'image') errors.push(...checkImage(m, field, false));
        else errors.push(...checkVideo(m, field, LIMITS.carouselVideoMaxBytes, LIMITS.carouselVideoMaxSec));
        break;
    }
  });
  return errors;
}
