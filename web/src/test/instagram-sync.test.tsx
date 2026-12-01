import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { db } from '../mocks/db';
import { server } from '../mocks/server';
import { renderApp } from './utils';

function syncedAlready() {
  db.instagramMedia = [...db.instagramRemote];
  const acc = db.accounts[0];
  if (acc) acc.lastSyncAt = new Date().toISOString();
}

describe('Publicaciones de Instagram sincronizadas', () => {
  it('Cuentas: sincronizar trae las publicaciones y muestra la fecha de la última sincronización', async () => {
    const { user } = renderApp('/cuentas');
    const info = await screen.findByTestId('account-sync-acc_1');
    expect(info).toHaveTextContent(/aún no se han sincronizado/);
    await user.click(screen.getByTestId('account-sync-btn-acc_1'));
    await waitFor(() => expect(screen.getByTestId('account-sync-acc_1')).toHaveTextContent(/sincronizadas:/));
    expect(db.instagramMedia).toHaveLength(2);
  });

  it('Cuentas: muestra el error de la última sincronización', async () => {
    const acc = db.accounts[0];
    if (acc) Object.assign(acc, { lastSyncAt: new Date().toISOString(), lastSyncError: 'Límite de la API alcanzado' });
    renderApp('/cuentas');
    expect(await screen.findByTestId('account-sync-error-acc_1')).toHaveTextContent('Límite de la API alcanzado');
  });

  it('Publicaciones: mezcla las de Instagram con miniatura, distintivo y enlace, sin acciones de edición', async () => {
    syncedAlready();
    renderApp('/publicaciones');
    const row = await screen.findByTestId('ig-row-ig_1');
    expect(within(row).getByTestId('source-badge')).toHaveTextContent('Instagram');
    expect(within(row).getByTestId('ig-thumb-ig_1')).toBeInTheDocument();
    expect(within(row).getByTestId('ig-permalink-ig_1')).toHaveAttribute('href', 'https://www.instagram.com/p/ig_1/');
    expect(within(row).queryByText('Editar')).not.toBeInTheDocument();
    expect(within(row).queryByText('Cancelar')).not.toBeInTheDocument();
    expect(within(row).queryByText('Reintentar')).not.toBeInTheDocument();
    expect(within(row).queryByText('Eliminar')).not.toBeInTheDocument();
    expect(screen.getByTestId('post-row-post_1')).toBeInTheDocument();
  });

  it('Publicaciones: el filtro de origen separa las creadas en la app de las de Instagram', async () => {
    syncedAlready();
    const { user } = renderApp('/publicaciones');
    await screen.findByTestId('ig-row-ig_1');
    await user.selectOptions(screen.getByTestId('filter-source'), 'instagram');
    await waitFor(() => expect(screen.queryByTestId('post-row-post_1')).not.toBeInTheDocument());
    expect(screen.getByTestId('ig-row-ig_2')).toBeInTheDocument();
    await user.selectOptions(screen.getByTestId('filter-source'), 'app');
    await waitFor(() => expect(screen.queryByTestId('ig-row-ig_1')).not.toBeInTheDocument());
    expect(await screen.findByTestId('post-row-post_1')).toBeInTheDocument();
  });

  it('Publicaciones: ocultan las de Instagram al filtrar por un estado distinto de publicada', async () => {
    syncedAlready();
    const { user } = renderApp('/publicaciones');
    await screen.findByTestId('ig-row-ig_1');
    await user.selectOptions(screen.getByTestId('filter-status'), 'scheduled');
    await waitFor(() => expect(screen.queryByTestId('ig-row-ig_1')).not.toBeInTheDocument());
  });

  it('Publicaciones: sin sincronizar y sin publicaciones, explica cómo traerlas', async () => {
    db.posts = [];
    renderApp('/publicaciones?source=instagram');
    expect(await screen.findByTestId('posts-not-synced')).toHaveTextContent(/Sincronizar publicaciones/);
  });

  it('Panel: las de Instagram salen en "Últimas publicadas"', async () => {
    syncedAlready();
    renderApp('/');
    const section = await screen.findByTestId('dashboard-published');
    expect(await within(section).findByTestId('ig-summary-ig_1')).toHaveTextContent('Instagram');
  });

  it('Calendario: muestra las de Instagram como enlace externo', async () => {
    syncedAlready();
    const day = new Date().toISOString();
    db.instagramMedia = db.instagramMedia.map((m) => ({ ...m, publishedAt: day }));
    renderApp('/calendario');
    const chip = await screen.findByTestId('calendar-ig-ig_1');
    expect(chip).toHaveAttribute('href', 'https://www.instagram.com/p/ig_1/');
    expect(chip).toHaveAttribute('data-source', 'instagram');
  });

  it('Publicaciones: un error al cargar las de Instagram se muestra', async () => {
    server.use(http.get('/api/instagram-media', () => HttpResponse.json({ error: { code: 'X', message: 'fallo' } }, { status: 422 })));
    renderApp('/publicaciones');
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
