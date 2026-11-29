import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <div className="state">
      <h1>Página no encontrada</h1>
      <p>La dirección no existe o ha cambiado.</p>
      <Link to="/" className="btn">
        Volver al panel
      </Link>
    </div>
  );
}
