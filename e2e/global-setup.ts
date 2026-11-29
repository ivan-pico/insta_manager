// Genera por código las imágenes y vídeos de prueba (no se suben binarios al repositorio).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export const MEDIA_DIR = path.resolve(import.meta.dirname, '.generated');
export const media = (name: string) => path.join(MEDIA_DIR, name);

async function jpeg(name: string, width: number, height: number, color: string) {
  await sharp({ create: { width, height, channels: 3, background: color } })
    .jpeg({ quality: 80 })
    .toFile(media(name));
}

function video(name: string, seconds: number, width: number, height: number) {
  execFileSync(
    'ffmpeg',
    [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', `testsrc=size=${width}x${height}:rate=10:duration=${seconds}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      media(name),
    ],
    { stdio: 'inherit' },
  );
}

export default async function globalSetup() {
  mkdirSync(MEDIA_DIR, { recursive: true });
  if (existsSync(media('video-long.mp4'))) return;
  await jpeg('image-square.jpg', 1080, 1080, '#c2410c');
  await jpeg('image-square-2.jpg', 1080, 1080, '#0f766e');
  await jpeg('image-square-3.jpg', 1080, 1080, '#4338ca');
  await jpeg('image-story.jpg', 1080, 1920, '#be185d');
  await jpeg('image-wide-invalid.jpg', 2000, 400, '#334155'); // 5:1, fuera de 4:5 – 1.91:1
  video('video-reel.mp4', 5, 360, 640);
  video('video-short.mp4', 1, 360, 640); // < 3 s
  video('video-long.mp4', 65, 160, 284); // > 60 s: válido en un reel, no en un carrusel
}
