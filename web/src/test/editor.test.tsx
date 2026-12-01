import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { addDays } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { HttpResponse, http } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '../mocks/server';
import { renderApp } from './utils';

// En jsdom no se pueden medir imágenes: simulamos una foto cuadrada válida.
vi.mock('../lib/probe', () => ({
  createPreviewUrl: () => null,
  probeFile: () => Promise.resolve({ width: 1080, height: 1080, durationSec: null }),
}));

// jsdom + Vitest no pueden serializar un File en multipart a través de XMLHttpRequest (la petición
// se queda colgada), así que la subida se simula: progreso + alta del medio en la BD simulada.
vi.mock('../api/endpoints', async (importOriginal) => {
  const original = await importOriginal<typeof import('../api/endpoints')>();
  const { db, nextId } = await import('../mocks/db');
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
          kind: file.type.startsWith('video/') ? ('video' as const) : ('image' as const),
          mimeType: file.type,
          sizeBytes: file.size,
          width: null,
          height: null,
          durationSec: null,
          url: `/media/${file.name}`,
          createdAt: new Date().toISOString(),
          deletedAt: null,
        };
        db.media.push(media);
        return media;
      })(),
    }),
  };
});

const jpeg =(name = 'foto.jpg') => new File(['x'.repeat(1024)], name, { type: 'image/jpeg' });

function capturePosts() {
  const bodies: Record<string, unknown>[] = [];
  server.events.on('request:start', async ({ request }) => {
    const path = new URL(request.url).pathname;
    if (['POST', 'PATCH'].includes(request.method) && path.startsWith('/api/posts'))
      bodies.push({ method: request.method, path, ...((await request.clone().json().catch(() => ({}))) as object) });
  });
  return bodies;
}

async function openEditor(path = '/publicaciones/nueva') {
  const utils = renderApp(path);
  await screen.findByTestId('post-editor-form');
  return utils;
}

async function upload(user: ReturnType<typeof renderApp>['user'], count: number) {
  const files = Array.from({ length: count }, (_, i) => jpeg(`foto-${i + 1}.jpg`));
  await user.upload(screen.getByTestId('media-input'), files);
  await waitFor(() => expect(screen.getAllByTestId(/^media-item-/)).toHaveLength(count));
  await waitFor(() => expect(screen.queryAllByTestId(/^media-progress-/)).toHaveLength(0));
}

/** Fecha y hora (Europe/Madrid) dentro de N días. */
function madridInputs(days: number, time = '10:30') {
  const date = formatInTimeZone(addDays(new Date(), days), 'Europe/Madrid', 'yyyy-MM-dd');
  return { date, time, iso: fromZonedTime(`${date}T${time}:00`, 'Europe/Madrid').toISOString() };
}

describe('Editor: validación del texto', () => {
  it('cuenta caracteres y marca error por encima de 2.200', async () => {
    await openEditor();
    const caption = screen.getByTestId('editor-caption');
    fireEvent.change(caption, { target: { value: 'a'.repeat(2200) } });
    expect(await screen.findByTestId('counter-chars')).toHaveTextContent('2200/2200');
    expect(screen.queryByTestId('error-post-caption')).not.toBeInTheDocument();

    fireEvent.change(caption, { target: { value: 'a'.repeat(2201) } });
    expect(await screen.findByTestId('error-post-caption')).toHaveTextContent('máximo de 2200 caracteres');
    expect(screen.getByTestId('counter-chars')).toHaveAttribute('data-over', 'true');
  });

  it('limita los hashtags a 30 y las menciones a 20', async () => {
    await openEditor();
    const caption = screen.getByTestId('editor-caption');
    const tags = (n: number) => Array.from({ length: n }, (_, i) => `#tag${i}`).join(' ');
    const mentions = (n: number) => Array.from({ length: n }, (_, i) => `@user${i}`).join(' ');

    fireEvent.change(caption, { target: { value: tags(30) } });
    await waitFor(() => expect(screen.getByTestId('counter-hashtags')).toHaveTextContent('30/30'));
    expect(screen.queryByTestId('error-post-caption')).not.toBeInTheDocument();

    fireEvent.change(caption, { target: { value: tags(31) } });
    expect(await screen.findByTestId('error-post-caption')).toHaveTextContent('Máximo 30 hashtags');

    fireEvent.change(caption, { target: { value: mentions(21) } });
    expect(await screen.findByTestId('error-post-caption')).toHaveTextContent('Máximo 20 menciones');
    expect(screen.getByTestId('counter-mentions')).toHaveTextContent('21/20');
  });

  it('no envía si el texto no es válido', async () => {
    const bodies = capturePosts();
    const { user } = await openEditor();
    await upload(user, 1);
    fireEvent.change(screen.getByTestId('editor-caption'), { target: { value: 'a'.repeat(2300) } });
    await user.click(screen.getByTestId('editor-save-draft'));
    expect(await screen.findByTestId('editor-form-error')).toBeInTheDocument();
    expect(bodies).toHaveLength(0);
  });
});

