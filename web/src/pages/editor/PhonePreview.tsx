import { useState, type ReactNode } from 'react';
import type { PostType } from '../../api/types';
import { Avatar } from '../../components/ui';
import type { EditorItem } from './types';
import styles from './Editor.module.css';

const TOKEN_RE = /([#@][\p{L}\p{N}_.]+)/gu;

function renderCaption(caption: string): ReactNode[] {
  return caption.split(TOKEN_RE).map((part, i) =>
    part.startsWith('#') || part.startsWith('@') ? (
      <span key={i} className={styles.previewTag}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

function MediaView({ item }: { item: EditorItem | undefined }) {
  if (!item || !item.previewUrl)
    return <div className={styles.previewPlaceholder}>{item ? item.name : 'Añade una imagen o vídeo'}</div>;
  if (item.meta.kind === 'video')
    return <video src={item.previewUrl} className={styles.previewMedia} muted playsInline loop autoPlay aria-label="Vista previa del vídeo" />;
  return <img src={item.previewUrl} alt="Vista previa" className={styles.previewMedia} />;
}

type Props = {
  type: PostType;
  items: EditorItem[];
  caption: string;
  username: string;
  avatarUrl: string | null;
  shareToFeed: boolean;
};

/** Vista previa aproximada de cómo se verá en la app de Instagram. */
export function PhonePreview({ type, items, caption, username, avatarUrl, shareToFeed }: Props) {
  const [index, setIndex] = useState(0);
  const current = Math.min(index, Math.max(0, items.length - 1));
  const vertical = type === 'reel' || type === 'story';

  return (
    <figure className={styles.phone} aria-label="Vista previa en el móvil" data-testid="editor-preview">
      <div className={styles.phoneScreen}>
        {!vertical && (
          <div className={styles.previewHeader}>
            <Avatar src={avatarUrl} alt={`@${username}`} size={28} />
            <strong>{username}</strong>
          </div>
        )}
        <div className={`${styles.previewFrame} ${vertical ? styles.previewVertical : ''}`}>
          <MediaView item={items[current]} />
          {vertical && (
            <div className={styles.previewOverlay}>
              <div className={styles.previewHeader}>
                <Avatar src={avatarUrl} alt={`@${username}`} size={24} />
                <strong>{username}</strong>
              </div>
              {type === 'reel' && caption && <p className={styles.previewReelCaption}>{renderCaption(caption)}</p>}
            </div>
          )}
          {type === 'carousel' && items.length > 1 && (
            <>
              <button
                type="button"
                className={`${styles.carouselNav} ${styles.carouselPrev}`}
                onClick={() => setIndex(Math.max(0, current - 1))}
                disabled={current === 0}
                aria-label="Elemento anterior"
              >
                ‹
              </button>
              <button
                type="button"
                className={`${styles.carouselNav} ${styles.carouselNext}`}
                onClick={() => setIndex(Math.min(items.length - 1, current + 1))}
                disabled={current === items.length - 1}
                aria-label="Elemento siguiente"
              >
                ›
              </button>
              <span className={styles.carouselCount}>
                {current + 1}/{items.length}
              </span>
            </>
          )}
        </div>
        {type === 'carousel' && items.length > 1 && (
          <div className={styles.dots} aria-hidden="true">
            {items.map((it, i) => (
              <span key={it.key} className={i === current ? styles.dotActive : styles.dot} />
            ))}
          </div>
        )}
        {(type === 'image' || type === 'carousel') && (
          <figcaption className={styles.previewCaption}>
            <strong>{username}</strong> {caption ? renderCaption(caption) : <span className="muted">Sin texto</span>}
          </figcaption>
        )}
        {type === 'reel' && (
          <p className="small muted" style={{ padding: '6px 10px', margin: 0 }}>
            {shareToFeed ? 'También aparecerá en el feed.' : 'Solo en la pestaña de reels.'}
          </p>
        )}
        {type === 'story' && (
          <p className="small muted" style={{ padding: '6px 10px', margin: 0 }}>
            Las stories no muestran el texto; desaparecen a las 24 h.
          </p>
        )}
      </div>
    </figure>
  );
}
