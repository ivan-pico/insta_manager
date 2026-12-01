import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { AccountStatus, PostStatus } from '../api/types';
import { ACCOUNT_STATUS_LABEL, POST_STATUS_LABEL } from '../lib/labels';
import { errorMessage } from '../api/client';

export function Spinner({ label = 'Cargando…' }: { label?: string }) {
  return (
    <span role="status" aria-live="polite" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <span className="spinner" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function LoadingState({ label = 'Cargando…' }: { label?: string }) {
  return (
    <div className="state" data-testid="state-loading">
      <span className="spinner" aria-hidden="true" />
      <span role="status">{label}</span>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state" data-testid="state-empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="alert alert-error" role="alert" data-testid="state-error">
      <p style={{ margin: 0 }}>{errorMessage(error)}</p>
      {onRetry && (
        <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={onRetry}>
          Reintentar
        </button>
      )}
    </div>
  );
}

export function PostStatusBadge({ status }: { status: PostStatus }) {
  return (
    <span className={`badge badge-${status}`} data-testid="post-status" data-status={status}>
      {POST_STATUS_LABEL[status]}
    </span>
  );
}

export function AccountStatusBadge({ status }: { status: AccountStatus }) {
  const cls = status === 'ok' ? 'ok' : status === 'error' ? 'error' : status === 'token_expiring' ? 'warning' : 'neutral';
  return (
    <span className={`badge badge-${cls}`} data-testid="account-status" data-status={status}>
      {ACCOUNT_STATUS_LABEL[status]}
    </span>
  );
}

type FieldProps = {
  label: string;
  htmlFor: string;
  help?: ReactNode;
  error?: string | undefined;
  children: ReactNode;
};

/** Contenedor de campo con etiqueta, ayuda y error accesibles (ids: `<id>-help`, `<id>-error`). */
export function Field({ label, htmlFor, help, error, children }: FieldProps) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {help && (
        <span className="field-help" id={`${htmlFor}-help`}>
          {help}
        </span>
      )}
      {error && (
        <span className="field-error" id={`${htmlFor}-error`} role="alert" data-testid={`error-${htmlFor}`}>
          {error}
        </span>
      )}
    </div>
  );
}

/** Atributos ARIA para un input asociado a <Field>. */
export function describedBy(id: string, opts: { help?: boolean; error?: string | undefined }) {
  const ids = [opts.help ? `${id}-help` : null, opts.error ? `${id}-error` : null].filter(Boolean).join(' ');
  return {
    id,
    'aria-invalid': opts.error ? (true as const) : undefined,
    'aria-describedby': ids || undefined,
  };
}

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  /** Deshabilita el botón de confirmar (p. ej. hasta escribir una palabra de seguridad). */
  acceptDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  testId?: string;
};

export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancelar',
  danger,
  busy,
  acceptDisabled,
  onConfirm,
  onCancel,
  testId = 'confirm-dialog',
}: ConfirmDialogProps) {
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<Element | null>(null);
  // `onCancel` suele cambiar en cada render: se guarda en una ref para que el efecto (y el foco en «Cancelar»)
  // solo se ejecute al abrir el diálogo y no le quite el foco a los campos de texto del contenido.
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  });

  useEffect(() => {
    if (!open) return;
    previousFocus.current = document.activeElement;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancelRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (previousFocus.current instanceof HTMLElement) previousFocus.current.focus();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid={testId}>
        <h2 id={titleId}>{title}</h2>
        {children}
        <div className="btn-row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
          <button ref={cancelRef} type="button" className="btn" onClick={onCancel} data-testid="confirm-cancel">
            {cancelLabel}
          </button>
          <button
            type="button"
            className={danger ? 'btn btn-danger-solid' : 'btn btn-primary'}
            onClick={onConfirm}
            disabled={busy || acceptDisabled}
            data-testid="confirm-accept"
          >
            {busy ? 'Procesando…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Avatar({ src, alt, size = 40 }: { src: string | null; alt: string; size?: number }) {
  const style = { width: size, height: size, borderRadius: '50%', objectFit: 'cover' as const, flexShrink: 0 };
  if (src) return <img src={src} alt={alt} style={style} />;
  const initial = alt.replace('@', '').charAt(0).toUpperCase() || '?';
  return (
    <span
      aria-hidden="true"
      style={{
        ...style,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--c-primary-soft)',
        color: 'var(--c-primary)',
        fontWeight: 700,
      }}
    >
      {initial}
    </span>
  );
}
