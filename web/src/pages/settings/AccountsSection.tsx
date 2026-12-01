import { Link } from 'react-router';

/** Acceso directo a la pantalla Cuentas (no se duplica su contenido). */
export function AccountsSection() {
  return (
    <section className="card" aria-labelledby="accounts-title" data-testid="settings-accounts">
      <h2 id="accounts-title">Cuentas de Instagram</h2>
      <p className="muted">
        Añade, edita, verifica o elimina las cuentas conectadas, renueva sus tokens y sincroniza sus publicaciones desde la pantalla
        Cuentas.
      </p>
      <Link to="/cuentas" className="btn btn-primary" data-testid="settings-accounts-link">
        Ir a Cuentas
      </Link>
    </section>
  );
}
