import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { detectType } from '../src/media/process.js';
import type { MediaRow } from '../src/repos/media.js';
import {
  countHashtags,
  countMentions,
  validateCaption,
  validateCollaborators,
  validatePostMedia,
  validateScheduledAt,
} from '../src/validation/rules.js';
import { fakeMp4, jpeg, png } from './helpers/app.js';

const MB = 1024 * 1024;

function media(extra: Partial<MediaRow>): MediaRow {
  return {
    id: 'm',
    account_id: null,
    kind: 'image',
    mime_type: 'image/jpeg',
    size_bytes: MB,
    width: 1080,
    height: 1080,
    duration_sec: null,
    filename: 'x.jpg',
    created_at: '',
    deleted_at: null,
    ...extra,
  };
}
const video = (extra: Partial<MediaRow> = {}) =>
  media({ kind: 'video', mime_type: 'video/mp4', duration_sec: 30, width: 1080, height: 1920, ...extra });

describe('texto', () => {
  it('cuenta hashtags y menciones', () => {
    expect(countHashtags('#uno #dos texto#no #tres_3 #España')).toBe(4);
    expect(countMentions('@ana y @luis.p, correo a@b.com')).toBe(2);
    // Mismos casos que web/src/test/rules.test.ts: cliente y servidor deben coincidir.
    expect(countHashtags('#uno #dos&#tres a#cuatro #cinco_6 #ñandú')).toBe(4);
    expect(countMentions('@a @b.c correo@dominio.com @_x')).toBe(3);
  });

  it('límite de 2200 caracteres (emojis cuentan como uno)', () => {
    expect(validateCaption('a'.repeat(2200))).toEqual([]);
    expect(validateCaption('a'.repeat(2201))).toHaveLength(1);
    expect(validateCaption('😀'.repeat(2200))).toEqual([]);
  });

  it('máx. 30 hashtags y 20 menciones', () => {
    const tags = (n: number) => Array.from({ length: n }, (_, i) => `#t${i}`).join(' ');
    const mentions = (n: number) => Array.from({ length: n }, (_, i) => `@u${i}`).join(' ');
    expect(validateCaption(tags(30))).toEqual([]);
    expect(validateCaption(tags(31))[0]!.message).toContain('30 hashtags');
    expect(validateCaption(mentions(20))).toEqual([]);
    expect(validateCaption(mentions(21))[0]!.message).toContain('20 menciones');
  });
});

describe('fecha programada', () => {
  const now = new Date('2026-12-01T10:00:00.000Z');
  it('al menos 2 minutos en el futuro', () => {
    expect(validateScheduledAt('2026-12-01T10:01:59.000Z', now)).toHaveLength(1);
    expect(validateScheduledAt('2026-12-01T10:02:00.000Z', now)).toEqual([]);
  });
  it('como mucho 75 días', () => {
    expect(validateScheduledAt('2027-02-14T10:00:00.000Z', now)).toEqual([]);
    expect(validateScheduledAt('2027-02-14T10:00:01.000Z', now)).toHaveLength(1);
  });
  it('fecha no válida', () => {
    expect(validateScheduledAt('mañana', now)).toHaveLength(1);
  });
});

