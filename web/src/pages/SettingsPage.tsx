import { NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { AccountsSection } from './settings/AccountsSection';
import { AiAgentSection } from './settings/AiAgentSection';
import styles from './settings/Settings.module.css';
import { StorageSection } from './settings/StorageSection';
import { SystemSection } from './settings/SystemSection';
import { UserSection } from './settings/UserSection';
import { SETTINGS_SECTIONS } from './settings/sections';

/** Rutas hijas de `/ajustes`: una por sección y redirección desde `/ajustes` a la primera. */
export const settingsRoutes = [
  { index: true, element: <Navigate to={SETTINGS_SECTIONS[0]!.slug} replace /> },
  { path: 'usuario', element: <UserSection /> },
  { path: 'almacenamiento', element: <StorageSection /> },
  { path: 'sistema', element: <SystemSection /> },
  { path: 'cuentas', element: <AccountsSection /> },
  { path: 'agente-ia', element: <AiAgentSection /> },
];

/** Estructura de Ajustes: navegación lateral (escritorio), desplegable (móvil) y la sección activa. */
export function SettingsPage() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const current = SETTINGS_SECTIONS.find((s) => pathname.replace(/\/+$/, '').endsWith(`/ajustes/${s.slug}`));

  return (
    <>
      <div className="page-header">
        <h1>Ajustes</h1>
      </div>
      <div className={styles.layout}>
        <nav className={styles.nav} aria-label="Secciones de Ajustes" data-testid="settings-nav">
          {SETTINGS_SECTIONS.map((s) => (
            <NavLink key={s.slug} to={s.slug} className={styles.link} data-testid={s.testId}>
              {s.label}
            </NavLink>
          ))}
        </nav>
        <div className={styles.mobileNav}>
          <label htmlFor="settings-section-select" className="sr-only">
            Sección de Ajustes
          </label>
          <select
            id="settings-section-select"
            className="select"
            value={current?.slug ?? ''}
            onChange={(e) => navigate(`/ajustes/${e.target.value}`)}
            data-testid="settings-nav-select"
          >
            {SETTINGS_SECTIONS.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.content}>
          <Outlet />
        </div>
      </div>
    </>
  );
}
