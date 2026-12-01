import { Link } from 'react-router';
import type { Post } from '../api/types';
import { formatInTz, postDate } from '../lib/dates';
import { POST_TYPE_LABEL } from '../lib/labels';
import { PostStatusBadge } from './ui';

export function captionPreview(caption: string, max = 80): string {
  const text = caption.trim().replace(/\s+/g, ' ');
  if (!text) return '(sin texto)';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Elemento compacto de publicación para listas del panel. */
export function PostSummary({ post, timezone, accountLabel }: { post: Post; timezone: string; accountLabel?: string }) {
  const date = postDate(post);
  return (
    <li
      data-testid={`post-summary-${post.id}`}
      style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap', padding: '6px 0' }}
    >
      <PostStatusBadge status={post.status} />
      {accountLabel !== undefined && (
        <strong className="small" data-testid={`account-tag-${post.id}`}>
          {accountLabel}
        </strong>
      )}
      <span className="small muted">{date ? formatInTz(date, timezone) : 'Sin fecha'}</span>
      <span className="small muted">· {POST_TYPE_LABEL[post.type]}</span>
      <Link to={`/publicaciones/${post.id}`} style={{ flexBasis: '100%' }}>
        {captionPreview(post.caption)}
      </Link>
      {post.status === 'published' && post.permalink && (
        <a href={post.permalink} target="_blank" rel="noreferrer" className="small">
          Ver en Instagram
        </a>
      )}
      {post.status === 'failed' && post.lastError && (
        <span className="small" style={{ color: 'var(--c-danger)', flexBasis: '100%' }}>
          {post.lastError}
        </span>
      )}
    </li>
  );
}
