import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import { RouterProvider, createBrowserRouter } from 'react-router';
import { setUnauthorizedHandler } from './api/client';
import { queryKeys } from './api/hooks';
import { getBasePath } from './lib/basePath';
import { RequireAuth } from './auth/RequireAuth';
import { Layout } from './components/Layout';
import { ToastProvider } from './components/Toast';
import { AccountsPage } from './pages/AccountsPage';
import { CalendarPage } from './pages/CalendarPage';
import { DashboardPage } from './pages/DashboardPage';
import { EditorPage } from './pages/EditorPage';
import { InstagramPostPage } from './pages/InstagramPostPage';
import { LoginPage } from './pages/LoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PostsPage } from './pages/PostsPage';
import { SettingsPage, settingsRoutes } from './pages/SettingsPage';

export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  {
    path: '/',
    element: (
      <RequireAuth>
        <Layout />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <DashboardPage /> },
      { path: 'publicaciones', element: <PostsPage /> },
      { path: 'publicaciones/nueva', element: <EditorPage /> },
      { path: 'publicaciones/:id', element: <EditorPage /> },
      { path: 'instagram/:id', element: <InstagramPostPage /> },
      { path: 'calendario', element: <CalendarPage /> },
      { path: 'cuentas', element: <AccountsPage /> },
      { path: 'ajustes', element: <SettingsPage />, children: settingsRoutes },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export function createQueryClient(): QueryClient {
  const qc: QueryClient = new QueryClient({
    queryCache: new QueryCache(),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: (count, error) => {
          const status = (error as { status?: number }).status;
          if (status && status >= 400 && status < 500) return false;
          return count < 2;
        },
      },
      mutations: { retry: false },
    },
  });
  // Ante un 401 en cualquier petición: se borra la sesión y RequireAuth redirige a /login.
  setUnauthorizedHandler(() => {
    qc.setQueryData(queryKeys.me, null);
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== queryKeys.me[0] });
  });
  return qc;
}

export function AppProviders({ client, children }: { client: QueryClient; children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
}

export function App() {
  const [client] = useState(createQueryClient);
  const [router] = useState(() => createBrowserRouter(routes, { basename: getBasePath() || undefined }));
  return (
    <AppProviders client={client}>
      <RouterProvider router={router} />
    </AppProviders>
  );
}
