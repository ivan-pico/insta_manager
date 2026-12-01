import { zodResolver } from '@hookform/resolvers/zod';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { z } from 'zod';
import { useActiveAccount } from '../account/ActiveAccount';
import { ApiError, errorMessage } from '../api/client';
import { uploadMedia, type UploadHandle } from '../api/endpoints';
import { usePost, useSavePost } from '../api/hooks';
import type { Account, Media, Post, PostAction, PostInput, PostType } from '../api/types';
import { CommentsPanel } from '../components/CommentsPanel';
import { DeleteOnInstagramButton, DeleteUnsupportedNote } from '../components/DeleteOnInstagram';
import { useToast } from '../components/Toast';
import { ConfirmDialog, EmptyState, ErrorState, Field, LoadingState, PostStatusBadge, describedBy } from '../components/ui';
import { browserTimezone, DEFAULT_TIMEZONE, formatInTz, utcToZonedInputs, zonedInputsToUtc } from '../lib/dates';
import { EDITABLE_STATUSES, POST_TYPE_LABEL } from '../lib/labels';
import { createPreviewUrl, probeFile } from '../lib/probe';
import {
  ACCEPTED_MIME,
  LIMITS,
  captionErrors,
  captionLength,
  countHashtags,
  collaboratorErrors,
  countMentions,
  kindFromMime,
  mediaCountError,
  mediaItemErrors,
  parseCollaborators,
  scheduleError,
} from '../lib/rules';
import styles from './editor/Editor.module.css';
import { MediaManager } from './editor/MediaManager';
import { PhonePreview } from './editor/PhonePreview';
import { itemFromMedia, newItemKey, type EditorItem } from './editor/types';

const TYPES: PostType[] = ['image', 'carousel', 'reel', 'story'];

const schema = z
  .object({
  accountId: z.string().min(1, 'Elige una cuenta.'),
  type: z.enum(['image', 'carousel', 'reel', 'story']),
  caption: z.string().superRefine((caption, ctx) => {
    const errors = captionErrors(caption);
    if (errors.length) ctx.addIssue({ code: 'custom', message: errors.join(' ') });
  }),
  shareToFeed: z.boolean(),
  coverUrl: z
    .string()
    .trim()
    .refine((v) => !v || /^https?:\/\/\S+$/.test(v), 'Debe ser una URL que empiece por http:// o https://.'),
  altText: z.string().max(LIMITS.altTextChars, `Máximo ${LIMITS.altTextChars} caracteres.`),
  collaborators: z.string(),
  date: z.string(),
  time: z.string(),
  })
  .superRefine((v, ctx) => {
    if (v.type === 'story') return;
    const errs = collaboratorErrors(v.type, parseCollaborators(v.collaborators));
    if (errs.length) ctx.addIssue({ code: 'custom', path: ['collaborators'], message: errs.join(' ') });
  });
type FormValues = z.infer<typeof schema>;

const SERVER_FIELD: Record<string, keyof FormValues> = {
  accountId: 'accountId',
  type: 'type',
  caption: 'caption',
  shareToFeed: 'shareToFeed',
  coverUrl: 'coverUrl',
  altText: 'altText',
  collaborators: 'collaborators',
  scheduledAt: 'date',
};

/** `collaborators.0` → `collaborators`; el resto se queda igual. */
const serverFieldKey = (field: string): keyof FormValues | undefined =>
  SERVER_FIELD[field] ?? SERVER_FIELD[field.split('.')[0] ?? ''];

function Counter({ label, value, max, testId }: { label: string; value: number; max: number; testId: string }) {
  const over = value > max;
  return (
    <span className={`${styles.counter} ${over ? styles.counterOver : ''}`} data-testid={testId} data-over={over}>
      {label}: {value}/{max}
    </span>
  );
}

type EditorProps = { post: Post | null; media: Media[]; accounts: Account[]; defaultAccountId: string };

