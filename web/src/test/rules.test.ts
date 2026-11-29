import { describe, expect, it } from 'vitest';
import {
  captionLength,
  collaboratorErrors,
  countHashtags,
  countMentions,
  mediaItemErrors,
  parseCollaborators,
} from '../lib/rules';

const video = { kind: 'video' as const, mimeType: 'video/mp4', sizeBytes: 10 * 1024 * 1024, width: 1080, height: 1920 };

describe('reglas compartidas con el servidor', () => {
  it('cuenta los emojis como un solo carácter (puntos de código)', () => {
    expect(captionLength('😀'.repeat(2200))).toBe(2200);
    expect(captionLength('a😀b')).toBe(3);
  });

  it('reconoce hashtags y menciones igual que el servidor', () => {
    expect(countHashtags('#uno #dos&#tres a#cuatro #cinco_6 #ñandú')).toBe(4);
    expect(countMentions('@a @b.c correo@dominio.com @_x')).toBe(3);
  });

  it('los vídeos de carrusel admiten 3-60 s y hasta 300 MB', () => {
    expect(mediaItemErrors('carousel', { ...video, durationSec: 45 })).toEqual([]);
    expect(mediaItemErrors('carousel', { ...video, durationSec: 61 })).toHaveLength(1);
    expect(mediaItemErrors('carousel', { ...video, durationSec: 2 })).toHaveLength(1);
    expect(mediaItemErrors('carousel', { ...video, durationSec: 30, sizeBytes: 200 * 1024 * 1024 })).toEqual([]);
    expect(mediaItemErrors('carousel', { ...video, durationSec: 30, sizeBytes: 301 * 1024 * 1024 })).toHaveLength(1);
    // En un reel sí se admiten 61 s.
    expect(mediaItemErrors('reel', { ...video, durationSec: 61 })).toEqual([]);
  });

  it('valida colaboradores', () => {
    expect(parseCollaborators('@ana, beto  @carla')).toEqual(['ana', 'beto', 'carla']);
    expect(collaboratorErrors('image', ['a', 'b', 'c'])).toEqual([]);
    expect(collaboratorErrors('image', ['a', 'b', 'c', 'd'])).toHaveLength(1);
    expect(collaboratorErrors('story', ['a'])).toHaveLength(1);
    expect(collaboratorErrors('reel', ['a', 'A'])).toHaveLength(1);
    expect(collaboratorErrors('reel', ['no válido!'])).toHaveLength(1);
  });
});