describe('medios por tipo de publicación', () => {
  it('imagen: 1 JPEG ≤ 8 MB con aspecto entre 4:5 y 1.91:1', () => {
    expect(validatePostMedia('image', [media({})])).toEqual([]);
    expect(validatePostMedia('image', [media({ width: 1080, height: 1350 })])).toEqual([]); // 4:5
    expect(validatePostMedia('image', [media({ width: 1910, height: 1000 })])).toEqual([]); // 1.91:1
    expect(validatePostMedia('image', [media({ width: 1080, height: 1400 })])).toHaveLength(1);
    expect(validatePostMedia('image', [media({ width: 2000, height: 1000 })])).toHaveLength(1);
    expect(validatePostMedia('image', [media({ size_bytes: 9 * MB })])).toHaveLength(1);
    expect(validatePostMedia('image', [media({ mime_type: 'image/png' })])).toHaveLength(1);
    expect(validatePostMedia('image', [video()])).toHaveLength(1);
    expect(validatePostMedia('image', [])).toHaveLength(1);
    expect(validatePostMedia('image', [media({}), media({})])).toHaveLength(1);
  });

  it('story: imagen de cualquier aspecto; vídeo ≤ 100 MB y 3–60 s', () => {
    expect(validatePostMedia('story', [media({ width: 1080, height: 1920 })])).toEqual([]);
    expect(validatePostMedia('story', [video()])).toEqual([]);
    expect(validatePostMedia('story', [video({ duration_sec: 61 })])).toHaveLength(1);
    expect(validatePostMedia('story', [video({ duration_sec: 2 })])).toHaveLength(1);
    expect(validatePostMedia('story', [video({ size_bytes: 101 * MB })])).toHaveLength(1);
  });

  it('reel: vídeo MP4/MOV ≤ 300 MB y 3 s – 15 min', () => {
    expect(validatePostMedia('reel', [video({ duration_sec: 900 })])).toEqual([]);
    expect(validatePostMedia('reel', [video({ mime_type: 'video/quicktime' })])).toEqual([]);
    expect(validatePostMedia('reel', [video({ duration_sec: 901 })])[0]!.message).toContain('15 min');
    expect(validatePostMedia('reel', [video({ size_bytes: 301 * MB })])).toHaveLength(1);
    expect(validatePostMedia('reel', [media({})])).toHaveLength(1);
    // Sin ffprobe la duración es null: no se puede validar y se acepta
    expect(validatePostMedia('reel', [video({ duration_sec: null })])).toEqual([]);
  });

  it('carrusel: 2–10 elementos, imágenes y/o vídeos', () => {
    expect(validatePostMedia('carousel', [media({}), video()])).toEqual([]);
    expect(validatePostMedia('carousel', [media({})])).toHaveLength(1);
    expect(validatePostMedia('carousel', Array.from({ length: 11 }, () => media({})))).toHaveLength(1);
    expect(validatePostMedia('carousel', [media({}), media({ width: 1080, height: 1920 })])).toHaveLength(1);
  });

  it('colaboradores: máx. 3, usernames válidos, no en stories', () => {
    expect(validateCollaborators('image', ['a', 'b.c', 'd_e'])).toEqual([]);
    expect(validateCollaborators('image', ['a', 'b', 'c', 'd'])).toHaveLength(1);
    expect(validateCollaborators('reel', ['nombre con espacios'])).toHaveLength(1);
    expect(validateCollaborators('story', ['a'])).toHaveLength(1);
    expect(validateCollaborators('image', ['Ana', 'ana'])).toHaveLength(1);
  });
});

describe('detección por magic bytes', () => {
  it('reconoce JPEG, PNG, WebP, MP4 y MOV', async () => {
    const sharp = (await import('sharp')).default;
    expect(detectType(await jpeg(10, 10))).toBe('image/jpeg');
    expect(detectType(await png(10, 10))).toBe('image/png');
    const webp = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'red' } }).webp().toBuffer();
    expect(detectType(webp)).toBe('image/webp');
    expect(detectType(fakeMp4())).toBe('video/mp4');
    const mov = fakeMp4();
    mov.write('qt  ', 8, 'ascii');
    expect(detectType(mov)).toBe('video/quicktime');
  });

  it('rechaza el resto', () => {
    expect(detectType(Buffer.from('GIF89a......'))).toBeNull();
    expect(detectType(Buffer.from('%PDF-1.7'))).toBeNull();
    const heic = fakeMp4();
    heic.write('heic', 8, 'ascii');
    expect(detectType(heic)).toBeNull();
    expect(detectType(Buffer.alloc(0))).toBeNull();
  });
});

describe('configuración', () => {
  const base = {
    PUBLIC_BASE_URL: 'https://insta.ejemplo.com/',
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    SESSION_SECRET: 'x'.repeat(32),
  };

  it('aplica valores por defecto', () => {
    const c = loadConfig(base);
    expect(c.PORT).toBe(3000);
    expect(c.IG_GRAPH_VERSION).toBe('v27.0');
    expect(c.IG_GRAPH_HOST).toBeUndefined();
    expect(c.PUBLIC_BASE_URL).toBe('https://insta.ejemplo.com');
    expect(c.COOKIE_SECURE).toBe(false);
    expect(loadConfig({ ...base, NODE_ENV: 'production' }).COOKIE_SECURE).toBe(true);
  });

  it('rechaza valores no válidos con mensajes claros', () => {
    expect(() => loadConfig({ ...base, ENCRYPTION_KEY: 'corta' })).toThrow(/ENCRYPTION_KEY/);
    expect(() => loadConfig({ ...base, PUBLIC_BASE_URL: 'no-es-url' })).toThrow(/PUBLIC_BASE_URL/);
    expect(() => loadConfig({ ...base, PUBLIC_BASE_URL: 'https://ñandú.ejemplo.com' })).toThrow(/ASCII/);
    expect(() => loadConfig({ ...base, SESSION_SECRET: 'corto' })).toThrow(/SESSION_SECRET/);
    expect(() => loadConfig({ ...base, DEFAULT_TIMEZONE: 'Marte/Olimpo' })).toThrow(/DEFAULT_TIMEZONE/);
  });
});
