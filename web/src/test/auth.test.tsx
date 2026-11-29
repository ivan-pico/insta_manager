import { screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { db } from '../mocks/db';
import { server } from '../mocks/server';
import { renderApp } from './utils';

describe('Login', () => {
  it('inicia sesión y vuelve a la ruta solicitada', async () => {
    const { user, router } = renderApp('/cuentas', { loggedIn: false });

    await screen.findByTestId('login-form');
    expect(router.state.location.pathname).toBe('/login');

    await user.type(screen.getByLabelText('Usuario'), 'admin');
    await user.type(screen.getByLabelText('Contraseña'), 'admin1234');
    await user.click(screen.getByTestId('login-submit'));

    await screen.findByRole('heading', { name: 'Cuentas de Instagram' });
    expect(router.state.location.pathname).toBe('/cuentas');
    expect(screen.getByTestId('current-user')).toHaveTextContent('admin');
  });

  it('muestra un error con credenciales incorrectas', async () => {
    const { user } = renderApp('/login', { loggedIn: false });
    await user.type(await screen.findByLabelText('Usuario'), 'admin');
    await user.type(screen.getByLabelText('Contraseña'), 'mala');
    await user.click(screen.getByTestId('login-submit'));
    expect(await screen.findByTestId('login-error')).toHaveTextContent('Usuario o contraseña incorrectos');
  });

  it('valida campos vacíos sin llamar a la API', async () => {
    let called = false;
    server.use(
      http.post('/api/auth/login', () => {
        called = true;
        return HttpResponse.json({});
      }),
    );
    const { user } = renderApp('/login', { loggedIn: false });
    await user.click(await screen.findByTestId('login-submit'));
    expect(await screen.findByText('Introduce tu usuario.')).toBeInTheDocument();
    expect(called).toBe(false);
  });

  it('informa del bloqueo por demasiados intentos (429)', async () => {
    server.use(
      http.post('/api/auth/login', () =>
        HttpResponse.json({ error: { code: 'TOO_MANY_ATTEMPTS', message: 'Demasiados intentos.' } }, { status: 429 }),
      ),
    );
    const { user } = renderApp('/login', { loggedIn: false });
    await user.type(await screen.findByLabelText('Usuario'), 'admin');
    await user.type(screen.getByLabelText('Contraseña'), 'x');
    await user.click(screen.getByTestId('login-submit'));
    expect(await screen.findByTestId('login-error')).toHaveTextContent('Demasiados intentos');
  });
});

describe('Protección de rutas', () => {
  it('redirige a /login si no hay sesión', async () => {
    const { router } = renderApp('/publicaciones', { loggedIn: false });
    await screen.findByTestId('login-form');
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.state).toEqual({ from: '/publicaciones' });
  });

  it('con sesión muestra el panel y la navegación', async () => {
    renderApp('/');
    expect(await screen.findByRole('navigation', { name: 'Navegación principal' })).toBeInTheDocument();
    expect(await screen.findByTestId('dashboard-upcoming')).toBeInTheDocument();
  });

  it('redirige a /login cuando una petición devuelve 401 (sesión caducada)', async () => {
    const { router, user } = renderApp('/');
    await screen.findByTestId('dashboard-upcoming');
    db.session = null; // el servidor "olvida" la sesión
    await user.click(screen.getByTestId('nav-accounts'));
    await screen.findByTestId('login-form');
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });

  it('cerrar sesión lleva al login', async () => {
    const { user, router } = renderApp('/ajustes');
    await user.click(await screen.findByTestId('logout-button'));
    await screen.findByTestId('login-form');
    expect(router.state.location.pathname).toBe('/login');
    expect(db.session).toBeNull();
  });
});

describe('CSRF', () => {
  it('envía X-CSRF-Token obtenido de /api/auth/me en las peticiones que modifican', async () => {
    const seen: (string | null)[] = [];
    server.use(
      http.post('/api/auth/password', ({ request }) => {
        seen.push(request.headers.get('X-CSRF-Token'));
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderApp('/ajustes');
    await user.type(await screen.findByLabelText('Contraseña actual'), 'admin1234');
    await user.type(screen.getByLabelText('Nueva contraseña'), 'nueva-clave-1');
    await user.type(screen.getByLabelText('Repite la nueva contraseña'), 'nueva-clave-1');
    await user.click(screen.getByTestId('password-submit'));
    await screen.findByText('Contraseña actualizada.');
    expect(seen).toEqual([db.csrfToken]);
  });

  it('valida que las contraseñas coincidan', async () => {
    const { user } = renderApp('/ajustes');
    await user.type(await screen.findByLabelText('Contraseña actual'), 'admin1234');
    await user.type(screen.getByLabelText('Nueva contraseña'), 'nueva-clave-1');
    await user.type(screen.getByLabelText('Repite la nueva contraseña'), 'otra-clave-2');
    await user.click(screen.getByTestId('password-submit'));
    expect(await screen.findByText('Las contraseñas no coinciden.')).toBeInTheDocument();
  });
});
