import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useActiveAccount } from '../account/ActiveAccount';
import { usePosts } from '../api/hooks';
import type { Post } from '../api/types';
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

function PostList({ posts, timezone, empty }: { posts: Post[]; timezone: string; empty: string }) {
  if (posts.length === 0) return <p className="muted small">{empty}</p>;
  return (
    <ul className={styles.postList}>
      {posts.map((p) => (
        <PostSummary key={p.id} post={p} timezone={timezone} />
      ))}
    </ul>
  );
}

export function DashboardPage() {
  const { accounts, activeAccount, activeAccountId, timezone, isLoading } = useActiveAccount();
  const posts = usePosts({ accountId: activeAccountId ?? undefined }, Boolean(activeAccountId));

  const groups = useMemo(() => {
    const all = posts.data ?? [];
    const nowIso = new Date().toISOString();
    const upcoming = all
      .filter((p) => p.status === 'scheduled' && p.scheduledAt && p.scheduledAt >= nowIso)
      .sort((a, b) => (a.scheduledAt ?? '').localeCompare(b.scheduledAt ?? ''))
      .slice(0, LIMIT);
    const published = all
      .filter((p) => p.status === 'published')
      .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
      .slice(0, LIMIT);
    const failed = all
      .filter((p) => p.status === 'failed')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, LIMIT);
    return { upcoming, published, failed };
  }, [posts.data]);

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
        <h1>Panel{activeAccount?.username ? ` · @${activeAccount.username}` : ''}</h1>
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
              <PostList posts={groups.upcoming} timezone={timezone} empty="No hay publicaciones programadas." />
            </Section>
            <Section title="Últimas publicadas" testId="dashboard-published">
              <PostList posts={groups.published} timezone={timezone} empty="Aún no se ha publicado nada." />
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
              <PostList posts={groups.failed} timezone={timezone} empty="Sin errores. ¡Todo en orden!" />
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
