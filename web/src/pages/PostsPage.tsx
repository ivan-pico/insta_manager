import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useActiveAccount } from '../account/ActiveAccount';
import { errorMessage } from '../api/client';
import { usePostAction, usePosts } from '../api/hooks';
import type { Post, PostFilters, PostStatus } from '../api/types';
import { captionPreview } from '../components/PostSummary';
import { useToast } from '../components/Toast';
import { ConfirmDialog, EmptyState, ErrorState, LoadingState, PostStatusBadge } from '../components/ui';
import { endOfDayUtc, formatInTz, postDate, startOfDayUtc } from '../lib/dates';
import { EDITABLE_STATUSES, POST_STATUSES, POST_STATUS_LABEL, POST_TYPE_LABEL } from '../lib/labels';
import styles from './PostsPage.module.css';

function PostRow({ post, timezone, onDelete }: { post: Post; timezone: string; onDelete: (p: Post) => void }) {
  const toast = useToast();
  const cancel = usePostAction('cancel');
  const retry = usePostAction('retry');
  const date = postDate(post);
  const editable = EDITABLE_STATUSES.includes(post.status);

  const run = async (action: typeof cancel, ok: string) => {
    try {
      await action.mutateAsync(post.id);
      toast.success(ok);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <tr data-testid={`post-row-${post.id}`} data-status={post.status}>
      <td data-label="Estado">
        <PostStatusBadge status={post.status} />
      </td>
      <td data-label="Fecha">
        {date ? formatInTz(date, timezone) : <span className="muted">Sin fecha</span>}
        {post.status === 'published' && <div className="small muted">Publicada</div>}
      </td>
      <td data-label="Tipo">{POST_TYPE_LABEL[post.type]}</td>
      <td data-label="Texto" className={styles.captionCell}>
        <Link to={`/publicaciones/${post.id}`}>{captionPreview(post.caption, 100)}</Link>
        {post.status === 'failed' && post.lastError && (
          <div className={styles.lastError} data-testid={`post-error-${post.id}`}>
            <strong>Error:</strong> {post.lastError}
            {post.attempts > 0 && <span className="muted"> ({post.attempts} intentos)</span>}
          </div>
        )}
      </td>
      <td data-label="Acciones">
        <div className={`btn-row ${styles.actions}`}>
          {editable ? (
            <Link to={`/publicaciones/${post.id}`} className="btn btn-sm" data-testid={`post-edit-${post.id}`}>
              Editar
            </Link>
          ) : (
            <Link to={`/publicaciones/${post.id}`} className="btn btn-sm" data-testid={`post-view-${post.id}`}>
              Ver
            </Link>
          )}
          {post.status === 'scheduled' && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => run(cancel, 'Publicación cancelada.')}
              disabled={cancel.isPending}
              data-testid={`post-cancel-${post.id}`}
            >
              Cancelar
            </button>
          )}
          {post.status === 'failed' && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => run(retry, 'Reintentando la publicación…')}
              disabled={retry.isPending}
              data-testid={`post-retry-${post.id}`}
            >
              Reintentar
            </button>
          )}
          {post.status === 'published' && post.permalink && (
            <a
              href={post.permalink}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
              data-testid={`post-permalink-${post.id}`}
            >
              Ver en Instagram
            </a>
          )}
          {post.status !== 'publishing' && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => onDelete(post)}
              data-testid={`post-delete-${post.id}`}
            >
              Eliminar
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

