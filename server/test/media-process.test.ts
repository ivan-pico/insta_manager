import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { FILENAME_RE, processUpload } from '../src/media/process.js';
import { png } from './helpers/app.js';

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    execFileSync('ffprobe', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const dir = mkdtempSync(path.join(tmpdir(), 'im-media-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('processUpload', () => {
  it('convierte PNG a JPEG con nombre aleatorio', async () => {
    const tmp = path.join(dir, 'in.upload');
    writeFileSync(tmp, await png(640, 800));
    const res = await processUpload(tmp, dir, 'ffprobe');
    expect(res).toMatchObject({ kind: 'image', mimeType: 'image/jpeg', width: 640, height: 800 });
    expect(res.filename).toMatch(FILENAME_RE);
  });

  it.skipIf(!hasFfmpeg)('lee dimensiones y duración del vídeo con ffprobe', async () => {
    const tmp = path.join(dir, 'video.upload');
    execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=360x640:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-f', 'mp4', '-y', tmp,
    ]);
    const res = await processUpload(tmp, dir, 'ffprobe');
    expect(res).toMatchObject({ kind: 'video', mimeType: 'video/mp4', width: 360, height: 640 });
    expect(res.durationSec).toBeCloseTo(4, 0);
    expect(res.filename).toMatch(/\.mp4$/);
  });
});
