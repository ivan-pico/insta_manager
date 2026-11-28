import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SecretBox, randomToken, safeEqual, sha256 } from '../src/crypto.js';

const key = randomBytes(32).toString('base64');

describe('SecretBox (AES-256-GCM)', () => {
  it('cifra y descifra', () => {
    const box = new SecretBox(key);
    const enc = box.encrypt('token-secreto-123');
    expect(enc).not.toContain('token-secreto-123');
    expect(enc.startsWith('v1:')).toBe(true);
    expect(box.decrypt(enc)).toBe('token-secreto-123');
  });

  it('usa un IV distinto en cada cifrado', () => {
    const box = new SecretBox(key);
    expect(box.encrypt('a')).not.toBe(box.encrypt('a'));
  });

  it('detecta manipulación del texto cifrado', () => {
    const box = new SecretBox(key);
    const parts = box.encrypt('hola mundo').split(':');
    const data = Buffer.from(parts[3]!, 'base64');
    data[0] = data[0]! ^ 0xff;
    parts[3] = data.toString('base64');
    expect(() => box.decrypt(parts.join(':'))).toThrow();
  });

  it('falla con otra clave', () => {
    const enc = new SecretBox(key).encrypt('x');
    expect(() => new SecretBox(randomBytes(32).toString('base64')).decrypt(enc)).toThrow();
  });

  it('rechaza claves que no son de 32 bytes', () => {
    expect(() => new SecretBox(randomBytes(16).toString('base64'))).toThrow();
  });

  it('rechaza formatos desconocidos', () => {
    expect(() => new SecretBox(key).decrypt('texto-plano')).toThrow();
  });
});

describe('utilidades', () => {
  it('randomToken genera tokens únicos y largos', () => {
    const a = randomToken();
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(a).not.toBe(randomToken());
  });

  it('sha256 y safeEqual', () => {
    expect(sha256('a')).toHaveLength(64);
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
