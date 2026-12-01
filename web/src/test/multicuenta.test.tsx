import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { db } from '../mocks/db';
import { renderApp } from './utils';

// Igual que en editor.test.tsx: jsdom no puede subir un File por XMLHttpRequest.
vi.mock('../lib/probe', () => ({
  createPreviewUrl: () => null,
  probeFile: () => Promise.resolve({ width: 1080, height: 1080, durationSec: null }),
}));
vi.mock('../api/endpoints', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/endpoints')>();
  const { db: mockDb, nextId } = await import('../mocks/db');
  return {
    ...original,
    uploadMedia: (file: File, onProgress?: (p: number) => void, accountId?: string) => ({
      abort: () => undefined,
      promise: (async () => {
        onProgress?.(50);
        await Promise.resolve();
        const media = {
          id: nextId('med'),
          accountId: accountId ?? null,
          kind: 'image' as const,
          mimeType: file.type,
          sizeBytes: file.size,
          width: null,
          height: null,
          durationSec: null,
          url: `/media/${file.name}`,
          createdAt: new Date().toISOString(),
          deletedAt: null,
        };
        mockDb.media.push(media);
        return media;
      })(),
    }),
  };
});

const jpeg = (name = 'foto.jpg') => new File(['x'.repeat(1024)], name, { type: 'image/jpeg' });

function postOf(accountId: string, id: string, caption: string) {
  const base = db.posts[0];
  if (!base) throw new Error('sin datos');
  return { ...base, id, accountId, caption, status: 'scheduled' as const, mediaIds: [] };
}

