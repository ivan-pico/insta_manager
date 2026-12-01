import { differenceInCalendarDays } from 'date-fns';
import { useState } from 'react';
import { errorMessage } from '../api/client';
import { useAccountAction, useAccountUsage, useAccounts, usePublishingLimit, useSyncMedia } from '../api/hooks';
import type { Account } from '../api/types';
import { useToast } from '../components/Toast';
import {
  AccountStatusBadge,
  Avatar,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../components/ui';
import { formatInTz } from '../lib/dates';
import { formatBytes, formatNumber } from '../lib/labels';
import { AccountForm } from './accounts/AccountForm';
import styles from './AccountsPage.module.css';

const EXPIRY_WARNING_DAYS = 7;

/** Aviso sobre el estado del token. Si `tokenExpiresAt` es null (p. ej. Facebook Login) no hay aviso de caducidad. */
export function tokenAlert(account: Account, now = new Date()): { kind: 'error' | 'warning'; text: string } | null {
  if (account.status === 'error')
    return { kind: 'error', text: account.lastError ?? 'La conexión con Instagram ha fallado. Prueba la conexión.' };
  if (!account.tokenExpiresAt) return null;
  const days = differenceInCalendarDays(new Date(account.tokenExpiresAt), now);
  const when = formatInTz(account.tokenExpiresAt, account.timezone, "d 'de' MMMM yyyy");
  if (days < 0) return { kind: 'error', text: `El token caducó el ${when}. Renuévalo o introduce uno nuevo.` };
  if (account.status === 'token_expiring' || days <= EXPIRY_WARNING_DAYS)
    return {
      kind: 'warning',
      text: `El token caduca ${days === 0 ? 'hoy' : `en ${days} ${days === 1 ? 'día' : 'días'}`} (${when}). Renuévalo.`,
    };
  return null;
}

function Quota({ account }: { account: Account }) {
  const q = usePublishingLimit(account.id, account.hasAccessToken);
  if (!account.hasAccessToken) return null;
  if (q.isPending) return <p className="small muted">Consultando cuota…</p>;
  if (q.isError) return <p className="small muted">Cuota no disponible.</p>;
  const { quotaUsage, quotaTotal } = q.data;
  const pct = quotaTotal > 0 ? Math.min(100, Math.round((quotaUsage / quotaTotal) * 100)) : 0;
  return (
    <div className={styles.quota} data-testid={`account-quota-${account.id}`}>
      <span className="small">
        Cuota: <strong>{quotaUsage}/{quotaTotal}</strong> publicaciones en 24 h
      </span>
      <div
        className="progress"
        role="progressbar"
        aria-label="Uso de la cuota de publicación"
        aria-valuemin={0}
        aria-valuemax={quotaTotal}
        aria-valuenow={quotaUsage}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Qué se borra junto con la cuenta (publicaciones pendientes y medios), consultado al abrir el diálogo. */
function DeleteUsage({ account, open }: { account: Account; open: boolean }) {
  const usage = useAccountUsage(account.id, open);
  if (usage.isPending) return <p className="small muted">Comprobando qué se borrará…</p>;
  if (usage.isError) return <p className="small muted">No se pudo comprobar qué contiene la cuenta.</p>;
  const u = usage.data;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return (
    <div data-testid={`account-delete-usage-${account.id}`}>
      <p>
        <strong data-testid={`account-usage-pending-${account.id}`}>
          {plural(u.pendingPosts, 'publicación pendiente', 'publicaciones pendientes')}
        </strong>{' '}
        (borradores, programadas o fallidas) se borrarán sin poder recuperarse
        {u.publishedPosts > 0 ? `, igual que el historial de ${plural(u.publishedPosts, 'publicación ya publicada', 'publicaciones ya publicadas')}` : ''}.
      </p>
      <p>
        También se borrarán{' '}
        <strong data-testid={`account-usage-media-${account.id}`}>
          {plural(u.mediaCount, 'medio', 'medios')} ({formatBytes(u.mediaSizeBytes)})
        </strong>{' '}
        subidos para esta cuenta.
      </p>
    </div>
  );
}

function isPaused(account: Account, now = new Date()): boolean {
  return Boolean(account.pausedUntil) && new Date(account.pausedUntil as string) > now;
}

function AccountCard({ account, onEdit }: { account: Account; onEdit: () => void }) {
  const toast = useToast();
  const verify = useAccountAction('verify');
  const refresh = useAccountAction('refreshToken');
  const remove = useAccountAction('remove');
  const sync = useSyncMedia();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const alert = tokenAlert(account);
  const name = account.username ? `@${account.username}` : account.label;
  // Solo Instagram Login renueva tokens desde la API (aunque aún no se conozca su caducidad:
  // el servidor la fija al renovar). Con Facebook Login el token no se renueva desde aquí.
  const canRefresh = account.apiMode === 'instagram_login' && account.hasAccessToken;

  const run = async (action: typeof verify, ok: string) => {
    try {
      await action.mutateAsync(account.id);
      toast.success(ok);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const runSync = async () => {
    try {
      const { sync: res } = await sync.mutateAsync(account.id);
      if (res.stopped === 'rate_limited') toast.error('Instagram ha limitado las peticiones; se reintentará más tarde.');
      else toast.success(`Sincronizado: ${res.created} nuevas, ${res.updated} actualizadas.`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <li className={`card ${styles.accountCard}`} data-testid={`account-card-${account.id}`}>
      <div className={styles.accountHead}>
        <Avatar src={account.profilePictureUrl} alt={name} size={56} />
        <div className={styles.accountInfo}>
          <h2 className={styles.accountName}>{name}</h2>
          <p className="small muted" style={{ margin: 0 }}>
            {account.label} · {formatNumber(account.followersCount)} seguidores · {account.timezone}
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            {account.apiMode === 'facebook_login' ? 'Facebook / Unified Login' : 'Instagram Login'}
            {account.tokenExpiresAt
              ? ` · token hasta ${formatInTz(account.tokenExpiresAt, account.timezone, 'd MMM yyyy')}`
              : account.hasAccessToken
                ? account.apiMode === 'instagram_login'
                  ? ' · caducidad del token desconocida (renuévalo para fijarla)'
                  : ' · token sin caducidad'
                : ''}
          </p>
        </div>
        <AccountStatusBadge status={account.status} />
      </div>
      {alert && (
        <div className={`alert alert-${alert.kind}`} role="alert" data-testid={`account-alert-${account.id}`}>
          {alert.text}
        </div>
      )}
      {isPaused(account) && (
        <div className="alert alert-warning" role="status" data-testid={`account-paused-${account.id}`}>
          Publicación en pausa hasta {formatInTz(account.pausedUntil as string, account.timezone)}
          {account.pauseReason ? `: ${account.pauseReason}` : ''}. Las publicaciones programadas se reanudarán solas.
        </div>
      )}
      {account.status === 'unverified' && (
        <p className="small muted">Aún no se ha comprobado la conexión. Pulsa «Probar conexión».</p>
      )}
      <Quota account={account} />
      {account.hasAccessToken && (
        <div className="small" data-testid={`account-sync-${account.id}`}>
          <p className="muted" style={{ margin: '4px 0' }}>
            {account.lastSyncAt
              ? `Publicaciones de Instagram sincronizadas: ${formatInTz(account.lastSyncAt, account.timezone)}`
              : 'Las publicaciones que ya tienes en Instagram aún no se han sincronizado.'}
          </p>
          {account.lastSyncError && (
            <p role="alert" style={{ margin: '4px 0', color: 'var(--c-danger)' }} data-testid={`account-sync-error-${account.id}`}>
              Error de sincronización: {account.lastSyncError}
            </p>
          )}
        </div>
      )}
      <div className="btn-row">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => run(verify, 'Conexión correcta.')}
          disabled={verify.isPending}
          data-testid={`account-verify-${account.id}`}
        >
          {verify.isPending ? 'Probando…' : 'Probar conexión'}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void runSync()}
          disabled={!account.hasAccessToken || sync.isPending}
          data-testid={`account-sync-btn-${account.id}`}
        >
          {sync.isPending ? 'Sincronizando…' : 'Sincronizar publicaciones'}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => run(refresh, 'Token renovado.')}
          disabled={!canRefresh || refresh.isPending}
          title={canRefresh ? undefined : 'Con Facebook Login el token no se renueva desde aquí.'}
          data-testid={`account-refresh-${account.id}`}
        >
          {refresh.isPending ? 'Renovando…' : 'Renovar token'}
        </button>
        <button type="button" className="btn btn-sm" onClick={onEdit} data-testid={`account-edit-${account.id}`}>
          Editar
        </button>
        <button
          type="button"
          className="btn btn-sm btn-danger"
          onClick={() => setConfirmDelete(true)}
          data-testid={`account-delete-${account.id}`}
        >
          Eliminar
        </button>
      </div>
      {!canRefresh && account.hasAccessToken && (
        <p className="small muted" style={{ margin: '8px 0 0' }}>
          Con Facebook Login el token no se renueva desde aquí: si caduca, genera uno nuevo y edita la cuenta.
        </p>
      )}
      <ConfirmDialog
        open={confirmDelete}
        title="¿Eliminar la cuenta?"
        confirmLabel="Eliminar"
        danger
        busy={remove.isPending}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          await run(remove, 'Cuenta eliminada.');
          setConfirmDelete(false);
        }}
      >
        <p>Se eliminará «{account.label}» de Insta Manager. No afecta a la cuenta de Instagram.</p>
        <DeleteUsage account={account} open={confirmDelete} />
      </ConfirmDialog>
    </li>
  );
}

export function AccountsPage() {
  const accounts = useAccounts();
  const [editing, setEditing] = useState<Account | 'new' | null>(null);

  return (
    <>
      <div className="page-header">
        <h1>Cuentas de Instagram</h1>
        {editing === null && (
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')} data-testid="account-add">
            Añadir cuenta
          </button>
        )}
      </div>

      {editing !== null && (
        <div style={{ marginBottom: '1.5rem' }}>
          <AccountForm
            key={editing === 'new' ? 'new' : editing.id}
            account={editing === 'new' ? null : editing}
            onDone={() => setEditing(null)}
            onCancel={() => setEditing(null)}
          />
        </div>
      )}

      {accounts.isPending ? (
        <LoadingState label="Cargando cuentas…" />
      ) : accounts.isError ? (
        <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />
      ) : accounts.data.length === 0 ? (
        editing === null && (
          <EmptyState title="Todavía no has conectado ninguna cuenta">
            <p>Añade tu cuenta profesional de Instagram para empezar a programar publicaciones.</p>
          </EmptyState>
        )
      ) : (
        <ul className={styles.list} data-testid="account-list">
          {accounts.data.map((a) => (
            <AccountCard key={a.id} account={a} onEdit={() => setEditing(a)} />
          ))}
        </ul>
      )}
    </>
  );
}
