import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { ALL_ACCOUNTS, ActiveAccountProvider, useActiveAccount } from '../account/ActiveAccount';
import { useMe, useStorage } from '../api/hooks';
import styles from './Layout.module.css';

const NAV = [
  { to: '/', label: 'Panel', testId: 'nav-dashboard', end: true },
  { to: '/publicaciones/nueva', label: 'Nueva publicación', testId: 'nav-new-post', end: true },
  { to: '/calendario', label: 'Calendario', testId: 'nav-calendar', end: false },
  { to: '/publicaciones', label: 'Publicaciones', testId: 'nav-posts', end: true },
  { to: '/cuentas', label: 'Cuentas', testId: 'nav-accounts', end: false },
  { to: '/ajustes', label: 'Ajustes', testId: 'nav-settings', end: false },
];

function AccountSwitcher() {
  const { accounts, activeAccountId, isAll, setActiveAccountId, isLoading } = useActiveAccount();
  if (isLoading) return <span className="muted small">Cargando cuentas…</span>;
  if (accounts.length === 0)
    return (
      <NavLink to="/cuentas" className="btn btn-sm" data-testid="account-switcher-empty">
        Añadir cuenta
      </NavLink>
    );
  return (
    <div className={styles.switcher}>
      <label htmlFor="active-account" className="sr-only">
        Cuenta activa
      </label>
      <select
        id="active-account"
        className="select"
        value={isAll ? ALL_ACCOUNTS : (activeAccountId ?? '')}
        onChange={(e) => setActiveAccountId(e.target.value)}
        data-testid="account-switcher"
      >
        {accounts.length > 1 && (
          <option value={ALL_ACCOUNTS} data-testid="account-switcher-all">
            Todas las cuentas
          </option>
        )}
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.username ? `@${a.username}` : a.label}
            {a.status === 'error' ? ' (error)' : a.status === 'token_expiring' ? ' (token caduca)' : ''}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Aviso global cuando el disco o la carpeta de medios se están llenando. */
function StorageAlert() {
  const storage = useStorage();
  const s = storage.data;
  if (!s || s.level === 'ok') return null;
  const critical = s.level === 'critical';
  return (
    <div
      className={`alert ${critical ? 'alert-error' : 'alert-warning'}`}
      role={critical ? 'alert' : 'status'}
      style={{ margin: 0, borderRadius: 0 }}
      data-testid="storage-alert"
      data-level={s.level}
    >
      {critical ? 'Almacenamiento crítico: ' : 'Almacenamiento: '}
      {s.reasons.join('. ')}. <NavLink to="/ajustes/almacenamiento">Liberar espacio en Ajustes</NavLink>
    </div>
  );
}

function Shell() {
  const me = useMe();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);

  // Cierra el menú móvil al navegar.
  useEffect(() => setMenuOpen(false), [location.pathname]);

  return (
    <div className={styles.shell}>
      <a href="#main" className="skip-link">
        Saltar al contenido
      </a>
      <header className={styles.header}>
        <div className={styles.brandRow}>
          <button
            type="button"
            className={`btn btn-ghost ${styles.menuButton}`}
            aria-expanded={menuOpen}
            aria-controls="main-nav"
            onClick={() => setMenuOpen((o) => !o)}
            data-testid="nav-toggle"
          >
            <span aria-hidden="true">☰</span>
            <span className="sr-only">Menú</span>
          </button>
          <NavLink to="/" className={styles.brand}>
            Insta Manager
          </NavLink>
        </div>
        <div className={styles.headerRight}>
          <AccountSwitcher />
          {me.data && (
            <span className={`muted small ${styles.user}`} data-testid="current-user">
              {me.data.user.username}
            </span>
          )}
        </div>
      </header>
      <StorageAlert />
      <div className={styles.body}>
        <nav
          id="main-nav"
          aria-label="Navegación principal"
          className={`${styles.nav} ${menuOpen ? styles.navOpen : ''}`}
        >
          <ul>
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `${styles.navLink} ${isActive ? styles.active : ''}`}
                  data-testid={item.testId}
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" className={styles.main} tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}

export function Layout() {
  return (
    <ActiveAccountProvider>
      <Shell />
    </ActiveAccountProvider>
  );
}
