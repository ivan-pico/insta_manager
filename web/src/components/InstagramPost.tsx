import type { InstagramPost } from '../api/types';
import { captionPreview } from './PostSummary';

export function InstagramBadge() {
  return (
    <span className="badge badge-instagram" data-testid="source-badge">
      Instagram
    </span>
  );
}

export function igThumb(post: InstagramPost): string | null {
  return post.thumbnailUrl ?? post.mediaUrl ?? post.children[0]?.thumbnailUrl ?? post.children[0]?.mediaUrl ?? null;
}

/** Miniatura (decorativa: el texto acompañante ya describe la publicación). */
export function IgThumb({ post, size = 40 }: { post: InstagramPost; size?: number }) {
  const src = igThumb(post);
  if (!src) return <span className="ig-thumb" style={{ width: size, height: size }} aria-hidden="true" />;
  return (
    <img
      className="ig-thumb"
      src={src}
      alt=""
      loading="lazy"
      width={size}
      height={size}
      referrerPolicy="no-referrer"
      data-testid={`ig-thumb-${post.id}`}
    />
  );
}

export function igCaption(post: InstagramPost, max = 100): string {
  return captionPreview(post.caption, max);
}
