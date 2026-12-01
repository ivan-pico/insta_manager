import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useActiveAccount } from '../account/ActiveAccount';
import { errorMessage } from '../api/client';
import { useInstagramPosts, usePostAction, usePosts } from '../api/hooks';
import type { Account, InstagramPost, Post, PostFilters, PostStatus, SourceFilter } from '../api/types';
import { DeleteOnInstagramButton } from '../components/DeleteOnInstagram';
import { IgThumb, InstagramBadge, igCaption, igThumb } from '../components/InstagramPost';
import { captionPreview } from '../components/PostSummary';
import { useToast } from '../components/Toast';
import { ConfirmDialog, EmptyState, ErrorState, LoadingState, PostStatusBadge } from '../components/ui';
import { endOfDayUtc, formatInTz, postDate, startOfDayUtc } from '../lib/dates';
import { EDITABLE_STATUSES, POST_STATUSES, POST_STATUS_LABEL, POST_TYPE_LABEL } from '../lib/labels';
import styles from './PostsPage.module.css';

function PostRow({
  post,
  timezone,
  accountLabel,
  account,
  onDelete,
}: {
  post: Post;
  timezone: string;
  accountLabel?: string;
  account?: Account;
  onDelete: (p: Post) => void;
}) {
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
        {post.deletedOnInstagramAt && (
          <div className="small" style={{ color: 'var(--c-danger)' }} data-testid={`post-deleted-ig-${post.id}`}>
            Borrada de Instagram el {formatInTz(post.deletedOnInstagramAt, timezone)}
          </div>
        )}
      </td>
      {accountLabel !== undefined && (
        <td data-label="Cuenta" data-testid={`post-account-${post.id}`}>
          {accountLabel}
        </td>
      )}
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
          {editable && (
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
          {post.status === 'published' && !post.deletedOnInstagramAt && (
            <DeleteOnInstagramButton
              target={{
                kind: 'posts',
                id: post.id,
                caption: post.caption,
                date: post.publishedAt,
                mediaId: post.mediaIds[0],
              }}
              account={account}
              timezone={timezone}
            />
          )}
          {post.status === 'published' && post.permalink && !post.deletedOnInstagramAt && (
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

function InstagramRow({
  post,
  timezone,
  accountLabel,
  account,
}: {
  post: InstagramPost;
  timezone: string;
  accountLabel?: string;
  account?: Account;
}) {
  return (
    <tr data-testid={`ig-row-${post.id}`} data-source="instagram">
      <td data-label="Estado">
        <PostStatusBadge status="published" /> <InstagramBadge />
      </td>
      <td data-label="Fecha">
        {post.publishedAt ? formatInTz(post.publishedAt, timezone) : <span className="muted">Sin fecha</span>}
        <div className="small muted">Publicada</div>
      </td>
      {accountLabel !== undefined && (
        <td data-label="Cuenta" data-testid={`ig-account-${post.id}`}>
          {accountLabel}
        </td>
      )}
      <td data-label="Tipo">{POST_TYPE_LABEL[post.type]}</td>
      <td data-label="Texto" className={styles.captionCell}>
        <div className="ig-cell">
          <IgThumb post={post} />
          <Link to={`/instagram/${post.id}`} data-testid={`ig-detail-link-${post.id}`}>
            {igCaption(post)}
          </Link>
        </div>
      </td>
      <td data-label="Acciones">
        <div className={`btn-row ${styles.actions}`}>
          {post.permalink && (
            <a
              href={post.permalink}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
              data-testid={`ig-permalink-${post.id}`}
            >
              Ver en Instagram
            </a>
          )}
          <DeleteOnInstagramButton
            target={{
              kind: 'instagram-media',
              id: post.id,
              caption: post.caption,
              date: post.publishedAt,
              thumbnailUrl: igThumb(post),
            }}
            account={account}
            timezone={timezone}
          />
        </div>
      </td>
    </tr>
  );
}

export function PostsPage() {
  const { viewAccountId, isAll, activeAccount, timezone, timezoneFor, accountName, accounts, isLoading } = useActiveAccount();
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const remove = usePostAction('remove');
  const [toDelete, setToDelete] = useState<Post | null>(null);

  const statusParam = params.get('status');
  const status = POST_STATUSES.includes(statusParam as PostStatus) ? (statusParam as PostStatus) : undefined;
  const sourceParam = params.get('source');
  const source: SourceFilter | undefined = sourceParam === 'app' || sourceParam === 'instagram' ? sourceParam : undefined;
  const fromDate = params.get('from') ?? '';
  const toDate = params.get('to') ?? '';

  const filters: PostFilters = {
    accountId: viewAccountId,
    status,
    from: fromDate ? startOfDayUtc(fromDate, timezone) : undefined,
    to: toDate ? endOfDayUtc(toDate, timezone) : undefined,
  };
  const showApp = source !== 'instagram';
  // Las de Instagram siempre están "publicadas": se ocultan si se filtra por otro estado.
  const showInstagram = source !== 'app' && (!status || status === 'published');
  const posts = usePosts(filters, accounts.length > 0 && showApp);
  const igPosts = useInstagramPosts(
    { accountId: filters.accountId, from: filters.from, to: filters.to },
    accounts.length > 0 && showInstagram,
  );

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  type Item = { kind: 'app'; post: Post; date: string } | { kind: 'ig'; post: InstagramPost; date: string };
  const items: Item[] = [
    ...(showApp ? (posts.data ?? []).map((post): Item => ({ kind: 'app', post, date: postDate(post) ?? post.createdAt })) : []),
    ...(showInstagram ? (igPosts.data ?? []).map((post): Item => ({ kind: 'ig', post, date: post.publishedAt ?? '' })) : []),
  ].sort((a, b) => b.date.localeCompare(a.date));
  const pending = (showApp && posts.isPending) || (showInstagram && igPosts.isPending);
  const failedQuery = (showApp && posts.isError ? posts : null) ?? (showInstagram && igPosts.isError ? igPosts : null);
  const hasFilters = Boolean(status || fromDate || toDate || source);
  const notSynced =
    showInstagram && (isAll ? accounts.some((a) => !a.lastSyncAt) : Boolean(activeAccount) && !activeAccount?.lastSyncAt);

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
        <div className="field">
          <label htmlFor="filter-source">Origen</label>
          <select
            id="filter-source"
            className="select"
            value={source ?? ''}
            onChange={(e) => setFilter('source', e.target.value)}
            data-testid="filter-source"
          >
            <option value="">Todas</option>
            <option value="app">Creadas en la app</option>
            <option value="instagram">Instagram</option>
          </select>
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
      ) : pending ? (
        <LoadingState label="Cargando publicaciones…" />
      ) : failedQuery ? (
        <ErrorState error={failedQuery.error} onRetry={() => void failedQuery.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title={hasFilters ? 'Ninguna publicación coincide con los filtros' : 'Aún no hay publicaciones'}>
          {notSynced ? (
            <p data-testid="posts-not-synced">
              Todavía no se han sincronizado las publicaciones de Instagram. Ve a <Link to="/cuentas">Cuentas</Link> y
              pulsa «Sincronizar publicaciones» para traer las que ya tienes en tu perfil.
            </p>
          ) : (
            !hasFilters && <Link to="/publicaciones/nueva">Crea la primera</Link>
          )}
        </EmptyState>
      ) : (
        <div className={`card ${styles.tableCard}`}>
          <table className={`table ${styles.table}`} data-testid="posts-table">
            <caption className="sr-only">{isAll ? 'Publicaciones de todas las cuentas' : 'Publicaciones de la cuenta activa'}</caption>
            <thead>
              <tr>
                <th scope="col">Estado</th>
                <th scope="col">Fecha{isAll ? '' : ` (${timezone})`}</th>
                {isAll && <th scope="col">Cuenta</th>}
                <th scope="col">Tipo</th>
                <th scope="col">Texto</th>
                <th scope="col">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) =>
                it.kind === 'app' ? (
                  <PostRow
                    key={it.post.id}
                    post={it.post}
                    timezone={timezoneFor(it.post.accountId)}
                    accountLabel={isAll ? accountName(it.post.accountId) : undefined}
                    account={accounts.find((a) => a.id === it.post.accountId)}
                    onDelete={setToDelete}
                  />
                ) : (
                  <InstagramRow
                    key={it.post.id}
                    post={it.post}
                    timezone={timezoneFor(it.post.accountId)}
                    accountLabel={isAll ? accountName(it.post.accountId) : undefined}
                    account={accounts.find((a) => a.id === it.post.accountId)}
                  />
                ),
              )}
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
