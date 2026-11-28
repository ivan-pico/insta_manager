import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { open, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp, { type Metadata } from 'sharp';
import { AppError } from '../errors.js';
import type { MediaKind } from '../repos/media.js';
import { LIMITS } from '../validation/rules.js';

export type DetectedType = 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4' | 'video/quicktime';

const MP4_BRANDS = new Set([
  'isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'M4V ', 'M4VP', 'mmp4', 'dash', 'MSNV',
]);

/** Detecta el tipo real por los primeros bytes (no se fía de la extensión ni del Content-Type). */
export function detectType(head: Buffer): DetectedType | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (head.length >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (head.length >= 12 && head.toString('ascii', 4, 8) === 'ftyp') {
    const brand = head.toString('ascii', 8, 12);
    if (brand === 'qt  ') return 'video/quicktime';
    if (MP4_BRANDS.has(brand)) return 'video/mp4';
  }
  return null;
}

async function readHead(file: string, bytes = 32): Promise<Buffer> {
  const fh = await open(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

/** Nombre aleatorio de 128 bits: no adivinable. */
export function randomFilename(ext: string): string {
  return `${randomBytes(16).toString('hex')}.${ext}`;
}

export const FILENAME_RE = /^[a-f0-9]{32}\.(jpg|mp4|mov)$/;

export type VideoProbe = { width: number | null; height: number | null; durationSec: number | null; hasVideo: boolean };

/** Lee dimensiones y duración con ffprobe; devuelve null si ffprobe no está disponible. */
export function probeVideo(file: string, ffprobePath: string): Promise<VideoProbe | null> {
  return new Promise((resolve) => {
    execFile(
      ffprobePath,
      ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file],
      { timeout: 30_000, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout) => {
        if (err) {
          // ENOENT = ffprobe no instalado → sin metadatos; otro error = archivo ilegible.
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return resolve(null);
          return resolve({ width: null, height: null, durationSec: null, hasVideo: false });
        }
        try {
          const data = JSON.parse(stdout) as {
            streams?: { codec_type?: string; width?: number; height?: number; duration?: string }[];
            format?: { duration?: string };
          };
          const video = data.streams?.find((s) => s.codec_type === 'video');
          const duration = Number(data.format?.duration ?? video?.duration);
          resolve({
            width: video?.width ?? null,
            height: video?.height ?? null,
            durationSec: Number.isFinite(duration) ? Math.round(duration * 100) / 100 : null,
            hasVideo: !!video,
          });
        } catch {
          resolve({ width: null, height: null, durationSec: null, hasVideo: false });
        }
      },
    );
  });
}

export type ProcessedMedia = {
  kind: MediaKind;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSec: number | null;
  filename: string;
};

const unsupported = (msg = 'Formato no soportado: usa JPEG, PNG, WebP, MP4 o MOV') =>
  new AppError(400, 'UNSUPPORTED_MEDIA', msg);

/**
 * Valida y mueve un archivo temporal a la carpeta de medios.
 * Las imágenes PNG/WebP se convierten a JPEG (Instagram solo acepta JPEG).
 * Siempre elimina el temporal.
 */
export async function processUpload(
  tmpFile: string,
  uploadsDir: string,
  ffprobePath: string,
): Promise<ProcessedMedia> {
  try {
    const type = detectType(await readHead(tmpFile));
    if (!type) throw unsupported();

    if (type.startsWith('image/')) {
      const filename = randomFilename('jpg');
      const dest = path.join(uploadsDir, filename);
      let meta: Metadata;
      try {
        meta = await sharp(tmpFile).metadata();
      } catch {
        throw unsupported('La imagen está dañada o no se puede leer');
      }
      let width = meta.width ?? null;
      let height = meta.height ?? null;
      if (type === 'image/jpeg') {
        // Orientación EXIF 5-8 = girada 90°: las dimensiones visibles están intercambiadas.
        if (meta.orientation && meta.orientation >= 5) [width, height] = [height, width];
        await rename(tmpFile, dest);
      } else {
        try {
          const info = await sharp(tmpFile)
            .rotate()
            .flatten({ background: '#ffffff' })
            .jpeg({ quality: 90, mozjpeg: true })
            .toFile(dest);
          width = info.width;
          height = info.height;
        } catch {
          throw unsupported('No se pudo convertir la imagen a JPEG');
        }
      }
      const { size } = await stat(dest);
      if (size > LIMITS.imageMaxBytes) {
        await rm(dest, { force: true });
        throw new AppError(413, 'FILE_TOO_LARGE', 'La imagen supera 8 MB');
      }
      return { kind: 'image', mimeType: 'image/jpeg', sizeBytes: size, width, height, durationSec: null, filename };
    }

    // Vídeo
    const probe = await probeVideo(tmpFile, ffprobePath);
    if (probe && !probe.hasVideo) throw unsupported('El archivo no contiene una pista de vídeo válida');
    const filename = randomFilename(type === 'video/quicktime' ? 'mov' : 'mp4');
    const dest = path.join(uploadsDir, filename);
    await rename(tmpFile, dest);
    const { size } = await stat(dest);
    return {
      kind: 'video',
      mimeType: type,
      sizeBytes: size,
      width: probe?.width ?? null,
      height: probe?.height ?? null,
      durationSec: probe?.durationSec ?? null,
      filename,
    };
  } finally {
    await rm(tmpFile, { force: true });
  }
}