function PostEditor({ post, media, accounts, defaultAccountId }: EditorProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const save = useSavePost();
  const [searchParams] = useSearchParams();
  const [items, setItems] = useState<EditorItem[]>(() =>
    post ? post.mediaIds.map((id) => media.find((m) => m.id === id)).filter((m): m is Media => Boolean(m)).map(itemFromMedia) : [],
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [serverMediaError, setServerMediaError] = useState<string | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [pendingAction, setPendingAction] = useState<PostAction | null>(null);
  const uploads = useRef(new Map<string, UploadHandle>());

  const initialAccount = accounts.find((a) => a.id === (post?.accountId ?? defaultAccountId)) ?? accounts[0];
  const initialSchedule = post?.scheduledAt
    ? utcToZonedInputs(post.scheduledAt, initialAccount?.timezone ?? DEFAULT_TIMEZONE)
    : { date: searchParams.get('fecha') ?? '', time: searchParams.get('fecha') ? '10:00' : '' };

  const {
    register,
    handleSubmit,
    setError,
    control,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    mode: 'onChange',
    defaultValues: {
      accountId: initialAccount?.id ?? '',
      type: post?.type ?? 'image',
      caption: post?.caption ?? '',
      shareToFeed: post?.shareToFeed ?? true,
      coverUrl: post?.coverUrl ?? '',
      altText: post?.altText ?? '',
      collaborators: (post?.collaborators ?? []).map((c) => `@${c}`).join(' '),
      date: initialSchedule.date,
      time: initialSchedule.time,
    },
  });

  const values = useWatch({ control }) as FormValues;
  const account = accounts.find((a) => a.id === values.accountId) ?? initialAccount;
  const timezone = account?.timezone ?? DEFAULT_TIMEZONE;
  const localTz = browserTimezone();
  const type = values.type;
  const caption = values.caption ?? '';

  // Cancela las subidas en curso al salir del editor.
  useEffect(() => {
    const map = uploads.current;
    return () => map.forEach((u) => u.abort());
  }, []);

  // --- Validación en vivo ---
  const scheduleIso = values.date && values.time ? zonedInputsToUtc(values.date, values.time, timezone) : null;
  const liveScheduleError = scheduleIso ? scheduleError(scheduleIso) : null;
  const countError = mediaCountError(type, items.length);
  const itemErrors = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const it of items) {
      if (it.status === 'error') continue;
      const errs = mediaItemErrors(type, it.meta);
      if (errs.length) map.set(it.key, errs);
    }
    return map;
  }, [items, type]);
  const uploading = items.some((i) => i.status === 'uploading');
  const brokenItems = items.some((i) => i.status === 'error') || itemErrors.size > 0;

  // --- Gestión de medios ---
  const updateItem = useCallback((key: string, patch: Partial<EditorItem> | ((it: EditorItem) => Partial<EditorItem>)) => {
    setItems((list) => list.map((it) => (it.key === key ? { ...it, ...(typeof patch === 'function' ? patch(it) : patch) } : it)));
  }, []);

  const addFiles = (files: File[]) => {
    setServerMediaError(null);
    const selected = type === 'carousel' ? files : files.slice(0, 1);
    const created: EditorItem[] = selected.map((file) => {
      const kind = kindFromMime(file.type);
      const supported = ACCEPTED_MIME.includes(file.type);
      const previewUrl = createPreviewUrl(file);
      const item: EditorItem = {
        key: newItemKey(),
        status: supported ? 'uploading' : 'error',
        progress: 0,
        name: file.name,
        previewUrl,
        meta: { kind: kind ?? 'image', mimeType: file.type, sizeBytes: file.size, width: null, height: null, durationSec: null },
        media: null,
        error: supported ? null : 'Formato no admitido. Usa JPEG para imágenes y MP4 o MOV para vídeos.',
      };
      if (supported) {
        void probeFile(file, previewUrl).then((probe) =>
          updateItem(item.key, (it) => ({
            meta: {
              ...it.meta,
              width: it.meta.width ?? probe.width,
              height: it.meta.height ?? probe.height,
              durationSec: it.meta.durationSec ?? probe.durationSec,
            },
          })),
        );
        const handle = uploadMedia(file, (progress) => updateItem(item.key, { progress }), values.accountId);
        uploads.current.set(item.key, handle);
        handle.promise
          .then((m) =>
            updateItem(item.key, (it) => ({
              status: 'done',
              progress: 100,
              media: m,
              meta: {
                kind: m.kind,
                mimeType: m.mimeType,
                sizeBytes: m.sizeBytes,
                width: m.width ?? it.meta.width,
                height: m.height ?? it.meta.height,
                durationSec: m.durationSec ?? it.meta.durationSec,
              },
            })),
          )
          .catch((err: unknown) => {
            if (err instanceof ApiError && err.code === 'ABORTED') return;
            updateItem(item.key, { status: 'error', error: errorMessage(err) });
          })
          .finally(() => uploads.current.delete(item.key));
      }
      return item;
    });
    setItems((list) => {
      if (type !== 'carousel') {
        list.forEach((it) => uploads.current.get(it.key)?.abort());
        return created;
      }
      return [...list, ...created];
    });
  };

  // Los medios pertenecen a la cuenta con la que se subieron: al cambiar de cuenta se quitan los de la anterior.
  const dropForeignMedia = (accountId: string) => {
    const foreign = items.filter((it) =>
      it.status === 'uploading' ? true : Boolean(it.media?.accountId && it.media.accountId !== accountId),
    );
    if (foreign.length === 0) return;
    foreign.forEach((it) => uploads.current.get(it.key)?.abort());
    setItems((list) => list.filter((it) => !foreign.some((f) => f.key === it.key)));
    setServerMediaError(
      foreign.length === 1
        ? 'Se ha quitado 1 archivo que se subió para otra cuenta. Vuelve a subirlo para la cuenta elegida.'
        : `Se han quitado ${foreign.length} archivos que se subieron para otra cuenta. Vuelve a subirlos para la cuenta elegida.`,
    );
  };

  const moveItem = (from: number, to: number) => {
    setItems((list) => {
      if (to < 0 || to >= list.length) return list;
      const next = [...list];
      const [moved] = next.splice(from, 1);
      if (moved) next.splice(to, 0, moved);
      return next;
    });
  };

  const removeItem = (key: string) => {
    uploads.current.get(key)?.abort();
    setItems((list) => list.filter((it) => it.key !== key));
  };

  // --- Envío ---
  const performSave = async (v: FormValues, action: PostAction) => {
    setFormError(null);
    setServerMediaError(null);
    const input: PostInput = {
      accountId: v.accountId,
      type: v.type,
      caption: v.caption,
      mediaIds: items.map((i) => i.media?.id).filter((id): id is string => Boolean(id)),
      shareToFeed: v.type === 'reel' ? v.shareToFeed : false,
      coverUrl: v.type === 'reel' && v.coverUrl.trim() ? v.coverUrl.trim() : null,
      altText: v.type === 'image' && v.altText.trim() ? v.altText.trim() : null,
      collaborators: v.type === 'story' ? [] : parseCollaborators(v.collaborators),
      scheduledAt: action === 'schedule' ? zonedInputsToUtc(v.date, v.time, timezone) : null,
      action,
    };
    setPendingAction(action);
    try {
      const saved = await save.mutateAsync({ id: post?.id, input });
      if (action === 'draft') toast.success('Borrador guardado.');
      else if (action === 'schedule' && saved.scheduledAt)
        toast.success(`Programada para el ${formatInTz(saved.scheduledAt, timezone)} (${timezone}).`);
      else toast.success('Publicando en Instagram…');
      navigate(action === 'schedule' ? '/calendario' : '/publicaciones');
    } catch (err) {
      if (err instanceof ApiError && err.details.length) {
        const unknown: string[] = [];
        for (const d of err.details) {
          const field = serverFieldKey(d.field);
          if (field) setError(field, { type: 'server', message: d.message });
          else if (d.field.startsWith('mediaIds') || d.field.startsWith('media')) setServerMediaError(d.message);
          else unknown.push(d.message);
        }
        setFormError(unknown.length ? `${err.message} ${unknown.join(' ')}` : err.message);
      } else {
        setFormError(errorMessage(err));
      }
    } finally {
      setPendingAction(null);
    }
  };

  const preflight = (v: FormValues, action: PostAction): boolean => {
    if (uploading) {
      setFormError('Espera a que terminen de subirse los archivos.');
      return false;
    }
    if (items.some((i) => i.status === 'error')) {
      setFormError('Quita los archivos que no se han podido subir.');
      return false;
    }
    if (action === 'draft') return true;
    if (countError || brokenItems) {
      setFormError('Revisa los archivos de la publicación.');
      return false;
    }
    if (action === 'schedule') {
      if (!v.date || !v.time) {
        setError('date', { type: 'manual', message: 'Indica la fecha y la hora de publicación.' });
        return false;
      }
      const iso = zonedInputsToUtc(v.date, v.time, timezone);
      const err = iso ? scheduleError(iso) : 'Fecha u hora no válidas.';
      if (err) {
        setError('date', { type: 'manual', message: err });
        return false;
      }
    }
    return true;
  };

  const submit = (action: PostAction) =>
    handleSubmit(
      (v) => {
        if (!preflight(v, action)) return;
        if (action === 'publish_now') setConfirmPublish(true);
        else void performSave(v, action);
      },
      () => setFormError('Revisa los campos marcados.'),
    )();

  const dateError = errors.date?.message ?? liveScheduleError ?? undefined;
  const busy = save.isPending;
  // El servidor rechaza programar o publicar en cuentas sin verificar o en error (ACCOUNT_NOT_READY).
  const accountName = account ? (account.username ? `@${account.username}` : account.label) : '';
  const notReady =
    account?.status === 'error'
      ? `La cuenta «${accountName}» está en error${account.lastError ? ` (${account.lastError})` : ''}: pulsa «Probar conexión» en Cuentas.`
      : account?.status === 'unverified'
        ? `La cuenta «${accountName}» aún no está verificada: pulsa «Probar conexión» en Cuentas.`
        : null;
  const len = captionLength(caption);

  return (
    <div className={styles.layout}>
      <form className={styles.form} onSubmit={(e) => e.preventDefault()} noValidate data-testid="post-editor-form">
        {formError && (
          <div className="alert alert-error" role="alert" data-testid="editor-form-error">
            {formError}
          </div>
        )}
        {post?.status === 'failed' && post.lastError && (
          <div className="alert alert-warning" role="status">
            <strong>El último intento falló:</strong> {post.lastError}
          </div>
        )}

        {notReady && (
          <div className="alert alert-warning" role="alert" data-testid="editor-account-not-ready">
            {notReady} Mientras tanto solo puedes guardar borradores. <Link to="/cuentas">Ir a Cuentas</Link>
          </div>
        )}
        <section className="card">
          <div className="form-grid">
            <Field label="Cuenta" htmlFor="post-account" error={errors.accountId?.message}>
              <select
                className="select"
                {...describedBy('post-account', { error: errors.accountId?.message })}
                {...register('accountId', { onChange: (e: { target: { value: string } }) => dropForeignMedia(e.target.value) })}
                data-testid="editor-account"
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.username ? `@${a.username}` : a.label}
                  </option>
                ))}
              </select>
            </Field>
            <fieldset className={`field ${styles.typeFieldset}`}>
              <legend className="label">Tipo</legend>
              <div className={styles.typeOptions} role="radiogroup">
                {TYPES.map((t) => (
                  <label key={t} className={`${styles.typeOption} ${type === t ? styles.typeOptionActive : ''}`}>
                    <input type="radio" value={t} {...register('type')} data-testid={`editor-type-${t}`} />
                    {POST_TYPE_LABEL[t]}
                  </label>
                ))}
              </div>
              {errors.type?.message && <span className="field-error">{errors.type.message}</span>}
            </fieldset>
          </div>
        </section>

        <section className="card" aria-labelledby="media-title">
          <h2 id="media-title">
            {type === 'carousel' ? `Elementos (${items.length}/${LIMITS.carouselMax})` : 'Archivo'}
          </h2>
          <MediaManager
            type={type}
            items={items}
            itemErrors={itemErrors}
            countError={serverMediaError ?? (items.length > 0 || formError ? countError : null)}
            onAddFiles={addFiles}
            onMove={moveItem}
            onRemove={removeItem}
            disabled={busy}
          />
          {type === 'reel' && (
            <>
              <label className="checkbox" style={{ marginTop: 12 }}>
                <input type="checkbox" {...register('shareToFeed')} data-testid="editor-share-to-feed" />
                <span>
                  Compartir también en el feed
                  <span className="field-help" style={{ display: 'block' }}>
                    Si lo desmarcas, el reel solo aparecerá en la pestaña de reels.
                  </span>
                </span>
              </label>
              <Field
                label="URL de portada (opcional)"
                htmlFor="post-cover"
                help="Imagen pública que se usará como portada del reel."
                error={errors.coverUrl?.message}
              >
                <input
                  className="input"
                  type="url"
                  placeholder="https://…"
                  {...describedBy('post-cover', { help: true, error: errors.coverUrl?.message })}
                  {...register('coverUrl')}
                  data-testid="editor-cover-url"
                />
              </Field>
            </>
          )}
        </section>

        <section className="card">
          <Field
            label={type === 'story' ? 'Texto (no se muestra en las stories)' : 'Texto'}
            htmlFor="post-caption"
            error={errors.caption?.message}
          >
            <textarea
              className="textarea"
              placeholder="Escribe el texto de la publicación… #hashtag @mi_cuenta"
              {...describedBy('post-caption', { help: false, error: errors.caption?.message })}
              aria-describedby={['post-caption-counters', errors.caption?.message ? 'post-caption-error' : null].filter(Boolean).join(' ')}
              {...register('caption')}
              data-testid="editor-caption"
            />
          </Field>
          <div className={styles.counters} id="post-caption-counters" aria-live="polite">
            <Counter label="Caracteres" value={len} max={LIMITS.captionChars} testId="counter-chars" />
            <Counter label="Hashtags" value={countHashtags(caption)} max={LIMITS.hashtags} testId="counter-hashtags" />
            <Counter label="Menciones" value={countMentions(caption)} max={LIMITS.mentions} testId="counter-mentions" />
          </div>
          {type === 'image' && (
            <Field
              label="Texto alternativo (opcional)"
              htmlFor="post-alt"
              help="Describe la imagen para personas con discapacidad visual. Máximo 1000 caracteres."
              error={errors.altText?.message}
            >
              <textarea
                className="textarea"
                rows={2}
                {...describedBy('post-alt', { help: true, error: errors.altText?.message })}
                {...register('altText')}
                data-testid="editor-alt-text"
              />
            </Field>
          )}
          {type !== 'story' && (
            <Field
              label="Colaboradores (opcional)"
              htmlFor="post-collaborators"
              help="Hasta 3 cuentas de Instagram, separadas por espacios o comas: @cuenta1 @cuenta2."
              error={errors.collaborators?.message}
            >
              <input
                className="input"
                type="text"
                autoComplete="off"
                placeholder="@cuenta1 @cuenta2"
                {...describedBy('post-collaborators', { help: true, error: errors.collaborators?.message })}
                {...register('collaborators')}
                data-testid="editor-collaborators"
              />
            </Field>
          )}
        </section>

        <section className="card" aria-labelledby="schedule-title">
          <h2 id="schedule-title">Programación</h2>
          <p className="small muted">
            Hora de la cuenta: <strong>{timezone}</strong>. Entre 2 minutos y {LIMITS.scheduleMaxDays} días a partir de ahora.
          </p>
          <div className={styles.scheduleRow}>
            <div className="field">
              <label htmlFor="post-date">Fecha</label>
              <input
                type="date"
                className="input"
                {...describedBy('post-date', { error: dateError })}
                {...register('date', { deps: ['time'] })}
                data-testid="editor-date"
              />
            </div>
            <div className="field">
              <label htmlFor="post-time">Hora</label>
              <input
                id="post-time"
                type="time"
                className="input"
                aria-invalid={dateError ? true : undefined}
                aria-describedby={dateError ? 'post-date-error' : undefined}
                {...register('time', { deps: ['date'] })}
                data-testid="editor-time"
              />
            </div>
          </div>
          {dateError && (
            <p className="field-error" id="post-date-error" role="alert" data-testid="error-scheduledAt">
              {dateError}
            </p>
          )}
          {scheduleIso && !dateError && (
            <p className="small" data-testid="editor-schedule-summary">
              Se publicará el <strong>{formatInTz(scheduleIso, timezone, "EEEE d 'de' MMMM 'a las' HH:mm")}</strong> ({timezone})
              {localTz !== timezone && formatInTz(scheduleIso, localTz, 'yyyy-MM-dd HH:mm') !== formatInTz(scheduleIso, timezone, 'yyyy-MM-dd HH:mm') && (
                <span className="muted" data-testid="editor-local-time">
                  {' '}
                  · en tu hora local ({localTz}): {formatInTz(scheduleIso, localTz, "d 'de' MMMM, HH:mm")}
                </span>
              )}
            </p>
          )}
        </section>

        <div className={`btn-row ${styles.actionsBar}`}>
          <button type="button" className="btn" onClick={() => submit('draft')} disabled={busy} data-testid="editor-save-draft">
            {pendingAction === 'draft' ? 'Guardando…' : 'Guardar borrador'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => submit('schedule')} disabled={busy || Boolean(notReady)} data-testid="editor-schedule">
            {pendingAction === 'schedule' ? 'Programando…' : 'Programar'}
          </button>
          <button type="button" className="btn btn-primary" onClick={() => submit('publish_now')} disabled={busy || Boolean(notReady)} data-testid="editor-publish-now">
            {pendingAction === 'publish_now' ? 'Publicando…' : 'Publicar ahora'}
          </button>
        </div>
      </form>

      <aside className={styles.previewCol} aria-label="Vista previa">
        <PhonePreview
          type={type}
          items={items}
          caption={caption}
          username={account?.username ?? 'mi_cuenta'}
          avatarUrl={account?.profilePictureUrl ?? null}
          shareToFeed={values.shareToFeed}
        />
      </aside>

      <ConfirmDialog
        open={confirmPublish}
        title="¿Publicar ahora en Instagram?"
        confirmLabel="Publicar ahora"
        busy={busy}
        testId="publish-confirm-dialog"
        onCancel={() => setConfirmPublish(false)}
        onConfirm={() =>
          void handleSubmit(async (v) => {
            setConfirmPublish(false);
            await performSave(v, 'publish_now');
          })()
        }
      >
        <p>
          Se publicará inmediatamente en <strong>{account?.username ? `@${account.username}` : account?.label}</strong>. Una vez
          publicada no se puede editar desde aquí.
        </p>
      </ConfirmDialog>
    </div>
  );
}

