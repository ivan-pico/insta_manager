import { render, screen } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { absoluteUrl, apiRequest, fetchMe } from '../api/client';
import { AppProviders, createQueryClient, routes } from '../app';
import { getBasePath, withBasePath } from '../lib/basePath';
import { server } from '../mocks/server';

afterEach(() => {
  delete window.__BASE_PATH__;
});

describe('basePath', () => {
  it('sin subruta no cambia nada', () => {
    expect(getBasePath()).toBe('');
    expect(withBasePath('/api/posts')).toBe('/api/posts');
    expect(absoluteUrl('/api/posts')).toBe(`${window.location.origin}/api/posts`);
  });

  it('normaliza y antepone la subruta', () => {
    window.__BASE_PATH__ = '/insta/';
    expect(getBasePath()).toBe('/insta');
    expect(withBasePath('/api/posts')).toBe('/insta/api/posts');
    expect(withBasePath('https://otro.example/x')).toBe('https://otro.example/x');
    window.__BASE_PATH__ = '';
    expect(getBasePath()).toBe('');
  });

  it('el cliente de la API llama bajo el prefijo (GET, mutaciones con CSRF y query)', async () => {
    window.__BASE_PATH__ = '/insta';
    const seen: string[] = [];
    server.use(
      http.get('/insta/api/auth/me', ({ request }) => {
        seen.push(new URL(request.url).pathname);
        return HttpResponse.json({ user: { id: 'u', username: 'admin' }, csrfToken: 'tok' });
      }),
      http.post('/insta/api/things', ({ request }) => {
        seen.push(`${new URL(request.url).pathname} csrf=${request.headers.get('X-CSRF-Token')}`);
        return HttpResponse.json({ ok: true });
      }),
      http.get('/insta/api/q', ({ request }) => {
        seen.push(new URL(request.url).pathname + new URL(request.url).search);
        return HttpResponse.json({ ok: true });
      }),
    );
    await fetchMe();
    await apiRequest('/api/things', { method: 'POST', body: {} });
    await apiRequest('/api/q', { query: { a: '1' } });
    expect(seen).toEqual(['/insta/api/auth/me', '/insta/api/things csrf=tok', '/insta/api/q?a=1']);
  });

  it('el router usa basename: los enlaces llevan el prefijo', async () => {
    window.__BASE_PATH__ = '/insta';
    server.use(
      http.get('/insta/api/auth/me', () =>
        HttpResponse.json({ user: { id: 'usr_1', username: 'admin' }, csrfToken: 'x' }),
      ),
      http.get('/insta/api/accounts', () => HttpResponse.json({ accounts: [] })),
      http.get('/insta/api/storage', () => new HttpResponse(null, { status: 404 })),
      http.get('/insta/api/posts', () => HttpResponse.json({ posts: [] })),
    );
    const router = createMemoryRouter(routes, { initialEntries: ['/insta/cuentas'], basename: '/insta' });
    render(
      <AppProviders client={createQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );
    const link = await screen.findByTestId('nav-calendar');
    expect(link).toHaveAttribute('href', '/insta/calendario');
    expect(router.state.location.pathname).toBe('/insta/cuentas');
  });
});