describe('Multicuenta (v0.3.0)', () => {
  it('BUG-MC-1: el error ACCOUNT_DUPLICATE se muestra en el formulario, en el campo del ID', async () => {
    const { user } = renderApp('/cuentas');
    await user.click(await screen.findByTestId('account-add'));
    const form = await screen.findByTestId('account-form');
    await user.type(within(form).getByLabelText('Nombre interno'), 'Repetida');
    await user.type(within(form).getByLabelText('ID de usuario de Instagram'), '17841400000000001');
    await user.type(within(form).getByLabelText('App ID'), '111');
    await user.type(within(form).getByLabelText('App Secret'), 's');
    await user.type(within(form).getByLabelText('Token de acceso'), 't');
    await user.click(within(form).getByTestId('account-save'));
    expect(await screen.findByTestId('account-form-error')).toHaveTextContent(/Ya existe una cuenta con ese ID/);
    expect(within(form).getByTestId('error-acc-igUserId')).toHaveTextContent(/Cuenta principal/);
    expect(db.accounts).toHaveLength(2);
  });

  it('BUG-MC-2: la web sube los medios con la cuenta elegida en el editor', async () => {
    const { user } = renderApp('/publicaciones/nueva');
    await screen.findByTestId('post-editor-form');
    await user.selectOptions(screen.getByTestId('editor-account'), 'acc_2');
    await user.upload(screen.getByTestId('media-input'), jpeg());
    await waitFor(() => expect(db.media.some((m) => m.accountId === 'acc_2')).toBe(true));
  });

  it('BUG-MC-2: al cambiar de cuenta se quitan los archivos subidos para la anterior', async () => {
    const { user } = renderApp('/publicaciones/nueva');
    await screen.findByTestId('post-editor-form');
    await user.upload(screen.getByTestId('media-input'), jpeg());
    await waitFor(() => expect(screen.getAllByTestId(/^media-item-/)).toHaveLength(1));
    await waitFor(() => expect(screen.queryAllByTestId(/^media-progress-/)).toHaveLength(0));
    await user.selectOptions(screen.getByTestId('editor-account'), 'acc_2');
    await waitFor(() => expect(screen.queryAllByTestId(/^media-item-/)).toHaveLength(0));
    expect(await screen.findByText(/subió para otra cuenta/)).toBeInTheDocument();
  });

  it('BUG-MC-4: borrar una cuenta avisa de las publicaciones pendientes y los medios', async () => {
    const { user } = renderApp('/cuentas');
    await user.click(await screen.findByTestId('account-delete-acc_1'));
    const usage = await screen.findByTestId('account-delete-usage-acc_1');
    // post_1, post_2, post_3, post_5 (fallida) pendientes; post_4 publicada; 4 medios.
    expect(within(usage).getByTestId('account-usage-pending-acc_1')).toHaveTextContent('4 publicaciones pendientes');
    expect(within(usage).getByTestId('account-usage-media-acc_1')).toHaveTextContent('4 medios');
    await user.click(screen.getByTestId('confirm-accept'));
    await waitFor(() => expect(db.accounts.map((a) => a.id)).toEqual(['acc_2']));
    expect(db.media).toHaveLength(0);
  });

  it('«Todas las cuentas» muestra Publicaciones con el nombre de la cuenta en cada elemento', async () => {
    db.posts.push(postOf('acc_2', 'post_b', 'Publicación de la tienda'));
    const { user } = renderApp('/publicaciones');
    await screen.findByTestId('post-row-post_1');
    expect(screen.queryByTestId('post-row-post_b')).not.toBeInTheDocument();
    await user.selectOptions(screen.getByTestId('account-switcher'), 'all');
    expect(await screen.findByTestId('post-row-post_b')).toBeInTheDocument();
    expect(screen.getByTestId('post-account-post_b')).toHaveTextContent('@mi_tienda');
    expect(screen.getByTestId('post-account-post_1')).toHaveTextContent('@mi_cuenta');
    expect(localStorage.getItem('im.activeAccountId')).toBe('all');
  });

  it('«Todas las cuentas» en el Panel y el Calendario', async () => {
    db.posts.push({ ...postOf('acc_2', 'post_b', 'Publicación de la tienda'), scheduledAt: new Date(Date.now() + 2 * 3600_000).toISOString() });
    localStorage.setItem('im.activeAccountId', 'all');
    const panel = renderApp('/');
    expect(await screen.findByRole('heading', { name: /Todas las cuentas/ })).toBeInTheDocument();
    const upcoming = await screen.findByTestId('dashboard-upcoming');
    expect(await within(upcoming).findByTestId('account-tag-post_b')).toHaveTextContent('@mi_tienda');
    expect(within(upcoming).getByTestId('account-tag-post_1')).toHaveTextContent('@mi_cuenta');
    panel.unmount();

    db.posts[0] = { ...postOf('acc_1', 'post_1', 'Atardecer'), scheduledAt: new Date(Date.now() + 2 * 3600_000).toISOString() };
    renderApp('/calendario');
    expect(await screen.findByTestId('calendar-account-post_b')).toHaveTextContent('@mi_tienda');
  });

  it('muestra «Todas las cuentas» en el selector solo si hay más de una cuenta', async () => {
    db.accounts = db.accounts.slice(0, 1);
    renderApp('/');
    const select = (await screen.findByTestId('account-switcher')) as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['acc_1']);
  });

  it('el editor avisa y bloquea programar/publicar en cuentas sin verificar o en error', async () => {
    const acc = db.accounts[0];
    if (acc) Object.assign(acc, { status: 'error', lastError: 'Token inválido' });
    const { user } = renderApp('/publicaciones/nueva');
    const alert = await screen.findByTestId('editor-account-not-ready');
    expect(alert).toHaveTextContent(/está en error/);
    expect(screen.getByTestId('editor-schedule')).toBeDisabled();
    expect(screen.getByTestId('editor-publish-now')).toBeDisabled();
    expect(screen.getByTestId('editor-save-draft')).toBeEnabled();
    await user.selectOptions(screen.getByTestId('editor-account'), 'acc_2');
    await waitFor(() => expect(screen.queryByTestId('editor-account-not-ready')).not.toBeInTheDocument());
    expect(screen.getByTestId('editor-schedule')).toBeEnabled();
  });

  it('una cuenta en pausa por rate limit lo indica en Cuentas', async () => {
    const acc = db.accounts[0];
    if (acc) Object.assign(acc, { pausedUntil: new Date(Date.now() + 3600_000).toISOString(), pauseReason: 'Rate limit' });
    renderApp('/cuentas');
    expect(await screen.findByTestId('account-paused-acc_1')).toHaveTextContent(/en pausa/);
  });
});
