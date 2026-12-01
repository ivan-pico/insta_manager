import { useState } from 'react';
import { errorMessage } from '../../api/client';
import { useCleanup, useCleanupPreview, useStorage } from '../../api/hooks';
import { useToast } from '../../components/Toast';
import { ConfirmDialog } from '../../components/ui';
import { formatBytes, formatNumber } from '../../lib/labels';

type Preset = '30' | '60' | '90' | '180' | 'custom';

function formatGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toLocaleString('es-ES', { maximumFractionDigits: 2 })} GB`;
}

export function StorageSection() {
  const toast = useToast();
  const storage = useStorage();
  const cleanup = useCleanup();
  const [preset, setPreset] = useState<Preset>('90');
  const [custom, setCustom] = useState('45');
  // La vista previa solo se pide al pulsar el botón (el borrado es manual).
  const [requestedDays, setRequestedDays] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);

  const days = preset === 'custom' ? Number(custom) : Number(preset);
  const daysValid = Number.isInteger(days) && days >= 1 && days <= 3650;
  const preview = useCleanupPreview(requestedDays);
  const previewData = preview.data;

  const s = storage.data;

  const runCleanup = async () => {
    if (!previewData) return;
    try {
      const res = await cleanup.mutateAsync({ days: previewData.olderThanDays, ids: previewData.items.map((i) => i.id) });
      toast.success(
        `Se han eliminado ${res.deleted} medio${res.deleted === 1 ? '' : 's'} y liberado ${formatBytes(res.freedBytes)}.` +
          (res.skipped.length ? ` ${res.skipped.length} se omitieron porque ya no se podían borrar.` : ''),
      );
      setConfirming(false);
      setRequestedDays(null);
    } catch (err) {
      setConfirming(false);
      toast.error(errorMessage(err));
    }
  };

  return (
    <section className="card" aria-labelledby="storage-title" data-testid="storage-section">
      <h2 id="storage-title">Almacenamiento</h2>
      {storage.isPending && <p className="muted">Cargando…</p>}
      {storage.isError && (
        <div className="alert alert-error" role="alert">
          {errorMessage(storage.error)}
        </div>
      )}
      {s && (
        <>
          <dl className="kv" data-testid="storage-usage">
            <div>
              <dt>Medios subidos</dt>
              <dd data-testid="storage-uploads">
                {formatBytes(s.uploads.bytes)} en {formatNumber(s.uploads.files)} archivo{s.uploads.files === 1 ? '' : 's'}
              </dd>
            </div>
            <div>
              <dt>Disco libre</dt>
              <dd data-testid="storage-disk">
                {formatGb(s.disk.freeBytes)} de {formatGb(s.disk.totalBytes)} ({s.disk.freePercent.toLocaleString('es-ES')} %)
              </dd>
            </div>
            <div>
              <dt>Umbrales de aviso</dt>
              <dd>
                medios &gt; {formatGb(s.thresholds.warnUploadsBytes)} · disco libre &lt; {s.thresholds.warnDiskFreePercent} % (crítico &lt;{' '}
                {s.thresholds.criticalDiskFreePercent} %)
              </dd>
            </div>
          </dl>
          {s.level !== 'ok' && (
            <div
              className={`alert ${s.level === 'critical' ? 'alert-error' : 'alert-warning'}`}
              role="status"
              data-testid="storage-level"
            >
              {s.reasons.join('. ')}.
            </div>
          )}
        </>
      )}

      <h3>Limpiar medios antiguos</h3>
      <p className="muted small">
        Los medios no caducan solos. Aquí puedes borrar los archivos de publicaciones ya publicadas o canceladas, y los medios
        subidos que nunca se usaron, anteriores a la antigüedad elegida. Nunca se tocan los medios de borradores, programadas,
        en curso o fallidas. Las publicaciones se conservan en el historial (mostrarán «medio eliminado»).
      </p>
      <div className="btn-row" style={{ alignItems: 'flex-end' }}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="cleanup-age">Antigüedad mínima</label>
          <select
            id="cleanup-age"
            className="select"
            value={preset}
            onChange={(e) => {
              setPreset(e.target.value as Preset);
              setRequestedDays(null);
            }}
            data-testid="cleanup-age"
          >
            <option value="30">30 días</option>
            <option value="60">60 días</option>
            <option value="90">90 días</option>
            <option value="180">180 días</option>
            <option value="custom">Personalizado…</option>
          </select>
        </div>
        {preset === 'custom' && (
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="cleanup-custom">Días</label>
            <input
              id="cleanup-custom"
              className="input"
              type="number"
              min={1}
              max={3650}
              value={custom}
              onChange={(e) => {
                setCustom(e.target.value);
                setRequestedDays(null);
              }}
              data-testid="cleanup-custom"
            />
          </div>
        )}
        <button
          type="button"
          className="btn"
          disabled={!daysValid || preview.isFetching}
          onClick={() => setRequestedDays(days)}
          data-testid="cleanup-preview-button"
        >
          {preview.isFetching ? 'Calculando…' : 'Ver qué se borraría'}
        </button>
      </div>

      {preview.isError && (
        <div className="alert alert-error" role="alert">
          {errorMessage(preview.error)}
        </div>
      )}
      {previewData && (
        <div data-testid="cleanup-result" style={{ marginTop: 12 }}>
          {previewData.count === 0 ? (
            <p data-testid="cleanup-empty">No hay medios con más de {previewData.olderThanDays} días que se puedan borrar.</p>
          ) : (
            <>
              <p data-testid="cleanup-summary">
                Se borrarían <strong>{formatNumber(previewData.count)}</strong> medio{previewData.count === 1 ? '' : 's'} y se
                liberarían <strong>{formatBytes(previewData.totalBytes)}</strong>.
              </p>
              <ul className="small" style={{ maxHeight: 180, overflow: 'auto' }} data-testid="cleanup-items">
                {previewData.items.slice(0, 100).map((i) => (
                  <li key={i.id}>
                    {i.kind === 'video' ? 'Vídeo' : 'Imagen'} · {formatBytes(i.sizeBytes)} ·{' '}
                    {i.reason === 'orphan' ? 'sin usar' : 'publicación antigua'} · {i.referenceAt.slice(0, 10)}
                  </li>
                ))}
                {previewData.items.length > 100 && <li>… y {previewData.items.length - 100} más</li>}
              </ul>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => setConfirming(true)}
                data-testid="cleanup-start"
              >
                Borrar estos medios…
              </button>
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirming}
        title="¿Borrar estos medios?"
        confirmLabel="Borrar definitivamente"
        danger
        busy={cleanup.isPending}
        onConfirm={() => void runCleanup()}
        onCancel={() => setConfirming(false)}
        testId="cleanup-confirm-dialog"
      >
        <p>
          Se eliminarán {previewData?.count ?? 0} archivo(s) ({formatBytes(previewData?.totalBytes ?? 0)}). Esta acción no se
          puede deshacer.
        </p>
      </ConfirmDialog>
    </section>
  );
}
