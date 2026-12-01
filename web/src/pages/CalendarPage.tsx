import { addDays, addMonths, addWeeks, endOfMonth, endOfWeek, format, isSameMonth, parseISO, startOfMonth, startOfWeek } from 'date-fns';
import { es } from 'date-fns/locale';
import { useMemo, useRef, useState, type DragEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { useActiveAccount } from '../account/ActiveAccount';
import { errorMessage } from '../api/client';
import { useInstagramPosts, usePosts, useReschedulePost } from '../api/hooks';
import type { InstagramPost, Post } from '../api/types';
import { captionPreview } from '../components/PostSummary';
import { useToast } from '../components/Toast';
import { EmptyState, ErrorState, LoadingState } from '../components/ui';
import { dayKeyInTz, endOfDayUtc, formatInTz, postDate, startOfDayUtc, utcToZonedInputs, zonedInputsToUtc } from '../lib/dates';
import { POST_STATUSES, POST_STATUS_LABEL } from '../lib/labels';
import { scheduleError } from '../lib/rules';
import styles from './CalendarPage.module.css';

type View = 'month' | 'week';
const WEEK_OPTS = { weekStartsOn: 1 as const };
const DAY_NAMES = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];

/** Fecha "de pared" (sin zona) a partir de yyyy-MM-dd, solo para aritmética de días. */
const wall = (key: string) => parseISO(key);
const keyOf = (d: Date) => format(d, 'yyyy-MM-dd');

function PostChip({
  post,
  timezone,
  accountLabel,
  onDragStart,
}: {
  post: Post;
  timezone: string;
  accountLabel?: string;
  onDragStart: (post: Post, e: DragEvent) => void;
}) {
  const date = postDate(post);
  const draggable = post.status === 'scheduled';
  return (
    <Link
      to={`/publicaciones/${post.id}`}
      className={`${styles.chip} ${styles[`chip_${post.status}`] ?? ''}`}
      draggable={draggable}
      onDragStart={draggable ? (e) => onDragStart(post, e) : undefined}
      data-testid={`calendar-post-${post.id}`}
      data-status={post.status}
      title={`${POST_STATUS_LABEL[post.status]}${draggable ? ' · arrastra para reprogramar' : ''}`}
    >
      <span className={styles.chipTime}>{date ? formatInTz(date, timezone, 'HH:mm') : ''}</span>{' '}
      <span className="sr-only">{POST_STATUS_LABEL[post.status]}: </span>
      {accountLabel !== undefined && (
        <strong data-testid={`calendar-account-${post.id}`}>{accountLabel} · </strong>
      )}
      {captionPreview(post.caption, 40)}
    </Link>
  );
}

function InstagramChip({ post, timezone, accountLabel }: { post: InstagramPost; timezone: string; accountLabel?: string }) {
  const content = (
    <>
      <span className={styles.chipTime}>{post.publishedAt ? formatInTz(post.publishedAt, timezone, 'HH:mm') : ''}</span>{' '}
      <span className="sr-only">Publicada en Instagram: </span>
      <span aria-hidden="true">IG · </span>
      {accountLabel !== undefined && (
        <strong data-testid={`calendar-account-${post.id}`}>{accountLabel} · </strong>
      )}
      {captionPreview(post.caption, 40)}
    </>
  );
  const props = {
    className: `${styles.chip} ${styles.chip_published}`,
    'data-testid': `calendar-ig-${post.id}`,
    'data-source': 'instagram',
    title: 'Publicada en Instagram (solo lectura)',
  };
  return post.permalink ? (
    <a href={post.permalink} target="_blank" rel="noreferrer" {...props}>
      {content}
    </a>
  ) : (
    <span {...props}>{content}</span>
  );
}

