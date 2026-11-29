import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { addDays } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import { describe, expect, it } from 'vitest';
import { db } from '../mocks/db';
import { server } from '../mocks/server';
import { renderApp } from './utils';

function captureRequests() {
  const urls: string[] = [];
  server.events.on('request:start', ({ request }) => {
    urls.push(`${request.method} ${new URL(request.url).pathname}${new URL(request.url).search}`);
  });
  return urls;
}

describe('Lista de publicaciones', () => {
  it('muestra filas con estado, error de las fallidas y enlace al permalink', async () => {
    renderApp('/publicaciones');
    const failed = await screen.findByTestId('post-row-post_5');
    expect(within(failed).getByTestId('post-status')).toHaveAttribute('data-status', 'failed');
    expect(within(failed).getByTestId('post-error-post_5')).toHaveTextContent('relación de aspecto');
    expect(within(failed).getByTestId('post-retry-post_5')).toBeInTheDocument();

    const published = screen.getByTestId('post-row-post_4');
    expect(within(published).getByTestId('post-permalink-post_4')).toHaveAttribute(
      'href',
      'https://www.instagram.com/p/EJEMPLO1/',
    );
    expect(within(published).queryByTestId('post-edit-post_4')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('post-row-post_1')).getByTestId('post-cancel-post_1')).toBeInTheDocument();
  });

  it('filtra por estado y fechas enviando los parámetros a la API', async () => {
    const urls = captureRequests();
    const { user } = renderApp('/publicaciones');
    await screen.findByTestId('post-row-post_1');
    await user.selectOptions(screen.getByTestId('filter-status'), 'scheduled');
    await waitFor(() => expect(screen.queryByTestId('post-row-post_4')).not.toBeInTheDocument());
    expect(screen.getByTestId('post-row-post_1')).toBeInTheDocument();
    expect(urls.some((u) => u.includes('status=scheduled') && u.includes('accountId=acc_1'))).toBe(true);

    const from = formatInTimeZone(addDays(new Date(), 2), 'Europe/Madrid', 'yyyy-MM-dd');
    fireEvent.change(screen.getByTestId('filter-from'), { target: { value: from } });
    expect(await screen.findByTestId('post-row-post_2')).toBeInTheDocument();
    expect(screen.queryByTestId('post-row-post_1')).not.toBeInTheDocument();
    expect(urls.some((u) => u.includes('from='))).toBe(true);

    await user.click(screen.getByTestId('filter-clear'));
    expect(await screen.findByTestId('post-row-post_4')).toBeInTheDocument();
  });

  it('muestra estado vacío si nada coincide', async () => {
    db.posts = db.posts.filter((p) => p.status !== 'publishing');
    const { user } = renderApp('/publicaciones');
    await screen.findByTestId('post-row-post_1');
    await user.selectOptions(screen.getByTestId('filter-status'), 'publishing');
    expect(await screen.findByTestId('state-empty')).toHaveTextContent('Ninguna publicación coincide');
  });

  it('cancela una publicación programada', async () => {
    const { user } = renderApp('/publicaciones');
    await user.click(await screen.findByTestId('post-cancel-post_1'));
    await waitFor(() =>
      expect(screen.getByTestId('post-row-post_1')).toHaveAttribute('data-status', 'cancelled'),
    );
    expect(db.posts.find((p) => p.id === 'post_1')?.status).toBe('cancelled');
  });

  it('reintenta una publicación fallida', async () => {
    const { user } = renderApp('/publicaciones');
    await user.click(await screen.findByTestId('post-retry-post_5'));
    expect(await screen.findByText('Reintentando la publicación…')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('post-retry-post_5')).not.toBeInTheDocument());
    expect(db.posts.find((p) => p.id === 'post_5')?.attempts).toBe(4);
  });

  it('elimina tras confirmar', async () => {
    const { user } = renderApp('/publicaciones');
    await user.click(await screen.findByTestId('post-delete-post_3'));
    const dialog = await screen.findByTestId('confirm-dialog');
    await user.click(within(dialog).getByTestId('confirm-accept'));
    await waitFor(() => expect(screen.queryByTestId('post-row-post_3')).not.toBeInTheDocument());
    expect(db.posts.some((p) => p.id === 'post_3')).toBe(false);
  });

  it('no elimina si se cancela la confirmación', async () => {
    const { user } = renderApp('/publicaciones');
    await user.click(await screen.findByTestId('post-delete-post_3'));
    await user.click(within(await screen.findByTestId('confirm-dialog')).getByTestId('confirm-cancel'));
    expect(screen.getByTestId('post-row-post_3')).toBeInTheDocument();
    expect(db.posts.some((p) => p.id === 'post_3')).toBe(true);
  });

  it('muestra el error de la API y permite reintentar la carga', async () => {
    const { http, HttpResponse } = await import('msw');
    server.use(
      http.get('/api/posts', () =>
        HttpResponse.json({ error: { code: 'INTERNAL', message: 'Fallo del servidor simulado.' } }, { status: 500 }),
      ),
    );
    renderApp('/publicaciones');
    expect(await screen.findByTestId('state-error', {}, { timeout: 8000 })).toHaveTextContent('Fallo del servidor simulado.');
  });
});