function ReadOnlyPost({ post, media, timezone, account }: { post: Post; media: Media[]; timezone: string; account?: Account }) {
  const published = post.status === 'published' && Boolean(post.igMediaId);
  return (
    <>
    <div className="card" data-testid="post-readonly">
      <p>
        <PostStatusBadge status={post.status} /> · {POST_TYPE_LABEL[post.type]}
      </p>
      <p className="muted small">Esta publicación ya no se puede editar.</p>
      {post.publishedAt && <p>Publicada el {formatInTz(post.publishedAt, timezone)}.</p>}
      {post.deletedOnInstagramAt && (
        <div className="alert alert-warning" role="status" data-testid="post-deleted-on-instagram">
          Esta publicación se borró de Instagram el {formatInTz(post.deletedOnInstagramAt, timezone)}. Aquí solo queda el historial.
        </div>
      )}
      {!post.publishedAt && post.scheduledAt && <p>Programada para el {formatInTz(post.scheduledAt, timezone)}.</p>}
      {post.permalink && !post.deletedOnInstagramAt && (
        <p>
          <a href={post.permalink} target="_blank" rel="noreferrer">
            Ver en Instagram
          </a>
        </p>
      )}
      {published && !post.deletedOnInstagramAt && (
        <>
          <DeleteOnInstagramButton
            target={{ kind: 'posts', id: post.id, caption: post.caption, date: post.publishedAt, mediaId: post.mediaIds[0] }}
            account={account}
            timezone={timezone}
          />
          <DeleteUnsupportedNote account={account} />
        </>
      )}
      <p style={{ whiteSpace: 'pre-wrap' }}>{post.caption || <span className="muted">(sin texto)</span>}</p>
      <div className={styles.readonlyMedia}>
        {media.map((m) =>
          !m.url ? (
            <div key={m.id} className="muted small" data-testid={`media-deleted-${m.id}`}>
              Medio eliminado
              {m.deletedAt ? ` el ${formatInTz(m.deletedAt, timezone)}` : ''} (limpieza de almacenamiento).
            </div>
          ) : m.kind === 'image' ? (
            <img key={m.id} src={m.url} alt="" />
          ) : (
            <video key={m.id} src={m.url} controls />
          ),
        )}
      </div>
    </div>
    {published && !post.deletedOnInstagramAt && <CommentsPanel source={{ kind: 'posts', id: post.id }} timezone={timezone} />}
    </>
  );
}

