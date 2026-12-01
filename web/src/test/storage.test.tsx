import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CleanupItem } from '../api/types';
import { db } from '../mocks/db';
import { renderApp } from './utils';

const DAY = 86_400_000;
const item = (id: string, ageDays: number, sizeBytes: number): CleanupItem => ({
  id,
  kind: 'image',
  filename: `${id}.jpg`,
  sizeBytes,
  createdAt: new Date(Date.now() - ageDays * DAY).toISOString(),
  reason: 'old_post',
  referenceAt: new Date(Date.now() - ageDays * DAY).toISOString(),
});

describe('aviso de almacenamiento', () => {
  it('no se muestra con nivel ok', async () => {
    renderApp('/');
    await screen.findByTestId('current-user');
    await waitFor(() => expect(screen.queryByTestId('storage-alert')).not.toBeInTheDocument());
  });

  it('se muestra con nivel warning y critical, con enlace a Ajustes', async () => {
    db.storage = { ...db.storage, level: 'warning', reasons: ['Quedan pocos GB'] };
    const first = renderApp('/');
    const alert = await screen.findByTestId('storage-alert');
    expect(alert).toHaveAttribute('data-level', 'warning');
    expect(alert).toHaveTextContent('Quedan pocos GB');
    expect(within(alert).getByRole('link')).toHaveAttribute('href', '/ajustes/almacenamiento');
    first.unmount();

    db.storage = { ...db.storage, level: 'critical', reasons: ['Disco casi lleno'] };
    renderApp('/');
    expect(await screen.findByTestId('storage-alert')).toHaveAttribute('data-level', 'critical');
  });
});

describe('Ajustes → Almacenamiento', () => {
  it('muestra el uso y el disco', async () => {
    renderApp('/ajustes/almacenamiento');
    expect(await screen.findByTestId('storage-uploads')).toHaveTextContent('12 archivos');
    expect(screen.getByTestId('storage-disk')).toHaveTextContent('70');
  });

  it('vista previa, confirmación y borrado', async () => {
    db.cleanupItems = [item('med_1', 100, 2_000_000), item('med_2', 120, 3_000_000), item('med_3', 10, 500_000)];
    const { user } = renderApp('/ajustes/almacenamiento');
    await screen.findByTestId('storage-section');
    expect(screen.queryByTestId('cleanup-result')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByTestId('cleanup-age'), '90');
    await user.click(screen.getByTestId('cleanup-preview-button'));
    const summary = await screen.findByTestId('cleanup-summary');
    expect(summary).toHaveTextContent('2');
    expect(summary).toHaveTextContent('4.8 MB');

    // Pide confirmación antes de borrar y se puede cancelar
    await user.click(screen.getByTestId('cleanup-start'));
    const dialog = await screen.findByTestId('cleanup-confirm-dialog');
    await user.click(within(dialog).getByTestId('confirm-cancel'));
    expect(db.cleanupItems).toHaveLength(3);

    await user.click(screen.getByTestId('cleanup-start'));
    await user.click(within(await screen.findByTestId('cleanup-confirm-dialog')).getByTestId('confirm-accept'));
    await waitFor(() => expect(db.cleanupItems.map((i) => i.id)).toEqual(['med_3']));
    expect(await screen.findByTestId('toast-success')).toHaveTextContent('2 medios');
    expect(db.media.find((m) => m.id === 'med_1')?.deletedAt).toBeTruthy();
  });

  it('antigüedad personalizada y resultado vacío', async () => {
    db.cleanupItems = [item('med_1', 100, 1000)];
    const { user } = renderApp('/ajustes/almacenamiento');
    await user.selectOptions(await screen.findByTestId('cleanup-age'), 'custom');
    const input = screen.getByTestId('cleanup-custom');
    await user.clear(input);
    await user.type(input, '365');
    await user.click(screen.getByTestId('cleanup-preview-button'));
    expect(await screen.findByTestId('cleanup-empty')).toHaveTextContent('365');
  });
});

describe('publicación con medio eliminado', () => {
  it('la vista de solo lectura indica «medio eliminado»', async () => {
    const m = db.media.find((x) => x.id === 'med_1')!;
    Object.assign(m, { url: null, deletedAt: new Date().toISOString() });
    renderApp('/publicaciones/post_4');
    expect(await screen.findByTestId('media-deleted-med_1')).toHaveTextContent('Medio eliminado');
  });
});