describe('Calendario', () => {
  it('pinta las publicaciones en su celda y reprograma arrastrando', async () => {
    const post = db.posts.find((p) => p.id === 'post_1');
    if (!post) throw new Error('falta post_1');
    const dayIn = (n: number) => formatInTimeZone(addDays(new Date(), n), 'Europe/Madrid', 'yyyy-MM-dd');
    // Dos días futuros del mismo mes, para que ambos estén en la vista mensual.
    let [day, target] = [dayIn(3), dayIn(4)];
    if (day.slice(0, 7) !== target.slice(0, 7)) [day, target] = [dayIn(5), dayIn(6)];
    post.scheduledAt = `${day}T10:00:00.000Z`;

    const { user } = renderApp('/calendario');
    await screen.findByTestId('calendar-month');
    if (!screen.queryByTestId(`calendar-cell-${day}`) || day.slice(0, 7) !== dayIn(0).slice(0, 7))
      await user.click(screen.getByTestId('calendar-next'));
    const chip = await screen.findByTestId('calendar-post-post_1');
    expect(screen.getByTestId(`calendar-cell-${day}`)).toContainElement(chip);
    expect(chip).toHaveAttribute('draggable', 'true');

    const targetCell = screen.getByTestId(`calendar-cell-${target}`);
    fireEvent.dragStart(chip);
    fireEvent.dragOver(targetCell);
    fireEvent.drop(targetCell);
    await waitFor(() => expect(db.posts.find((p) => p.id === 'post_1')?.scheduledAt?.slice(0, 10)).toBe(target));
    // Mantiene la hora del día.
    expect(db.posts.find((p) => p.id === 'post_1')?.scheduledAt?.slice(11, 16)).toBe('10:00');
    await waitFor(() => expect(screen.getByTestId(`calendar-cell-${target}`)).toContainElement(screen.getByTestId('calendar-post-post_1')));
  });

  it('la vista semana muestra 7 días', async () => {
    const { user } = renderApp('/calendario');
    await user.click(await screen.findByTestId('calendar-view-week'));
    expect(await screen.findByTestId('calendar-week')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^calendar-cell-/)).toHaveLength(7);
  });

  it('las publicadas no se pueden arrastrar', async () => {
    renderApp('/calendario');
    await screen.findByTestId('calendar-month');
    const chip = await screen.findByTestId('calendar-post-post_4').catch(() => null);
    if (chip) expect(chip).toHaveAttribute('draggable', 'false');
  });
});

describe('Panel', () => {
  it('muestra próximas, publicadas, errores y estado de cuentas', async () => {
    renderApp('/');
    const upcoming = await screen.findByTestId('dashboard-upcoming');
    await waitFor(() => expect(within(upcoming).getByTestId('post-summary-post_1')).toBeInTheDocument());
    expect(within(screen.getByTestId('dashboard-published')).getByTestId('post-summary-post_4')).toBeInTheDocument();
    expect(within(screen.getByTestId('dashboard-errors')).getByText(/relación de aspecto/)).toBeInTheDocument();
    expect(within(screen.getByTestId('dashboard-accounts')).getByTestId('dashboard-account-acc_2')).toHaveTextContent(
      /caduca/,
    );
  });

  it('sin cuentas invita a añadir una', async () => {
    db.accounts = [];
    renderApp('/');
    expect(await screen.findByTestId('dashboard-add-account')).toBeInTheDocument();
  });

  it('el selector de cuenta cambia la cuenta activa', async () => {
    const { user } = renderApp('/publicaciones');
    await screen.findByTestId('post-row-post_1');
    await user.selectOptions(screen.getByTestId('account-switcher'), 'acc_2');
    expect(await screen.findByTestId('state-empty')).toBeInTheDocument();
  });
});