export function EditorPage() {
  const { id } = useParams();
  const { accounts, activeAccountId, timezone, isLoading } = useActiveAccount();
  const postQuery = usePost(id);
  const isNew = !id;

  let content;
  if (isLoading || (!isNew && postQuery.isPending)) content = <LoadingState />;
  else if (accounts.length === 0)
    content = (
      <EmptyState title="Antes de publicar necesitas una cuenta">
        <Link to="/cuentas" className="btn btn-primary">
          Añadir cuenta
        </Link>
      </EmptyState>
    );
  else if (!isNew && postQuery.isError) content = <ErrorState error={postQuery.error} onRetry={() => void postQuery.refetch()} />;
  else if (!isNew && postQuery.data && !EDITABLE_STATUSES.includes(postQuery.data.post.status))
    content = (
      <ReadOnlyPost
        post={postQuery.data.post}
        media={postQuery.data.media}
        timezone={accounts.find((a) => a.id === postQuery.data.post.accountId)?.timezone ?? timezone}
        account={accounts.find((a) => a.id === postQuery.data.post.accountId)}
      />
    );
  else
    content = (
      <PostEditor
        key={id ?? 'new'}
        post={postQuery.data?.post ?? null}
        media={postQuery.data?.media ?? []}
        accounts={accounts}
        defaultAccountId={activeAccountId ?? accounts[0]?.id ?? ''}
      />
    );

  return (
    <>
      <div className="page-header">
        <h1>{isNew ? 'Nueva publicación' : 'Editar publicación'}</h1>
        {!isNew && postQuery.data && <PostStatusBadge status={postQuery.data.post.status} />}
      </div>
      {content}
    </>
  );
}
