import { useRef, useState, type DragEvent } from 'react';
import type { PostType } from '../../api/types';
import { formatBytes } from '../../lib/labels';
import { ACCEPTED_MIME, LIMITS } from '../../lib/rules';
import type { EditorItem } from './types';
import styles from './Editor.module.css';

type Props = {
  type: PostType;
  items: EditorItem[];
  itemErrors: Map<string, string[]>;
  countError: string | null;
  onAddFiles: (files: File[]) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (key: string) => void;
  disabled?: boolean;
};

export function MediaManager({ type, items, itemErrors, countError, onAddFiles, onMove, onRemove, disabled }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const dragIndex = useRef<number | null>(null);
  const multiple = type === 'carousel';
  const accept = type === 'reel' ? 'video/mp4,video/quicktime' : ACCEPTED_MIME.join(',');

  const hint =
    type === 'carousel'
      ? `De ${LIMITS.carouselMin} a ${LIMITS.carouselMax} imágenes (JPEG) o vídeos (MP4/MOV). Arrastra para reordenar.`
      : type === 'reel'
        ? 'Un vídeo MP4 o MOV de 3 s a 15 min, hasta 300 MB. Recomendado 9:16.'
        : type === 'story'
          ? 'Una imagen JPEG (hasta 8 MB) o un vídeo de 3 a 60 s (hasta 100 MB). Recomendado 9:16.'
          : 'Una imagen JPEG de hasta 8 MB, con proporción entre 4:5 y 1.91:1.';

  const onDropFiles = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (disabled) return;
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length) onAddFiles(files);
  };

  return (
    <div>
      <div
        className={`${styles.dropzone} ${over ? styles.dropzoneOver : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDropFiles}
        data-testid="media-dropzone"
      >
        <p style={{ margin: 0 }}>
          <strong>Arrastra aquí {multiple ? 'tus archivos' : 'tu archivo'}</strong> o
        </p>
        <button type="button" className="btn btn-sm" onClick={() => inputRef.current?.click()} disabled={disabled}>
          Seleccionar {multiple ? 'archivos' : 'archivo'}
        </button>
        <label htmlFor="media-input" className="sr-only">
          Archivos multimedia
        </label>
        <input
          ref={inputRef}
          id="media-input"
          type="file"
          className="sr-only"
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          aria-describedby="media-hint"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            if (files.length) onAddFiles(files);
            e.target.value = '';
          }}
          data-testid="media-input"
        />
        <p id="media-hint" className="small muted" style={{ margin: 0 }}>
          {hint}
        </p>
      </div>

      {countError && (
        <p className="field-error" role="alert" data-testid="error-media" id="media-error">
          {countError}
        </p>
      )}

      {items.length > 0 && (
        <ol className={styles.items} aria-label="Elementos de la publicación" data-testid="media-list">
          {items.map((item, i) => {
            const errors = [...(item.error ? [item.error] : []), ...(itemErrors.get(item.key) ?? [])];
            return (
              <li
                key={item.key}
                className={`${styles.item} ${errors.length ? styles.itemInvalid : ''}`}
                draggable={multiple && !disabled}
                onDragStart={() => {
                  dragIndex.current = i;
                }}
                onDragOver={(e) => {
                  if (dragIndex.current !== null) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (dragIndex.current !== null && dragIndex.current !== i) onMove(dragIndex.current, i);
                  dragIndex.current = null;
                }}
                data-testid={`media-item-${i}`}
              >
                <span className={styles.itemIndex} aria-hidden="true">
                  {i + 1}
                </span>
                <div className={styles.thumb}>
                  {item.previewUrl && item.meta.kind === 'image' ? (
                    <img src={item.previewUrl} alt="" />
                  ) : (
                    <span aria-hidden="true">{item.meta.kind === 'video' ? '▶' : '🖼'}</span>
                  )}
                </div>
                <div className={styles.itemBody}>
                  <div className={styles.itemName} title={item.name}>
                    {item.name}
                  </div>
                  <div className="small muted">
                    {item.meta.kind === 'video' ? 'Vídeo' : 'Imagen'} · {formatBytes(item.meta.sizeBytes)}
                    {item.meta.width && item.meta.height ? ` · ${item.meta.width}×${item.meta.height}` : ''}
                    {item.meta.durationSec ? ` · ${Math.round(item.meta.durationSec)} s` : ''}
                  </div>
                  {item.status === 'uploading' && (
                    <div
                      className="progress"
                      role="progressbar"
                      aria-label={`Subiendo ${item.name}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={item.progress}
                      data-testid={`media-progress-${i}`}
                    >
                      <span style={{ width: `${item.progress}%` }} />
                    </div>
                  )}
                  {errors.map((e) => (
                    <div key={e} className="field-error" data-testid={`media-error-${i}`}>
                      {e}
                    </div>
                  ))}
                </div>
                <div className={styles.itemActions}>
                  {multiple && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => onMove(i, i - 1)}
                        disabled={i === 0 || disabled}
                        aria-label={`Mover elemento ${i + 1} antes`}
                        data-testid={`media-up-${i}`}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => onMove(i, i + 1)}
                        disabled={i === items.length - 1 || disabled}
                        aria-label={`Mover elemento ${i + 1} después`}
                        data-testid={`media-down-${i}`}
                      >
                        ↓
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => onRemove(item.key)}
                    disabled={disabled}
                    aria-label={`Quitar elemento ${i + 1}`}
                    data-testid={`media-remove-${i}`}
                  >
                    ✕
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
