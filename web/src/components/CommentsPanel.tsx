import { useState } from 'react';
import { errorMessage } from '../api/client';
import { useCommentAction, useComments } from '../api/hooks';
import type { CommentSource, IgComment } from '../api/types';
import { formatInTz } from '../lib/dates';
import { useToast } from './Toast';
import { ConfirmDialog, ErrorState, LoadingState } from './ui';

type Actions = ReturnType<typeof useCommentAction>;

function CommentItem({
  comment,
  timezone,
  actions,
  isReply,
  onDelete,
}: {
  comment: IgComment;
  timezone: string;
  actions: Actions;
  isReply?: boolean;
  onDelete: (c: IgComment) => void;
}) {
  const toast = useToast();
  const [replying, setReplying] = useState(false);
  const [text, setText] = useState('');

  const send = async () => {
    try {
      await actions.reply.mutateAsync({ commentId: comment.id, message: text });
      toast.success('Respuesta enviada.');
      setText('');
      setReplying(false);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  const toggleHidden = async () => {
    try {
      await actions.setHidden.mutateAsync({ commentId: comment.id, hidden: !comment.hidden });
      toast.success(comment.hidden ? 'Comentario visible de nuevo.' : 'Comentario oculto.');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <li
      style={{ padding: '8px 0', borderTop: '1px solid var(--c-border, #e5e7eb)' }}
      data-testid={`comment-${comment.id}`}
      data-hidden={comment.hidden}
    >
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <strong data-testid={`comment-user-${comment.id}`}>{comment.username ? `@${comment.username}` : 'Usuario'}</strong>
        {comment.timestamp && <span className="small muted">{formatInTz(comment.timestamp, timezone)}</span>}
        {comment.likeCount ? <span className="small muted">♥ {comment.likeCount}</span> : null}
        {comment.hidden && (
          <span className="badge badge-neutral" data-testid={`comment-hidden-${comment.id}`}>
            Oculto
          </span>
        )}
      </div>
      <p style={{ margin: '4px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }} data-testid={`comment-text-${comment.id}`}>
        {comment.text}
      </p>
      <div className="btn-row">
        {!isReply && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setReplying((r) => !r)}
            data-testid={`comment-reply-btn-${comment.id}`}
          >
            Responder
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void toggleHidden()}
          disabled={actions.setHidden.isPending}
          data-testid={`comment-hide-${comment.id}`}
        >
          {comment.hidden ? 'Mostrar' : 'Ocultar'}
        </button>
        <button
          type="button"
          className="btn btn-sm btn-danger"
          onClick={() => onDelete(comment)}
          data-testid={`comment-delete-${comment.id}`}
        >
          Borrar
        </button>
      </div>
      {replying && (
        <form
          style={{ marginTop: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) void send();
          }}
          data-testid={`comment-reply-form-${comment.id}`}
        >
          <label className="sr-only" htmlFor={`reply-${comment.id}`}>
            Respuesta a {comment.username ?? 'el comentario'}
          </label>
          <textarea
            id={`reply-${comment.id}`}
            className="textarea"
            rows={2}
            maxLength={2200}
            value={text}
            onChange={(e) => setText(e.target.value)}
            data-testid={`comment-reply-input-${comment.id}`}
          />
          <div className="btn-row" style={{ marginTop: 6 }}>
            <button
              type="submit"
              className="btn btn-sm btn-primary"
              disabled={!text.trim() || actions.reply.isPending}
              data-testid={`comment-reply-send-${comment.id}`}
            >
              {actions.reply.isPending ? 'Enviando…' : 'Enviar respuesta'}
            </button>
          </div>
        </form>
      )}
      {comment.replies.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '4px 0 0 20px', padding: 0 }} data-testid={`comment-replies-${comment.id}`}>
          {comment.replies.map((r) => (
            <CommentItem key={r.id} comment={r} timezone={timezone} actions={actions} isReply onDelete={onDelete} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Panel de comentarios de una publicación publicada: lista, responder, ocultar o mostrar y borrar. */
export function CommentsPanel({ source, timezone }: { source: CommentSource; timezone: string }) {
  const toast = useToast();
  const query = useComments(source);
  const actions = useCommentAction(source);
  const [toDelete, setToDelete] = useState<IgComment | null>(null);

  const comments = query.data?.pages.flatMap((p) => p.comments) ?? [];

  return (
    <section className="card" aria-labelledby="comments-title" data-testid="comments-panel">
      <h2 id="comments-title">Comentarios</h2>
      {query.isPending ? (
        <LoadingState label="Cargando comentarios…" />
      ) : query.isError ? (
        <div data-testid="comments-error">
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </div>
      ) : comments.length === 0 ? (
        <p className="muted" data-testid="comments-empty">
          Todavía no hay comentarios.
        </p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }} data-testid="comments-list">
          {comments.map((c) => (
            <CommentItem key={c.id} comment={c} timezone={timezone} actions={actions} onDelete={setToDelete} />
          ))}
        </ul>
      )}
      {query.hasNextPage && (
        <button
          type="button"
          className="btn btn-sm"
          style={{ marginTop: 8 }}
          onClick={() => void query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
          data-testid="comments-more"
        >
          {query.isFetchingNextPage ? 'Cargando…' : 'Cargar más comentarios'}
        </button>
      )}
      <ConfirmDialog
        open={toDelete !== null}
        title="¿Borrar el comentario?"
        confirmLabel="Borrar comentario"
        danger
        busy={actions.remove.isPending}
        testId="comment-delete-dialog"
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await actions.remove.mutateAsync(toDelete.id);
            toast.success('Comentario borrado.');
          } catch (err) {
            toast.error(errorMessage(err));
          }
          setToDelete(null);
        }}
      >
        <p>
          Se borrará de Instagram el comentario{toDelete?.username ? ` de @${toDelete.username}` : ''}
          {toDelete && toDelete.replies.length > 0 ? ' y sus respuestas' : ''}. No se puede deshacer.
        </p>
        {toDelete && <blockquote className="muted">{toDelete.text}</blockquote>}
      </ConfirmDialog>
    </section>
  );
}
