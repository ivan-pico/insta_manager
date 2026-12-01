import { render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { systemInfoHandler } from '../mocks/ajustes';
import { db } from '../mocks/db';
import { server } from '../mocks/server';
import { AiAgentSection } from '../pages/settings/AiAgentSection';
import { renderApp } from './utils';

beforeEach(() => {
  server.use(systemInfoHandler);
});

describe('Ajustes: secciones y URLs', () => {
  it('/ajustes redirige a la primera sección (Mi usuario)', async () => {
    const { router } = renderApp('/ajustes');
    await screen.findByTestId('password-form');
    expect(router.state.location.pathname).toBe('/ajustes/usuario');
    expect(screen.getByTestId('settings-nav-usuario')).toHaveAttribute('aria-current', 'page');
  });

  it('cada sección tiene su URL y su contenido', async () => {
    const { user, router } = renderApp('/ajustes/usuario');
    await screen.findByTestId('password-form');
    expect(screen.getByTestId('logout-button')).toBeInTheDocument();

    await user.click(screen.getByTestId('settings-nav-almacenamiento'));
    await screen.findByTestId('storage-section');
    expect(router.state.location.pathname).toBe('/ajustes/almacenamiento');
    expect(screen.queryByTestId('password-form')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('settings-nav-sistema'));
    await screen.findByTestId('system-section');
    expect(router.state.location.pathname).toBe('/ajustes/sistema');

    await user.click(screen.getByTestId('settings-nav-cuentas'));
    await screen.findByTestId('settings-accounts');
    expect(router.state.location.pathname).toBe('/ajustes/cuentas');

    await user.click(screen.getByTestId('settings-nav-agente-ia'));
    await screen.findByTestId('ai-section');
    expect(router.state.location.pathname).toBe('/ajustes/agente-ia');
  });

  it('se puede entrar directamente a una sección por URL', async () => {
    renderApp('/ajustes/sistema');
    expect(await screen.findByTestId('system-section')).toBeInTheDocument();
    expect(screen.getByTestId('settings-nav-sistema')).toHaveAttribute('aria-current', 'page');
  });

  it('en móvil, el desplegable navega entre secciones', async () => {
    const { user, router } = renderApp('/ajustes/usuario');
    await screen.findByTestId('password-form');
    const select = screen.getByTestId('settings-nav-select');
    expect(select).toHaveValue('usuario');
    await user.selectOptions(select, 'almacenamiento');
    await screen.findByTestId('storage-section');
    expect(router.state.location.pathname).toBe('/ajustes/almacenamiento');
  });

  it('Cuentas de Instagram enlaza a la pantalla Cuentas', async () => {
    const { user, router } = renderApp('/ajustes/cuentas');
    await user.click(await screen.findByTestId('settings-accounts-link'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/cuentas'));
  });
});

describe('Ajustes: contraseña y almacenamiento siguen funcionando', () => {
  it('cambia la contraseña', async () => {
    const { user } = renderApp('/ajustes/usuario');
    await user.type(await screen.findByTestId('password-current'), 'admin1234');
    await user.type(screen.getByTestId('password-new'), 'nueva-clave-1');
    await user.type(screen.getByTestId('password-confirm'), 'nueva-clave-1');
    await user.click(screen.getByTestId('password-submit'));
    await screen.findByText('Contraseña actualizada.');
  });

  it('muestra el uso de almacenamiento', async () => {
    renderApp('/ajustes/almacenamiento');
    expect(await screen.findByTestId('storage-uploads')).toHaveTextContent('12 archivos');
  });
});

describe('Ajustes: Sistema', () => {
  it('muestra los datos del servidor en solo lectura', async () => {
    renderApp('/ajustes/sistema');
    expect(await screen.findByTestId('system-version')).toHaveTextContent('0.2.0');
    expect(screen.getByTestId('system-health')).toHaveAttribute('data-status', 'ok');
    expect(screen.getByTestId('system-timezone')).toHaveTextContent('Europe/Madrid');
    expect(screen.getByTestId('system-basepath')).toHaveTextContent('/insta');
    expect(screen.getByTestId('system-publicurl')).toHaveTextContent('https://ejemplo.com/insta');
    expect(screen.getByTestId('system-scheduler')).toHaveTextContent('cada 30 s');
    expect(screen.getByTestId('system-sync')).toHaveTextContent('cada 6 h');
    expect(screen.getByTestId('system-thresholds')).toHaveTextContent('5 GB');
    expect(screen.getByTestId('system-backups')).toHaveTextContent('/var/lib/insta/backups');
    expect(screen.getByTestId('system-ffprobe')).toHaveTextContent('No disponible');
    const section = screen.getByTestId('system-section');
    expect(within(section).queryByRole('textbox')).not.toBeInTheDocument();
    expect(within(section).queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('Ajustes: Agente IA (solo interfaz)', () => {
  it('muestra el distintivo «Próximamente» y la explicación', async () => {
    renderApp('/ajustes/agente-ia');
    expect(await screen.findByTestId('ai-soon-badge')).toHaveTextContent('Próximamente');
    expect(screen.getByTestId('ai-intro')).toHaveTextContent('hashtags');
  });

  it('todos los controles están deshabilitados y los botones tienen tooltip', async () => {
    renderApp('/ajustes/agente-ia');
    const section = await screen.findByTestId('ai-section');
    const controls = section.querySelectorAll('input, select, textarea, button');
    expect(controls.length).toBeGreaterThan(15);
    for (const c of controls) expect(c).toBeDisabled();
    expect(screen.getByLabelText('Activar agente IA')).not.toBeChecked();
    expect(screen.getByTestId('ai-provider')).toHaveValue('anthropic');
    expect(screen.getByTestId('ai-api-key')).toHaveAttribute('type', 'password');
    expect(screen.getByTestId('ai-save')).toHaveAttribute('title', 'Disponible próximamente');
    expect(screen.getByTestId('ai-test')).toHaveAttribute('title', 'Disponible próximamente');
    expect(screen.getByTestId('ai-preview-button')).toHaveTextContent('✨ Generar descripción con IA');
    const models = within(screen.getByTestId('ai-model'))
      .getAllByRole('option')
      .map((o) => o.getAttribute('value'));
    expect(models).toEqual(['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', '__custom']);
  });

  it('no hace peticiones de red ni usa localStorage', async () => {
    const requests: string[] = [];
    server.events.on('request:start', ({ request }) => requests.push(`${request.method} ${request.url}`));
    const setItem = localStorage.setItem.bind(localStorage);
    const writes: string[] = [];
    localStorage.setItem = (k: string, v: string) => {
      writes.push(k);
      setItem(k, v);
    };
    try {
      render(<AiAgentSection />);
      expect(screen.getByTestId('ai-section')).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      localStorage.setItem = setItem;
    }
    expect(requests).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('sin sesión redirige al login', async () => {
    db.session = null;
    renderApp('/ajustes/agente-ia', { loggedIn: false });
    await screen.findByTestId('login-form');
  });
});