describe('Editor: elementos del carrusel', () => {
  it('exige al menos 2 elementos', async () => {
    const bodies = capturePosts();
    const { user } = await openEditor();
    await user.click(screen.getByTestId('editor-type-carousel'));
    await upload(user, 1);
    expect(await screen.findByTestId('error-media')).toHaveTextContent('al menos 2 elementos');
    const { date, time } = madridInputs(5);
    fireEvent.change(screen.getByTestId('editor-date'), { target: { value: date } });
    fireEvent.change(screen.getByTestId('editor-time'), { target: { value: time } });
    await user.click(screen.getByTestId('editor-schedule'));
    expect(await screen.findByTestId('editor-form-error')).toHaveTextContent('Revisa los archivos');
    expect(bodies).toHaveLength(0);
  });

  it('admite como máximo 10 elementos', async () => {
    const { user } = await openEditor();
    await user.click(screen.getByTestId('editor-type-carousel'));
    await upload(user, 11);
    expect(await screen.findByTestId('error-media')).toHaveTextContent('como máximo 10 elementos');
    await user.click(screen.getByTestId('media-remove-10'));
    await waitFor(() => expect(screen.queryByTestId('error-media')).not.toBeInTheDocument());
  });

  it('permite reordenar y envía los mediaIds en el nuevo orden', async () => {
    const bodies = capturePosts();
    const { user } = await openEditor();
    await user.click(screen.getByTestId('editor-type-carousel'));
    await upload(user, 3);
    expect(within(screen.getByTestId('media-item-0')).getByText('foto-1.jpg')).toBeInTheDocument();
    await user.click(screen.getByTestId('media-down-0'));
    expect(within(screen.getByTestId('media-item-0')).getByText('foto-2.jpg')).toBeInTheDocument();
    expect(within(screen.getByTestId('media-item-1')).getByText('foto-1.jpg')).toBeInTheDocument();
    await user.click(screen.getByTestId('editor-save-draft'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    const ids = bodies[0]?.mediaIds as string[];
    expect(ids).toHaveLength(3);
    // El orden enviado sigue la lista (los ids se asignan por orden de subida).
    const numeric = ids.map((id) => Number(id.split('_')[1]));
    expect(numeric[0]).toBeGreaterThan(numeric[1] as number);
  });

  it('rechaza formatos no admitidos sin subirlos', async () => {
    await openEditor();
    fireEvent.change(screen.getByTestId('media-input'), {
      target: { files: [new File(['x'], 'dibujo.png', { type: 'image/png' })] },
    });
    expect(await screen.findByTestId('media-error-0')).toHaveTextContent('Formato no admitido');
  });
});

describe('Editor: programar y publicar', () => {
  it('no permite programar en el pasado', async () => {
    const bodies = capturePosts();
    const { user } = await openEditor();
    await upload(user, 1);
    const { date } = madridInputs(-1);
    fireEvent.change(screen.getByTestId('editor-date'), { target: { value: date } });
    fireEvent.change(screen.getByTestId('editor-time'), { target: { value: '10:00' } });
    expect(await screen.findByTestId('error-scheduledAt')).toHaveTextContent('al menos 2 minutos en el futuro');
    await user.click(screen.getByTestId('editor-schedule'));
    expect(bodies).toHaveLength(0);
  });

  it('pide fecha y hora al programar sin ellas', async () => {
    const { user } = await openEditor();
    await upload(user, 1);
    await user.click(screen.getByTestId('editor-schedule'));
    expect(await screen.findByTestId('error-scheduledAt')).toHaveTextContent('Indica la fecha y la hora');
  });

  it('programa convirtiendo la hora de la cuenta (Europe/Madrid) a UTC y muestra la hora local', async () => {
    const bodies = capturePosts();
    const { user, router } = await openEditor();
    await upload(user, 1);
    fireEvent.change(screen.getByTestId('editor-caption'), { target: { value: 'Hola #mundo @mi_cuenta' } });
    const { date, time, iso } = madridInputs(10);
    fireEvent.change(screen.getByTestId('editor-date'), { target: { value: date } });
    fireEvent.change(screen.getByTestId('editor-time'), { target: { value: time } });
    // Los tests se ejecutan con TZ=UTC: la hora local difiere de la de la cuenta.
    expect(await screen.findByTestId('editor-local-time')).toHaveTextContent('UTC');

    await user.click(screen.getByTestId('editor-schedule'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      method: 'POST',
      path: '/api/posts',
      accountId: 'acc_1',
      type: 'image',
      caption: 'Hola #mundo @mi_cuenta',
      action: 'schedule',
      scheduledAt: iso,
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/calendario'));
  });

  it('publica ahora tras confirmar', async () => {
    const bodies = capturePosts();
    const { user, router } = await openEditor();
    await upload(user, 1);
    await user.click(screen.getByTestId('editor-publish-now'));
    const dialog = await screen.findByTestId('publish-confirm-dialog');
    expect(bodies).toHaveLength(0);

    // Cancelar no publica.
    await user.click(within(dialog).getByTestId('confirm-cancel'));
    expect(screen.queryByTestId('publish-confirm-dialog')).not.toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.click(screen.getByTestId('editor-publish-now'));
    await user.click(within(await screen.findByTestId('publish-confirm-dialog')).getByTestId('confirm-accept'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ method: 'POST', action: 'publish_now', scheduledAt: null });
    await waitFor(() => expect(router.state.location.pathname).toBe('/publicaciones'));
  });

  it('muestra en su campo los errores 422 del servidor', async () => {
    server.use(
      http.post('/api/posts', () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Revisa los campos marcados.',
              details: [
                { field: 'caption', message: 'El servidor rechaza este texto.' },
                { field: 'scheduledAt', message: 'Hora no disponible.' },
                { field: 'mediaIds', message: 'Medio no válido para Instagram.' },
              ],
            },
          },
          { status: 422 },
        ),
      ),
    );
    const { user } = await openEditor();
    await upload(user, 1);
    const { date, time } = madridInputs(3);
    fireEvent.change(screen.getByTestId('editor-date'), { target: { value: date } });
    fireEvent.change(screen.getByTestId('editor-time'), { target: { value: time } });
    await user.click(screen.getByTestId('editor-schedule'));
    expect(await screen.findByTestId('error-post-caption')).toHaveTextContent('El servidor rechaza este texto.');
    expect(screen.getByTestId('error-scheduledAt')).toHaveTextContent('Hora no disponible.');
    expect(screen.getByTestId('error-media')).toHaveTextContent('Medio no válido para Instagram.');
  });

  it('edita una publicación programada existente con PATCH', async () => {
    const bodies = capturePosts();
    const { user } = await openEditor('/publicaciones/post_1');
    const caption = screen.getByTestId('editor-caption');
    expect(caption).toHaveValue('Atardecer en la playa #viajes #verano');
    expect(screen.getByTestId('editor-date')).not.toHaveValue('');
    fireEvent.change(caption, { target: { value: 'Texto nuevo' } });
    await user.click(screen.getByTestId('editor-schedule'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ method: 'PATCH', path: '/api/posts/post_1', caption: 'Texto nuevo', mediaIds: ['med_1'], action: 'schedule' });
  });

  it('muestra en solo lectura una publicación ya publicada', async () => {
    renderApp('/publicaciones/post_4');
    expect(await screen.findByTestId('post-readonly')).toHaveTextContent('Ver en Instagram');
  });

  it('publicar ahora sobre una existente guarda y publica con un único PATCH con action', async () => {
    const bodies = capturePosts();
    const { user, router } = await openEditor('/publicaciones/post_1');
    await user.click(screen.getByTestId('editor-publish-now'));
    await user.click(within(await screen.findByTestId('publish-confirm-dialog')).getByTestId('confirm-accept'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ method: 'PATCH', path: '/api/posts/post_1', action: 'publish_now', scheduledAt: null });
    await waitFor(() => expect(router.state.location.pathname).toBe('/publicaciones'));
  });
});

describe('Editor: texto alternativo y colaboradores', () => {
  it('envía altText y colaboradores en una imagen', async () => {
    const bodies = capturePosts();
    const { user } = await openEditor();
    await upload(user, 1);
    await user.type(screen.getByTestId('editor-alt-text'), 'Una playa al amanecer');
    await user.type(screen.getByTestId('editor-collaborators'), '@ana, beto');
    await user.click(screen.getByTestId('editor-save-draft'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({
      action: 'draft',
      altText: 'Una playa al amanecer',
      collaborators: ['ana', 'beto'],
    });
  });

  it('rechaza más de 3 colaboradores y oculta los campos en stories', async () => {
    const bodies = capturePosts();
    const { user } = await openEditor();
    await user.type(screen.getByTestId('editor-collaborators'), '@a @b @c @d');
    await user.click(screen.getByTestId('editor-save-draft'));
    expect(await screen.findByText(/Máximo 3 colaboradores/)).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.click(screen.getByTestId('editor-type-story'));
    expect(screen.queryByTestId('editor-collaborators')).not.toBeInTheDocument();
    expect(screen.queryByTestId('editor-alt-text')).not.toBeInTheDocument();
  });
});
