import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useActiveAccount } from '../account/ActiveAccount';
import { useInstagramPosts, usePosts } from '../api/hooks';
import type { InstagramPost, Post } from '../api/types';
import { IgThumb, InstagramBadge, igCaption } from '../components/InstagramPost';
import { formatInTz } from '../lib/dates';
import { PostSummary } from '../components/PostSummary';
import { AccountStatusBadge, Avatar, EmptyState, ErrorState, LoadingState } from '../components/ui';
import { tokenAlert } from './AccountsPage';
import styles from './DashboardPage.module.css';

const LIMIT = 5;

function Section({ title, testId, children, action }: { title: string; testId: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="card" data-testid={testId} aria-labelledby={`${testId}-title`}>
      <div className={styles.sectionHead}>
        <h2 id={`${testId}-title`}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function InstagramSummary({ post, timezone, accountLabel }: { post: InstagramPost; timezone: string; accountLabel?: string }) {
  return (
    <li
      data-testid={`ig-summary-${post.id}`}
      style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0' }}
    >
      <IgThumb post={post} size={32} />
      <InstagramBadge />
      {accountLabel !== undefined && (
        <strong className="small" data-testid={`account-tag-${post.id}`}>
          {accountLabel}
        </strong>
      )}
      <span className="small muted">{post.publishedAt ? formatInTz(post.publishedAt, timezone) : 'Sin fecha'}</span>
      {post.permalink ? (
        <a href={post.permalink} target="_blank" rel="noreferrer" style={{ flexBasis: '100%' }}>
          {igCaption(post, 80)}
        </a>
      ) : (
        <span style={{ flexBasis: '100%' }}>{igCaption(post, 80)}</span>
      )}
    </li>
  );
}

function PostList({
  posts,
  timezone,
  empty,
  accountName,
  timezoneFor,
}: {
  posts: (Post | InstagramPost)[];
  timezone: string;
  empty: string;
  /** Si se indica (vista «Todas las cuentas»), cada elemento muestra el nombre de su cuenta. */
  accountName?: (accountId: string) => string;
  /** Zona horaria de cada cuenta (en «Todas las cuentas» cada elemento usa la suya). */
  timezoneFor?: (accountId: string) => string;
}) {
  if (posts.length === 0) return <p className="muted small">{empty}</p>;
  return (
    <ul className={styles.postList}>
      {posts.map((p) =>
        p.source === 'instagram' ? (
          <InstagramSummary key={p.id} post={p} timezone={timezoneFor?.(p.accountId) ?? timezone} accountLabel={accountName?.(p.accountId)} />
        ) : (
          <PostSummary key={p.id} post={p} timezone={timezoneFor?.(p.accountId) ?? timezone} accountLabel={accountName?.(p.accountId)} />
        ),
      )}
    </ul>
  );
}

export function DashboardPage() {
  const { accounts, activeAccount, viewAccountId, isAll, timezone, timezoneFor, accountName, isLoading } = useActiveAccount();
  const posts = usePosts({ accountId: viewAccountId }, accounts.length > 0);
  const igPosts = useInstagramPosts({ accountId: viewAccountId }, accounts.length > 0);
  const nameOf = isAll ? accountName : undefined;

  const groups = useMemo(() => {
    const all = posts.data ?? [];
    const nowIso = new Date().toISOString();
    const upcoming = all
      .filter((p) => p.status === 'scheduled' && p.scheduledAt && p.scheduledAt >= nowIso)
      .sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''))
      .slice(0, LIMIT);
    const published = [...all.filter((p) => p.status === 'published'), ...(igPosts.data ?? [])]
      .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
      .slice(0, LIMIT);
    const failed = all
      .filter((p) => p.status === 'failed')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, LIMIT);
    return { upcoming, published, failed };
  }, [posts.data, igPosts.data]);

  if (isLoading) return <LoadingState />;

  if (accounts.length === 0)
    return (
      <>
        <div className="page-header">
          <h1>Panel</h1>
        </div>
        <EmptyState title="Bienvenido a Insta Manager">
          <p>Para empezar, conecta tu cuenta profesional de Instagram.</p>
          <Link to="/cuentas" className="btn btn-primary" data-testid="dashboard-add-account">
            Añadir cuenta
          </Link>
        </EmptyState>
      </>
    );

  return (
    <>
      <div className="page-header">
        <h1>Panel{isAll ? ' · Todas las cuentas' : activeAccount?.username ? ` · @${activeAccount.username}` : ''}</h1>
        <Link to="/publicaciones/nueva" className="btn btn-primary" data-testid="dashboard-new-post">
          Nueva publicación
        </Link>
      </div>
      <div className={styles.grid}>
        {posts.isPending ? (
          <div className={styles.full}>
            <LoadingState label="Cargando publicaciones…" />
          </div>
        ) : posts.isError ? (
          <div className={styles.full}>
            <ErrorState error={posts.error} onRetry={() => void posts.refetch()} />
          </div>
        ) : (
          <>
            <Section
              title="Próximas publicaciones"
              testId="dashboard-upcoming"
              action={<Link to="/calendario" className="small">Ver calendario</Link>}
            >
              <PostList posts={groups.upcoming} timezone={timezone} accountName={nameOf} timezoneFor={isAll ? timezoneFor : undefined} empty="No hay publicaciones programadas." />
            </Section>
            <Section title="Últimas publicadas" testId="dashboard-published">
              <PostList posts={groups.published} timezone={timezone} accountName={nameOf} timezoneFor={isAll ? timezoneFor : undefined} empty="Aún no se ha publicado nada. Si ya tienes publicaciones en Instagram, sincronízalas desde Cuentas." />
            </Section>
            <Section
              title="Errores recientes"
              testId="dashboard-errors"
              action={
                groups.failed.length > 0 ? (
                  <Link to="/publicaciones?status=failed" className="small">
                    Ver todas
                  </Link>
                ) : undefined
              }
            >
              <PostList posts={groups.failed} timezone={timezone} accountName={nameOf} timezoneFor={isAll ? timezoneFor : undefined} empty="Sin errores. ¡Todo en orden!" />
            </Section>
          </>
        )}
        <Section title="Estado de las cuentas" testId="dashboard-accounts">
          <ul className={styles.accountList}>
            {accounts.map((a) => {
              const alert = tokenAlert(a);
              const name = a.username ? `@${a.username}` : a.label;
              return (
                <li key={a.id} className={styles.accountRow} data-testid={`dashboard-account-${a.id}`}>
                  <Avatar src={a.profilePictureUrl} alt={name} size={32} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong>{name}</strong>
                    {a.pausedUntil && new Date(a.pausedUntil) > new Date() && (
                      <div className="small" style={{ color: 'var(--c-warning)' }} data-testid={`dashboard-paused-${a.id}`}>
                        En pausa hasta {formatInTz(a.pausedUntil, a.timezone)}
                      </div>
                    )}
                    {alert && (
                      <div className="small" style={{ color: alert.kind === 'error' ? 'var(--c-danger)' : 'var(--c-warning)' }}>
                        {alert.text}
                      </div>
                    )}
                  </div>
                  <AccountStatusBadge status={a.status} />
                </li>
              );
            })}
          </ul>
          <Link to="/cuentas" className="small">
            Gestionar cuentas
          </Link>
        </Section>
      </div>
    </>
  );
}
