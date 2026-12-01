import { screen, waitFor, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { describe, expect, it } from 'vitest';
import { db } from '../mocks/db';
import { server } from '../mocks/server';
import { renderApp } from './utils';

function capture(method: 'post' | 'patch', path: string) {
  const bodies: Record<string, unknown>[] = [];
  server.events.on('request:start', async ({ request }) => {
    if (request.method === method.toUpperCase() && new URL(request.url).pathname === path)
      bodies.push((await request.clone().json()) as Record<string, unknown>);
  });
  return bodies;
}

describe('Cuentas', () => {
  it('lista las cuentas con estado, seguidores y cuota que devuelve el servidor', async () => {
    renderApp('/cuentas');
    const card = await screen.findByTestId('account-card-acc_1');
    expect(within(card).getByRole('heading', { name: '@mi_cuenta' })).toBeInTheDocument();
    expect(within(card).getByText(/12\.840 seguidores/)).toBeInTheDocument();
    expect(await within(card).findByTestId('account-quota-acc_1')).toHaveTextContent('7/50');
    // La cuenta con token a punto de caducar muestra aviso.
    expect(await screen.findByTestId('account-alert-acc_2')).toHaveTextContent(/caduca/);
  });

  it('no muestra aviso de caducidad ni permite renovar si tokenExpiresAt es null', async () => {
    const acc = db.accounts[1];
    if (acc) Object.assign(acc, { apiMode: 'facebook_login', tokenExpiresAt: null, status: 'ok' });
    renderApp('/cuentas');
    const card = await screen.findByTestId('account-card-acc_2');
    expect(within(card).queryByTestId('account-alert-acc_2')).not.toBeInTheDocument();
    expect(within(card).getByTestId('account-refresh-acc_2')).toBeDisabled();
    expect(within(card).getByText(/Facebook \/ Unified Login/)).toBeInTheDocument();
  });

  it('permite renovar una cuenta de Instagram Login aunque no se conozca la caducidad', async () => {
    const acc = db.accounts[1];
    if (acc) Object.assign(acc, { apiMode: 'instagram_login', tokenExpiresAt: null, status: 'ok' });
    renderApp('/cuentas');
    const card = await screen.findByTestId('account-card-acc_2');
    expect(within(card).getByTestId('account-refresh-acc_2')).toBeEnabled();
  });

  it('al editar no reenvía secretos vacíos', async () => {
    const bodies = capture('patch', '/api/accounts/acc_1');
    const { user } = renderApp('/cuentas');
    await user.click(await screen.findByTestId('account-edit-acc_1'));
    const form = await screen.findByTestId('account-form');
    expect(within(form).getByTestId('account-appSecret')).toHaveAttribute('placeholder', 'guardado ••••');
    const label = within(form).getByLabelText('Nombre interno');
    await user.clear(label);
    await user.type(label, 'Cuenta renombrada');
    await user.click(within(form).getByTestId('account-save'));

    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ label: 'Cuenta renombrada', timezone: 'Europe/Madrid', apiMode: 'instagram_login' });
    expect(bodies[0]).not.toHaveProperty('appSecret');
    expect(bodies[0]).not.toHaveProperty('accessToken');
    await waitFor(() => expect(screen.queryByTestId('account-form')).not.toBeInTheDocument());
  });

  it('envía el secreto solo cuando se reescribe', async () => {
    const bodies = capture('patch', '/api/accounts/acc_1');
    const { user } = renderApp('/cuentas');
    await user.click(await screen.findByTestId('account-edit-acc_1'));
    await user.type(await screen.findByTestId('account-accessToken'), 'token-nuevo');
    await user.click(screen.getByTestId('account-save'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ accessToken: 'token-nuevo' });
    expect(bodies[0]).not.toHaveProperty('appSecret');
  });

  it('crea una cuenta: exige secretos, usa Europe/Madrid por defecto y permite elegir el tipo de conexión', async () => {
    const bodies = capture('post', '/api/accounts');
    const { user } = renderApp('/cuentas');
    await user.click(await screen.findByTestId('account-add'));
    const form = await screen.findByTestId('account-form');
    expect(within(form).getByTestId('account-timezone')).toHaveValue('Europe/Madrid');
    // Unified Login es el tipo por defecto y va el primero de la lista.
    const apiMode = within(form).getByTestId('account-apiMode') as HTMLSelectElement;
    expect(apiMode).toHaveValue('facebook_login');
    expect(Array.from(apiMode.options).map((o) => o.value)).toEqual(['facebook_login', 'instagram_login']);
    expect(within(form).getByTestId('help-link-igUserId')).toHaveAttribute(
      'href',
      'https://github.com/ivan-pico/insta_manager/blob/main/docs/CONFIGURACION_INSTAGRAM.md#id-de-usuario',
    );
    expect(within(form).getByTestId('help-link-apiMode')).toHaveAttribute(
      'href',
      expect.stringContaining('#tipo-de-conexion'),
    );

    await user.type(within(form).getByLabelText('Nombre interno'), 'Nueva');
    await user.type(within(form).getByLabelText('ID de usuario de Instagram'), '17841400000000009');
    await user.type(within(form).getByLabelText('App ID'), '111222333');
    await user.click(within(form).getByTestId('account-save'));
    expect(await within(form).findByText('Introduce el App Secret.')).toBeInTheDocument();
    expect(within(form).getByText('Introduce el token de acceso.')).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    await user.type(within(form).getByLabelText('App Secret'), 'secreto');
    await user.type(within(form).getByLabelText('Token de acceso'), 'token');
    await user.click(within(form).getByTestId('account-save'));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({
      label: 'Nueva',
      igUserId: '17841400000000009',
      appId: '111222333',
      appSecret: 'secreto',
      accessToken: 'token',
      timezone: 'Europe/Madrid',
      apiMode: 'facebook_login',
    });
  });

  it('muestra los errores 422 del servidor en su campo', async () => {
    server.use(
      http.patch('/api/accounts/:id', () =>
        HttpResponse.json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Revisa los campos marcados.',
              details: [{ field: 'igUserId', message: 'Este ID ya está registrado.' }],
            },
          },
          { status: 422 },
        ),
      ),
    );
    const { user } = renderApp('/cuentas');
    await user.click(await screen.findByTestId('account-edit-acc_1'));
    await user.click(await screen.findByTestId('account-save'));
    expect(await screen.findByTestId('error-acc-igUserId')).toHaveTextContent('Este ID ya está registrado.');
  });

  it('prueba la conexión y muestra el error de Instagram', async () => {
    const secrets = db.secrets.acc_1;
    if (secrets) secrets.accessToken = 'invalido';
    const { user } = renderApp('/cuentas');
    await user.click(await screen.findByTestId('account-verify-acc_1'));
    expect(await screen.findByTestId('toast-error')).toHaveTextContent('Instagram ha rechazado el token');
    expect(await screen.findByTestId('account-alert-acc_1')).toHaveTextContent('El token de acceso no es válido.');
  });
});
