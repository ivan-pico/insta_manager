import { useState } from 'react';
import { errorMessage } from '../api/client';
import { useDeleteOnInstagram, useMedia } from '../api/hooks';
import type { Account } from '../api/types';
import { formatInTz } from '../lib/dates';
import { useToast } from './Toast';
import { ConfirmDialog } from './ui';
import { captionPreview } from './PostSummary';

/** Palabra que hay que escribir para confirmar el borrado (el servidor la exige también en el cuerpo). */
export const CONFIRM_WORD = 'BORRAR';

/** Solo las cuentas con Facebook Login pueden borrar publicaciones (la API de Instagram Login no lo permite). */
export const canDeleteOnInstagram = (account: Pick<Account, 'apiMode'> | undefined): boolean =>
  account?.apiMode === 'facebook_login';

export type DeleteTarget = {
  /** `instagram-media`: publicación sincronizada; `posts`: creada en la app. */
  kind: 'instagram-media' | 'posts';
  id: string;
  caption: string;
  /** Fecha de publicación (ISO). */
  date: string | null;
  /** Miniatura directa (publicaciones sincronizadas). */
  thumbnailUrl?: string | null;
  /** Primer medio de la app, para obtener la miniatura de los posts creados en la app. */
  mediaId?: string;
};

type Props = {
  target: DeleteTarget;
  account: Account | undefined;
  timezone: string;
  /** Texto del botón de apertura. */
  label?: string;
  onDeleted?: () => void;
};

/** Botón «Borrar de Instagram» + diálogo de confirmación fuerte (hay que escribir BORRAR). */
export function DeleteOnInstagramButton({ target, account, timezone, label = 'Borrar de Instagram', onDeleted }: Props) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const remove = useDeleteOnInstagram();
  const media = useMedia(target.mediaId, open && !target.thumbnailUrl);

  if (!canDeleteOnInstagram(account)) return null;

  const thumb = target.thumbnailUrl ?? media.data?.url ?? null;
  const close = () => {
    setOpen(false);
    setTyped('');
    setError(null);
  };
  const confirm = async () => {
    setError(null);
    try {
      const res = await remove.mutateAsync({ kind: target.kind, id: target.id });
      toast.success(res.alreadyGone ? 'La publicación ya no existía en Instagram: se ha quitado de la lista.' : 'Publicación borrada de Instagram.');
      close();
      onDeleted?.();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <>
      <button
        type="button"
        className="btn btn-sm btn-danger"
        onClick={() => setOpen(true)}
        data-testid={`delete-ig-${target.id}`}
      >
        {label}
      </button>
      <ConfirmDialog
        open={open}
        title="¿Borrar la publicación de Instagram?"
        confirmLabel="Borrar de Instagram"
        danger
        busy={remove.isPending}
        acceptDisabled={typed !== CONFIRM_WORD}
        testId="delete-ig-dialog"
        onCancel={close}
        onConfirm={() => void confirm()}
      >
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', margin: '8px 0' }} data-testid="delete-ig-summary">
          {thumb ? (
            <img
              src={thumb}
              alt=""
              width={72}
              height={72}
              style={{ objectFit: 'cover', borderRadius: 6, flexShrink: 0 }}
              referrerPolicy="no-referrer"
              data-testid="delete-ig-thumb"
            />
          ) : (
            <span aria-hidden="true" style={{ width: 72, height: 72, background: 'var(--c-border, #ddd)', borderRadius: 6, flexShrink: 0 }} />
          )}
          <div style={{ minWidth: 0 }}>
            <p className="small muted" style={{ margin: 0 }} data-testid="delete-ig-date">
              {target.date ? `Publicada el ${formatInTz(target.date, timezone)}` : 'Sin fecha'}
              {account ? ` · ${account.username ? `@${account.username}` : account.label}` : ''}
            </p>
            <p style={{ margin: '4px 0 0', overflowWrap: 'anywhere' }} data-testid="delete-ig-caption">
              {captionPreview(target.caption, 160)}
            </p>
          </div>
        </div>
        <div className="alert alert-error" role="alert" data-testid="delete-ig-warning">
          <strong>Esta acción es irreversible.</strong> La publicación desaparecerá de Instagram con sus «me gusta» y
          comentarios, y no se puede recuperar. Los carruseles se borran enteros.
        </div>
        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="delete-ig-confirm">
            Escribe <strong>{CONFIRM_WORD}</strong> para confirmar
          </label>
          <input
            id="delete-ig-confirm"
            className="input"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            data-testid="delete-ig-input"
          />
        </div>
        {error && (
          <div className="alert alert-error" role="alert" style={{ marginTop: 8 }} data-testid="delete-ig-error">
            {error}
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}

/** Aviso cuando la cuenta no puede borrar publicaciones por usar Instagram Login. */
export function DeleteUnsupportedNote({ account }: { account: Account | undefined }) {
  if (!account || canDeleteOnInstagram(account)) return null;
  return (
    <p className="small muted" data-testid="delete-ig-unsupported">
      Con Instagram Login la API de Instagram no permite borrar publicaciones desde aquí. Bórrala desde la app de
      Instagram, o conecta la cuenta con Facebook Login.
    </p>
  );
}
