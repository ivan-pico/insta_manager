/** Mide dimensiones y duración de un archivo en el navegador (para validar antes de que responda el servidor). */
export type ProbeResult = { width: number | null; height: number | null; durationSec: number | null };

const EMPTY: ProbeResult = { width: null, height: null, durationSec: null };
const TIMEOUT_MS = 5000;

export function createPreviewUrl(file: File): string | null {
  try {
    return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
  } catch {
    return null;
  }
}

export function probeFile(file: File, url: string | null): Promise<ProbeResult> {
  if (!url || typeof document === 'undefined') return Promise.resolve(EMPTY);
  return new Promise((resolve) => {
    const done = (r: ProbeResult) => {
      clearTimeout(timer);
      resolve(r);
    };
    const timer = setTimeout(() => resolve(EMPTY), TIMEOUT_MS);
    if (file.type.startsWith('image/')) {
      const img = new Image();
      img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight, durationSec: null });
      img.onerror = () => done(EMPTY);
      img.src = url;
    } else if (file.type.startsWith('video/')) {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.onloadedmetadata = () =>
        done({
          width: video.videoWidth || null,
          height: video.videoHeight || null,
          durationSec: Number.isFinite(video.duration) ? video.duration : null,
        });
      video.onerror = () => done(EMPTY);
      video.src = url;
    } else {
      done(EMPTY);
    }
  });
}
