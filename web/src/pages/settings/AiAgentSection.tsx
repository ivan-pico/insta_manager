import { Field } from '../../components/ui';
import styles from './Settings.module.css';

// Solo interfaz: sin llamadas de red ni almacenamiento local. Diseño en docs/AGENTE_IA.md.

type ProviderId = 'anthropic' | 'openai' | 'compatible';

const PROVIDERS: { id: ProviderId; label: string }[] = [
  { id: 'anthropic', label: 'Anthropic (Claude)' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'compatible', label: 'Otro compatible con la API de OpenAI' },
];

/** Modelos por proveedor. Cuando se implemente, el desplegable cambiará con el proveedor elegido. */
const MODELS: Record<ProviderId, { id: string; label: string }[]> = {
  anthropic: [
    { id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5 (recomendado)' },
    { id: 'claude-opus-5-5', label: 'claude-opus-5-5' },
    { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5' },
  ],
  openai: [
    { id: 'gpt-4.1', label: 'gpt-4.1' },
    { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
  ],
  compatible: [],
};

const FEATURES = [
  { id: 'caption', label: 'Generar descripción' },
  { id: 'hashtags', label: 'Proponer hashtags' },
  { id: 'translate', label: 'Traducir' },
  { id: 'besttime', label: 'Sugerir la mejor hora de publicación' },
];

const SOON = 'Disponible próximamente';

export function AiAgentSection() {
  // El formulario es una maqueta: el proveedor mostrado es siempre el predeterminado.
  const provider: ProviderId = 'anthropic';
  const models = MODELS[provider];

  return (
    <section className="card" aria-labelledby="ai-title" data-testid="ai-section">
      <h2 id="ai-title">
        Agente IA
        <span className={styles.badgeSoon} data-testid="ai-soon-badge">
          Próximamente
        </span>
      </h2>
      <p className="muted" data-testid="ai-intro">
        Cuando esté disponible, un agente de IA te ayudará dentro de la aplicación: generará la descripción de una publicación a partir de
        las imágenes y unas notas, propondrá hashtags, adaptará el tono, traducirá el texto y sugerirá la mejor hora de publicación. Por
        ahora puedes ver cómo quedará la configuración; nada de lo que ves aquí se guarda ni se envía.
      </p>

      <form onSubmit={(e) => e.preventDefault()} noValidate aria-label="Configuración del agente IA" data-testid="ai-form">
        <fieldset disabled style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
          <div className="checkbox" style={{ marginBottom: '1rem' }}>
            <input type="checkbox" id="ai-enabled" disabled aria-describedby="ai-enabled-help" data-testid="ai-enabled" />
            <div>
              <label htmlFor="ai-enabled">Activar agente IA</label>
              <div className="field-help" id="ai-enabled-help">
                Muestra los botones de IA en el editor de publicaciones. Desactivado, no se envía nada a ningún proveedor.
              </div>
            </div>
          </div>

          <div className="form-grid">
            <Field label="Proveedor" htmlFor="ai-provider" help="Servicio de IA que generará los textos.">
              <select
                id="ai-provider"
                className="select"
                disabled
                defaultValue={provider}
                aria-describedby="ai-provider-help"
                data-testid="ai-provider"
              >
                {PROVIDERS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </Field>

            <Field
              label="Modelo"
              htmlFor="ai-model"
              help="La lista cambia según el proveedor. Los modelos más pequeños son más rápidos y baratos."
            >
              <select
                id="ai-model"
                className="select"
                disabled
                defaultValue={models[0]?.id}
                aria-describedby="ai-model-help"
                data-testid="ai-model"
              >
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
                <option value="__custom">Personalizado…</option>
              </select>
            </Field>
          </div>

          <Field label="Modelo personalizado" htmlFor="ai-model-custom" help="Identificador exacto del modelo, si no está en la lista.">
            <input
              id="ai-model-custom"
              className="input"
              disabled
              placeholder="nombre-del-modelo"
              aria-describedby="ai-model-custom-help"
              data-testid="ai-model-custom"
            />
          </Field>

          <Field label="URL base" htmlFor="ai-base-url" help="Solo para «Otro compatible con la API de OpenAI» (p. ej. un servidor propio).">
            <input
              id="ai-base-url"
              className="input"
              type="url"
              disabled
              placeholder="https://api.ejemplo.com/v1"
              aria-describedby="ai-base-url-help"
              data-testid="ai-base-url"
            />
          </Field>

          <Field
            label="Clave de API"
            htmlFor="ai-api-key"
            help="Se guardará cifrada en el servidor y nunca en el navegador. Una vez guardada, no se vuelve a mostrar."
          >
            <input
              id="ai-api-key"
              className="input"
              type="password"
              autoComplete="off"
              disabled
              placeholder="••••••••••••"
              aria-describedby="ai-api-key-help"
              data-testid="ai-api-key"
            />
          </Field>

          <div className="form-grid">
            <Field label="Idioma de salida" htmlFor="ai-language" help="Idioma en el que se escribirán los textos generados.">
              <select
                id="ai-language"
                className="select"
                disabled
                defaultValue="es"
                aria-describedby="ai-language-help"
                data-testid="ai-language"
              >
                <option value="es">Español</option>
                <option value="ca">Català</option>
                <option value="en">English</option>
                <option value="fr">Français</option>
                <option value="pt">Português</option>
              </select>
            </Field>

            <Field label="Número de hashtags" htmlFor="ai-hashtags" help="Cuántos hashtags se proponen (de 0 a 30).">
              <input
                id="ai-hashtags"
                className="input"
                type="number"
                min={0}
                max={30}
                defaultValue={10}
                disabled
                aria-describedby="ai-hashtags-help"
                data-testid="ai-hashtags"
              />
            </Field>

            <Field label="Límite de caracteres" htmlFor="ai-max-chars" help="Máximo de la descripción generada (Instagram admite hasta 2200).">
              <input
                id="ai-max-chars"
                className="input"
                type="number"
                min={1}
                max={2200}
                defaultValue={2200}
                disabled
                aria-describedby="ai-max-chars-help"
                data-testid="ai-max-chars"
              />
            </Field>

            <Field label="Límite mensual" htmlFor="ai-monthly-limit" help="Máximo de peticiones al mes (o gasto en dólares); al alcanzarlo el agente se pausa.">
              <input
                id="ai-monthly-limit"
                className="input"
                type="number"
                min={0}
                defaultValue={200}
                disabled
                aria-describedby="ai-monthly-limit-help"
                data-testid="ai-monthly-limit"
              />
            </Field>
          </div>

          <Field
            label="Tono de la marca"
            htmlFor="ai-tone"
            help="Describe cómo habla tu marca. Ejemplo para una cuenta de viajes: «Cercano y entusiasta, con humor suave; frases cortas, sin tecnicismos y alguna pregunta final para invitar a comentar»."
          >
            <textarea
              id="ai-tone"
              className="textarea"
              style={{ minHeight: 80 }}
              disabled
              aria-describedby="ai-tone-help"
              data-testid="ai-tone"
            />
          </Field>

          <Field
            label="Instrucciones o plantilla de la descripción"
            htmlFor="ai-template"
            help="Variables disponibles: {notas} (tus notas), {destino} (lugar de la publicación) y {tipo} (imagen, carrusel, reel o story)."
          >
            <textarea
              id="ai-template"
              className="textarea"
              disabled
              placeholder={'Escribe una descripción para un {tipo} sobre {destino}.\nTen en cuenta estas notas: {notas}'}
              aria-describedby="ai-template-help"
              data-testid="ai-template"
            />
          </Field>

          <fieldset disabled style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 600, marginBottom: '0.4rem' }}>Funciones activas</legend>
            <div className={styles.checks}>
              {FEATURES.map((f) => (
                <label key={f.id} className="checkbox">
                  <input type="checkbox" disabled defaultChecked={f.id === 'caption'} data-testid={`ai-feature-${f.id}`} />
                  <span>{f.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </fieldset>

        <div className="btn-row" style={{ marginBottom: '1.25rem' }}>
          <span title={SOON}>
            <button type="button" className="btn" disabled title={SOON} data-testid="ai-test">
              Probar conexión
            </button>
          </span>
          <span title={SOON}>
            <button type="submit" className="btn btn-primary" disabled title={SOON} data-testid="ai-save">
              Guardar
            </button>
          </span>
          <span className="muted small">{SOON}</span>
        </div>
      </form>

      <h3>Vista previa en el editor</h3>
      <div className={styles.preview} data-testid="ai-preview" aria-label="Vista previa de ejemplo (no interactiva)">
        <p className="muted small" style={{ marginTop: 0 }}>
          Ejemplo estático: así se verá el botón junto a la descripción cuando el agente esté activo.
        </p>
        <div className={styles.previewCaption}>Escribe la descripción de tu publicación…</div>
        <button type="button" className="btn btn-sm" disabled title={SOON} data-testid="ai-preview-button">
          ✨ Generar descripción con IA
        </button>
      </div>
    </section>
  );
}
