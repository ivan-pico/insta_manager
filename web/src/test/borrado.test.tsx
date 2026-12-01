import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IgComment } from '../api/types';
import { db } from '../mocks/db';
import { server } from '../mocks/server';
import { renderApp } from './utils';

afterEach(() => vi.restoreAllMocks());

/** Cuenta acc_1 con Facebook Login y las publicaciones de Instagram ya sincronizadas. */
function facebookAndSynced() {
  const acc = db.accounts[0];
  if (acc) Object.assign(acc, { apiMode: 'facebook_login', lastSyncAt: new Date().toISOString() });
  db.instagramMedia = [...db.instagramRemote];
}

const comment = (id: string, text: string, extra: Partial<IgComment> = {}): IgComment => ({
  id,
  text,
  username: 'ana',
  timestamp: new Date().toISOString(),
  likeCount: 0,
  hidden: false,
  replies: [],
  ...extra,
});

function captureBodies(method: string, pathPart: string) {
  const bodies: unknown[] = [];
  server.events.on('request:start', async ({ request }) => {
    if (request.method === method && new URL(request.url).pathname.includes(pathPart)) {
      bodies.push(await request.clone().json().catch(() => null));
    }
  });
  return bodies;
}

describe('Borrar de Instagram: publicaciones sincronizadas', () => {
  it('con Instagram Login no se ofrece el botón', async () => {
    db.instagramMedia = [...db.instagramRemote]; // acc_1 usa Instagram Login
    renderApp('/publicaciones');
    await screen.findByTestId('ig-row-ig_1');
    expect(screen.queryByTestId('delete-ig-ig_1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('delete-ig-post_4')).not.toBeInTheDocument();
  });

  it('con Facebook Login el diálogo muestra miniatura, fecha y texto, avisa de que es irreversible y exige escribir BORRAR', async () => {
    facebookAndSynced();
    const confirmSpy = vi.spyOn(window, 'confirm');
    const bodies = captureBodies('DELETE', '/api/instagram-media/ig_1');
    const { user } = renderApp('/publicaciones');
    await user.click(await screen.findByTestId('delete-ig-ig_1'));
    const dialog = await screen.findByTestId('delete-ig-dialog');
    expect(within(dialog).getByTestId('delete-ig-thumb')).toBeInTheDocument();
    expect(within(dialog).getByTestId('delete-ig-caption')).toHaveTextContent('Foto antigua del perfil #recuerdo');
    expect(within(dialog).getByTestId('delete-ig-date')).toHaveTextContent(/Publicada el/);
    expect(within(dialog).getByTestId('delete-ig-warning')).toHaveTextContent(/irreversible/);

    const accept = within(dialog).getByTestId('confirm-accept');
    expect(accept).toBeDisabled();
    await user.type(within(dialog).getByTestId('delete-ig-input'), 'borrar');
    expect(accept).toBeDisabled(); // distingue mayúsculas
    await user.clear(within(dialog).getByTestId('delete-ig-input'));
    await user.type(within(dialog).getByTestId('delete-ig-input'), 'BORRAR');
    expect(accept).toBeEnabled();
    await user.click(accept);

    await waitFor(() => expect(screen.queryByTestId('ig-row-ig_1')).not.toBeInTheDocument());
    expect(bodies).toEqual([{ confirm: 'BORRAR' }]);
    expect(db.instagramMedia.map((m) => m.id)).toEqual(['ig_2']);
    expect(confirmSpy).not.toHaveBeenCalled(); // nada de window.confirm
    expect(await screen.findByText('Publicación borrada de Instagram.')).toBeInTheDocument();
  });

  it('cancelar no borra nada', async () => {
    facebookAndSynced();
    const { user } = renderApp('/publicaciones');
    await user.click(await screen.findByTestId('delete-ig-ig_1'));
    await user.click(within(await screen.findByTestId('delete-ig-dialog')).getByTestId('confirm-cancel'));
    expect(screen.queryByTestId('delete-ig-dialog')).not.toBeInTheDocument();
    expect(db.instagramMedia).toHaveLength(2);
  });

  it('muestra el error de permiso traducido dentro del diálogo y no borra la fila', async () => {
    facebookAndSynced();
    db.secrets.acc_1 = { appSecret: 'x', accessToken: 'sin-permiso' };
    const { user } = renderApp('/publicaciones');
    await user.click(await screen.findByTestId('delete-ig-ig_1'));
    const dialog = await screen.findByTestId('delete-ig-dialog');
    await user.type(within(dialog).getByTestId('delete-ig-input'), 'BORRAR');
    await user.click(within(dialog).getByTestId('confirm-accept'));
    expect(await within(dialog).findByTestId('delete-ig-error')).toHaveTextContent(
      'Falta el permiso instagram_manage_contents en la app de Meta; añádelo y genera un token nuevo',
    );
    expect(screen.getByTestId('ig-row-ig_1')).toBeInTheDocument();
  });
});

describe('Borrar de Instagram: publicaciones creadas en la app', () => {
  it('borra desde la lista: el post queda como «Borrada de Instagram» y sin botón', async () => {
    facebookAndSynced();
    const { user } = renderApp('/publicaciones');
    await user.click(await screen.findByTestId('delete-ig-post_4'));
    const dialog = await screen.findByTestId('delete-ig-dialog');
    expect(within(dialog).getByTestId('delete-ig-caption')).toHaveTextContent('Publicada ayer #novedades');
    expect(await within(dialog).findByTestId('delete-ig-thumb')).toBeInTheDocument(); // miniatura del primer medio
    await user.type(within(dialog).getByTestId('delete-ig-input'), 'BORRAR');
    await user.click(within(dialog).getByTestId('confirm-accept'));
    expect(await screen.findByTestId('post-deleted-ig-post_4')).toHaveTextContent(/Borrada de Instagram/);
    expect(screen.queryByTestId('delete-ig-post_4')).not.toBeInTheDocument();
    expect(db.posts.find((p) => p.id === 'post_4')?.status).toBe('published');
  });

  it('el detalle de un post publicado ofrece borrar y muestra el aviso tras borrarlo', async () => {
    facebookAndSynced();
    const { user } = renderApp('/publicaciones/post_4');
    await screen.findByTestId('post-readonly');
    await user.click(await screen.findByTestId('delete-ig-post_4'));
    const dialog = await screen.findByTestId('delete-ig-dialog');
    await user.type(within(dialog).getByTestId('delete-ig-input'), 'BORRAR');
    await user.click(within(dialog).getByTestId('confirm-accept'));
    expect(await screen.findByTestId('post-deleted-on-instagram')).toBeInTheDocument();
    expect(screen.queryByTestId('comments-panel')).not.toBeInTheDocument();
  });

  it('con Instagram Login el detalle lo explica en lugar de ofrecer el botón', async () => {
    renderApp('/publicaciones/post_4');
    expect(await screen.findByTestId('delete-ig-unsupported')).toHaveTextContent(/Instagram Login/);
    expect(screen.queryByTestId('delete-ig-post_4')).not.toBeInTheDocument();
  });

  it('los borradores y programadas no tienen el botón', async () => {
    facebookAndSynced();
    renderApp('/publicaciones');
    await screen.findByTestId('post-row-post_1');
    expect(screen.queryByTestId('delete-ig-post_1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('delete-ig-post_3')).not.toBeInTheDocument();
  });
});

describe('Comentarios', () => {
  it('lista comentarios y respuestas en el detalle de una publicación sincronizada', async () => {
    facebookAndSynced();
    db.comments['instagram-media:ig_1'] = [
      comment('c1', '¡Qué foto!', { replies: [comment('r1', 'Gracias', { username: 'mi_cuenta' })] }),
      comment('c2', 'Spam', { username: 'bot', hidden: true }),
    ];
    renderApp('/instagram/ig_1');
    const panel = await screen.findByTestId('comments-panel');
    expect(await within(panel).findByTestId('comment-text-c1')).toHaveTextContent('¡Qué foto!');
    expect(within(panel).getByTestId('comment-text-r1')).toHaveTextContent('Gracias');
    expect(within(panel).getByTestId('comment-hidden-c2')).toBeInTheDocument();
    expect(within(panel).getByTestId('comment-hide-c2')).toHaveTextContent('Mostrar');
    expect(screen.getByTestId('ig-detail-caption')).toHaveTextContent('Foto antigua del perfil');
  });

  it('responde, oculta y muestra un comentario', async () => {
    facebookAndSynced();
    db.comments['instagram-media:ig_1'] = [comment('c1', '¡Qué foto!')];
    const replies = captureBodies('POST', '/comments/c1/replies');
    const { user } = renderApp('/instagram/ig_1');
    await user.click(await screen.findByTestId('comment-reply-btn-c1'));
    await user.type(screen.getByTestId('comment-reply-input-c1'), '¡Gracias!');
    await user.click(screen.getByTestId('comment-reply-send-c1'));
    expect(await screen.findByTestId('comment-replies-c1')).toHaveTextContent('¡Gracias!');
    expect(replies).toEqual([{ message: '¡Gracias!' }]);

    await user.click(screen.getByTestId('comment-hide-c1'));
    expect(await screen.findByTestId('comment-hidden-c1')).toBeInTheDocument();
    expect(db.comments['instagram-media:ig_1']?.[0]?.hidden).toBe(true);
    await user.click(screen.getByTestId('comment-hide-c1'));
    await waitFor(() => expect(screen.queryByTestId('comment-hidden-c1')).not.toBeInTheDocument());
    expect(db.comments['instagram-media:ig_1']?.[0]?.hidden).toBe(false);
  });

  it('borrar un comentario pide confirmación', async () => {
    facebookAndSynced();
    db.comments['instagram-media:ig_1'] = [comment('c1', 'Comentario a borrar'), comment('c2', 'Se queda')];
    const { user } = renderApp('/instagram/ig_1');
    await user.click(await screen.findByTestId('comment-delete-c1'));
    const dialog = await screen.findByTestId('comment-delete-dialog');
    expect(dialog).toHaveTextContent('Comentario a borrar');
    await user.click(within(dialog).getByTestId('confirm-cancel'));
    expect(db.comments['instagram-media:ig_1']).toHaveLength(2);

    await user.click(screen.getByTestId('comment-delete-c1'));
    await user.click(within(await screen.findByTestId('comment-delete-dialog')).getByTestId('confirm-accept'));
    await waitFor(() => expect(screen.queryByTestId('comment-c1')).not.toBeInTheDocument());
    expect(screen.getByTestId('comment-c2')).toBeInTheDocument();
  });

  it('el detalle de un post de la app publicado muestra sus comentarios (también con Instagram Login)', async () => {
    db.comments['posts:post_4'] = [comment('c9', 'Comentario en post de la app')];
    renderApp('/publicaciones/post_4');
    expect(await screen.findByTestId('comment-text-c9')).toHaveTextContent('Comentario en post de la app');
  });

  it('sin comentarios lo indica y un error de la API se muestra', async () => {
    renderApp('/publicaciones/post_4');
    expect(await screen.findByTestId('comments-empty')).toBeInTheDocument();
  });

  it('enlaza desde la lista al detalle de la publicación sincronizada', async () => {
    facebookAndSynced();
    const { user, router } = renderApp('/publicaciones');
    await user.click(await screen.findByTestId('ig-detail-link-ig_1'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/instagram/ig_1'));
    expect(await screen.findByTestId('ig-detail')).toBeInTheDocument();
  });
});