export function PostsPage() {
  const { activeAccountId, timezone, accounts, isLoading } = useActiveAccount();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const remove = usePostAction('remove');
  const [toDelete, setToDelete] = useState<Post | null>(null);

  const statusParam = params.get('status');
  const status = POST_STATUSES.includes(statusParam as PostStatus) ? (statusParam as PostStatus) : undefined;
  const fromDate = params.get('from') ?? '';
  const toDate = params.get('to') ?? '';

  const filters: PostFilters = {
    accountId: activeAccountId ?? undefined,
    status,
    from: fromDate ? startOfDayUtc(fromDate, timezone) : undefined,
    to: toDate ? endOfDayUtc(toDate, timezone) : undefined,
  };
  const posts = usePosts(filters, Boolean(activeAccountId));

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const sorted = [...(posts.data ?? [])].sort((a, b) =>
    (postDate(b) ?? b.createdAt).localeCompare(postDate(a) ?? a.createdAt),
  );
  const hasFilters = Boolean(status || fromDate || toDate);

  return (
    <>
      <div className="page-header">
        <h1>Publicaciones</h1>
        <Link to="/publicaciones/nueva" className="btn btn-primary">
          Nueva publicación
        </Link>
      </div>

      <form className={`card ${styles.filters}`} onSubmit={(e) => e.preventDefault()} data-testid="posts-filters" role="search">
        <div className="field">
          <label htmlFor="filter-status">Estado</label>
          <select
            id="filter-status"
            className="select"
            value={status ?? ''}
            onChange={(e) => setFilter('status', e.target.value)}
            data-testid="filter-status"
          >
            <option value="">Todos</option>
            {POST_STATUSES.map((s) => (
              <option key={s} value={s}>
                {POST_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="filter-from">Desde</label>
          <input
            id="filter-from"
            type="date"
            className="input"
            value={fromDate}
            max={toDate || undefined}
            onChange={(e) => setFilter('from', e.target.value)}
            data-testid="filter-from"
          />
        </div>
        <div className="field">
          <label htmlFor="filter-to">Hasta</label>
          <input
            id="filter-to"
            type="date"
            className="input"
            value={toDate}
            min={fromDate || undefined}
            onChange={(e) => setFilter('to', e.target.value)}
            data-testid="filter-to"
          />
        </div>
        {hasFilters && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => setParams(new URLSearchParams(), { replace: true })}
            data-testid="filter-clear"
          >
            Quitar filtros
          </button>
        )}
      </form>

      {isLoading ? (
        <LoadingState />
      ) : accounts.length === 0 ? (
        <EmptyState title="No hay cuentas">
          <Link to="/cuentas">Añade una cuenta de Instagram</Link> para crear publicaciones.
        </EmptyState>
      ) : posts.isPending ? (
        <LoadingState label="Cargando publicaciones…" />
      ) : posts.isError ? (
        <ErrorState error={posts.error} onRetry={() => void posts.refetch()} />
      ) : sorted.length === 0 ? (
        <EmptyState title={hasFilters ? 'Ninguna publicación coincide con los filtros' : 'Aún no hay publicaciones'}>
          {!hasFilters && <Link to="/publicaciones/nueva">Crea la primera</Link>}
        </EmptyState>
      ) : (
        <div className={`card ${styles.tableCard}`}>
          <table className={`table ${styles.table}`} data-testid="posts-table">
            <caption className="sr-only">Publicaciones de la cuenta activa</caption>
            <thead>
              <tr>
                <th scope="col">Estado</th>
                <th scope="col">Fecha ({timezone})</th>
                <th scope="col">Tipo</th>
                <th scope="col">Texto</th>
                <th scope="col">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((p) => (
                <PostRow key={p.id} post={p} timezone={timezone} onDelete={setToDelete} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={toDelete !== null}
        title="¿Eliminar la publicación?"
        confirmLabel="Eliminar"
        danger
        busy={remove.isPending}
        onCancel={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          try {
            await remove.mutateAsync(toDelete.id);
            toast.success('Publicación eliminada.');
          } catch (err) {
            toast.error(errorMessage(err));
          }
          setToDelete(null);
        }}
      >
        <p>
          {toDelete?.status === 'published'
            ? 'Se eliminará de Insta Manager, pero seguirá publicada en Instagram.'
            : 'Esta acción no se puede deshacer.'}
        </p>
      </ConfirmDialog>
    </>
  );
}
