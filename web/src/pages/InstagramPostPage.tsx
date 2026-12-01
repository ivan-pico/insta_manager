import { Link, useNavigate, useParams } from 'react-router';
import { useActiveAccount } from '../account/ActiveAccount';
import { useInstagramPost } from '../api/hooks';
import { CommentsPanel } from '../components/CommentsPanel';
import { DeleteOnInstagramButton, DeleteUnsupportedNote } from '../components/DeleteOnInstagram';
import { InstagramBadge, igThumb } from '../components/InstagramPost';
import { ErrorState, LoadingState } from '../components/ui';
import { formatInTz } from '../lib/dates';
import { POST_TYPE_LABEL } from '../lib/labels';

/** Detalle de una publicación que ya existía en Instagram (sincronizada): datos, borrado y comentarios. */
export function InstagramPostPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { accounts, timezoneFor, accountName } = useActiveAccount();
  const query = useInstagramPost(id);

  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const post = query.data;
  const account = accounts.find((a) => a.id === post.accountId);
  const timezone = timezoneFor(post.accountId);
  const thumb = igThumb(post);

  return (
    <>
      <div className="page-header">
        <h1>Publicación de Instagram</h1>
        <InstagramBadge />
      </div>
      <div className="card" data-testid="ig-detail">
        <p className="small muted" style={{ margin: 0 }}>
          {POST_TYPE_LABEL[post.type]} · {accountName(post.accountId)}
          {post.publishedAt ? ` · ${formatInTz(post.publishedAt, timezone)}` : ''}
          {post.likeCount != null ? ` · ♥ ${post.likeCount}` : ''}
          {post.commentsCount != null ? ` · ${post.commentsCount} comentarios` : ''}
        </p>
        {thumb && (
          <img
            src={thumb}
            alt=""
            style={{ maxWidth: 320, width: '100%', borderRadius: 8, margin: '8px 0' }}
            referrerPolicy="no-referrer"
            data-testid="ig-detail-image"
          />
        )}
        <p style={{ whiteSpace: 'pre-wrap' }} data-testid="ig-detail-caption">
          {post.caption || <span className="muted">(sin texto)</span>}
        </p>
        <div className="btn-row">
          {post.permalink && (
            <a href={post.permalink} target="_blank" rel="noreferrer" className="btn btn-sm" data-testid="ig-detail-permalink">
              Ver en Instagram
            </a>
          )}
          <DeleteOnInstagramButton
            target={{ kind: 'instagram-media', id: post.id, caption: post.caption, date: post.publishedAt, thumbnailUrl: thumb }}
            account={account}
            timezone={timezone}
            onDeleted={() => navigate('/publicaciones', { replace: true })}
          />
          <Link to="/publicaciones" className="btn btn-sm">
            Volver
          </Link>
        </div>
        <DeleteUnsupportedNote account={account} />
      </div>
      <CommentsPanel source={{ kind: 'instagram-media', id: post.id }} timezone={timezone} />
    </>
  );
}
