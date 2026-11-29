import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { AppProviders, createQueryClient, routes } from '../app';
import { db } from '../mocks/db';

/** Monta la aplicación completa en una ruta dada, con la API simulada por MSW. */
export function renderApp(path = '/', { loggedIn = true }: { loggedIn?: boolean } = {}) {
  if (loggedIn) db.session = { userId: 'usr_1' };
  const client = createQueryClient();
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  const utils = render(
    <AppProviders client={client}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...utils, user, router, client };
}

/** Registra las peticiones que recibe MSW para inspeccionarlas en los tests. */
export type Recorded = { method: string; url: string; headers: Headers; body: unknown };
