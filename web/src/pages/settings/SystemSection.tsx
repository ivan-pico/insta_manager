import { errorMessage } from '../../api/client';
import { useSystemInfo } from '../../api/ajustes';

function formatInterval(ms: number): string {
  if (ms % 60_000 === 0) return `${ms / 60_000} min`;
  return ms % 1000 === 0 ? `${ms / 1000} s` : `${ms} ms`;
}

function formatSyncInterval(min: number): string {
  if (min === 0) return 'Desactivada';
  if (min % 60 === 0) return `cada ${min / 60} h`;
  return `cada ${min} min`;
}

/** Datos de configuración del servidor en solo lectura (se cambian con variables de entorno). */
export function SystemSection() {
  const info = useSystemInfo();
  const s = info.data;
  return (
    <section className="card" aria-labelledby="system-title" data-testid="system-section">
      <h2 id="system-title">Sistema</h2>
      <p className="muted">
        Solo lectura. Estos valores se configuran con variables de entorno en el servidor (véase la documentación de despliegue).
      </p>
      {info.isPending && <p className="muted">Cargando…</p>}
      {info.isError && (
        <div className="alert alert-error" role="alert">
          {errorMessage(info.error)}
        </div>
      )}
      {s && (
        <dl className="kv">
          <div>
            <dt>Versión</dt>
            <dd data-testid="system-version">{s.version}</dd>
          </div>
          <div>
            <dt>Estado de salud</dt>
            <dd data-testid="system-health" data-status={s.health.status}>
              {s.health.status === 'ok' ? 'Correcto' : 'Con errores'} · base de datos {s.health.database ? 'accesible' : 'sin acceso'}
            </dd>
          </div>
          <div>
            <dt>Zona horaria por defecto</dt>
            <dd data-testid="system-timezone">{s.defaultTimezone}</dd>
          </div>
          <div>
            <dt>BASE_PATH</dt>
            <dd data-testid="system-basepath">{s.basePath || '/ (raíz)'}</dd>
          </div>
          <div>
            <dt>URL pública</dt>
            <dd data-testid="system-publicurl">{s.publicBaseUrl}</dd>
          </div>
          <div>
            <dt>Programador de publicaciones</dt>
            <dd data-testid="system-scheduler">
              {s.scheduler.enabled ? `Activo, cada ${formatInterval(s.scheduler.intervalMs)}` : 'Desactivado'}
            </dd>
          </div>
          <div>
            <dt>Sincronización con Instagram</dt>
            <dd data-testid="system-sync">{formatSyncInterval(s.sync.intervalMin)}</dd>
          </div>
          <div>
            <dt>Umbrales de almacenamiento</dt>
            <dd data-testid="system-thresholds">
              Aviso a partir de {s.storageThresholds.warnUploadsGb} GB de medios o con menos de{' '}
              {s.storageThresholds.warnDiskFreePercent} % de disco libre; crítico con menos de{' '}
              {s.storageThresholds.criticalDiskFreePercent} %
            </dd>
          </div>
          <div>
            <dt>Copias de seguridad</dt>
            <dd data-testid="system-backups">
              {s.backups.dir} (se conservan {s.backups.keep})
            </dd>
          </div>
          <div>
            <dt>ffprobe (metadatos de vídeo)</dt>
            <dd data-testid="system-ffprobe">{s.ffprobeAvailable ? 'Disponible' : 'No disponible'}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