export function CalendarPage() {
  const { viewAccountId, isAll, timezone, accountName, accounts, isLoading } = useActiveAccount();
  const toast = useToast();
  const navigate = useNavigate();
  const reschedule = useReschedulePost();
  const [view, setView] = useState<View>('month');
  const [cursor, setCursor] = useState<string>(() => dayKeyInTz(new Date(), timezone));
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dragging = useRef<Post | null>(null);
  const todayKey = dayKeyInTz(new Date(), timezone);

  const days = useMemo(() => {
    const c = wall(cursor);
    const start = view === 'month' ? startOfWeek(startOfMonth(c), WEEK_OPTS) : startOfWeek(c, WEEK_OPTS);
    const end = view === 'month' ? endOfWeek(endOfMonth(c), WEEK_OPTS) : endOfWeek(c, WEEK_OPTS);
    const list: string[] = [];
    for (let d = start; d <= end; d = addDays(d, 1)) list.push(keyOf(d));
    return list;
  }, [cursor, view]);

  const firstDay = days[0] as string;
  const lastDay = days[days.length - 1] as string;
  const posts = usePosts(
    {
      accountId: viewAccountId,
      from: startOfDayUtc(firstDay, timezone),
      to: endOfDayUtc(lastDay, timezone),
    },
    accounts.length > 0,
  );

  const igPosts = useInstagramPosts(
    { accountId: viewAccountId, from: startOfDayUtc(firstDay, timezone), to: endOfDayUtc(lastDay, timezone) },
    accounts.length > 0,
  );

  const byDay = useMemo(() => {
    const map = new Map<string, (Post | InstagramPost)[]>();
    for (const p of [...(posts.data ?? []), ...(igPosts.data ?? [])]) {
      const date = postDate(p);
      if (!date) continue;
      const key = dayKeyInTz(date, timezone);
      map.set(key, [...(map.get(key) ?? []), p]);
    }
    for (const list of map.values()) list.sort((a, b) => (postDate(a) ?? '').localeCompare(postDate(b) ?? ''));
    return map;
  }, [posts.data, igPosts.data, timezone]);

  const move = (delta: number) => {
    const c = wall(cursor);
    setCursor(keyOf(view === 'month' ? addMonths(c, delta) : addWeeks(c, delta)));
  };

  const title =
    view === 'month'
      ? format(wall(cursor), 'LLLL yyyy', { locale: es })
      : `${format(wall(firstDay), "d 'de' LLL", { locale: es })} – ${format(wall(lastDay), "d 'de' LLL yyyy", { locale: es })}`;

  const onDragStart = (post: Post, e: DragEvent) => {
    dragging.current = post;
    try {
      e.dataTransfer?.setData('text/plain', post.id);
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    } catch {
      // algunos navegadores/entornos no permiten dataTransfer
    }
  };

  const onDrop = async (dayKey: string, e: DragEvent) => {
    e.preventDefault();
    setDropTarget(null);
    const post = dragging.current;
    dragging.current = null;
    if (!post || post.status !== 'scheduled' || !post.scheduledAt) return;
    const { date, time } = utcToZonedInputs(post.scheduledAt, timezone);
    if (date === dayKey) return;
    const iso = zonedInputsToUtc(dayKey, time, timezone);
    if (!iso) return;
    const err = scheduleError(iso);
    if (err) {
      toast.error(`No se puede mover: ${err}`);
      return;
    }
    try {
      await reschedule.mutateAsync({ id: post.id, scheduledAt: iso });
      toast.success(`Reprogramada para el ${formatInTz(iso, timezone)}.`);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const cellProps = (key: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragging.current) return;
      e.preventDefault();
      if (dropTarget !== key) setDropTarget(key);
    },
    onDragLeave: () => setDropTarget((t) => (t === key ? null : t)),
    onDrop: (e: DragEvent) => void onDrop(key, e),
    'data-testid': `calendar-cell-${key}`,
  });

  if (isLoading) return <LoadingState />;
  if (accounts.length === 0)
    return (
      <EmptyState title="No hay cuentas">
        <Link to="/cuentas">Añade una cuenta de Instagram</Link> para ver su calendario.
      </EmptyState>
    );

  return (
    <>
      <div className="page-header">
        <h1>Calendario</h1>
        <div className="btn-row">
          <div className={styles.viewToggle} role="group" aria-label="Vista">
            <button
              type="button"
              className={`btn btn-sm ${view === 'month' ? 'btn-primary' : ''}`}
              aria-pressed={view === 'month'}
              onClick={() => setView('month')}
              data-testid="calendar-view-month"
            >
              Mes
            </button>
            <button
              type="button"
              className={`btn btn-sm ${view === 'week' ? 'btn-primary' : ''}`}
              aria-pressed={view === 'week'}
              onClick={() => setView('week')}
              data-testid="calendar-view-week"
            >
              Semana
            </button>
          </div>
        </div>
      </div>

      <div className={styles.toolbar}>
        <div className="btn-row">
          <button type="button" className="btn btn-sm" onClick={() => move(-1)} data-testid="calendar-prev" aria-label={view === 'month' ? 'Mes anterior' : 'Semana anterior'}>
            ‹
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setCursor(todayKey)} data-testid="calendar-today">
            Hoy
          </button>
          <button type="button" className="btn btn-sm" onClick={() => move(1)} data-testid="calendar-next" aria-label={view === 'month' ? 'Mes siguiente' : 'Semana siguiente'}>
            ›
          </button>
        </div>
        <h2 className={styles.title} aria-live="polite" data-testid="calendar-title">
          {title}
        </h2>
        <span className="small muted">Horario: {timezone}</span>
      </div>

      <ul className={styles.legend} aria-label="Leyenda de estados">
        {POST_STATUSES.map((s) => (
          <li key={s}>
            <span className={`${styles.dot} ${styles[`chip_${s}`] ?? ''}`} aria-hidden="true" />
            {POST_STATUS_LABEL[s]}
          </li>
        ))}
      </ul>

      {posts.isError && <ErrorState error={posts.error} onRetry={() => void posts.refetch()} />}
      {posts.isPending && <LoadingState label="Cargando publicaciones…" />}

      <div
        className={`${styles.grid} ${view === 'week' ? styles.week : ''}`}
        data-testid={`calendar-${view}`}
        aria-busy={posts.isPending}
      >
        {DAY_NAMES.map((d) => (
          <div key={d} className={styles.dayName} aria-hidden="true">
            {d}
          </div>
        ))}
        {days.map((key) => {
          const list = byDay.get(key) ?? [];
          const outside = view === 'month' && !isSameMonth(wall(key), wall(cursor));
          const label = format(wall(key), "EEEE d 'de' MMMM", { locale: es });
          return (
            <div
              key={key}
              className={[
                styles.cell,
                outside ? styles.outside : '',
                key === todayKey ? styles.today : '',
                dropTarget === key ? styles.dropTarget : '',
              ].join(' ')}
              role="group"
              aria-label={`${label}: ${list.length} publicaciones`}
              {...cellProps(key)}
            >
              <div className={styles.cellHead}>
                <span className={styles.dayNumber}>
                  {view === 'week' && <span className={styles.weekDayName}>{format(wall(key), 'EEE', { locale: es })} </span>}
                  {format(wall(key), 'd')}
                </span>
                {key >= todayKey && (
                  <button
                    type="button"
                    className={styles.addButton}
                    onClick={() => navigate(`/publicaciones/nueva?fecha=${key}`)}
                    aria-label={`Nueva publicación el ${label}`}
                    data-testid={`calendar-add-${key}`}
                  >
                    +
                  </button>
                )}
              </div>
              <div className={styles.chips}>
                {list.map((p) =>
                  p.source === 'instagram' ? (
                    <InstagramChip key={p.id} post={p} timezone={timezone} accountLabel={isAll ? accountName(p.accountId) : undefined} />
                  ) : (
                    <PostChip
                      key={p.id}
                      post={p}
                      timezone={timezone}
                      accountLabel={isAll ? accountName(p.accountId) : undefined}
                      onDragStart={onDragStart}
                    />
                  ),
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="small muted" style={{ marginTop: 8 }}>
        Arrastra una publicación programada a otro día para reprogramarla (mantiene la hora). Los borradores sin fecha
        están en <Link to="/publicaciones?status=draft">Publicaciones</Link>.
      </p>
    </>
  );
}
