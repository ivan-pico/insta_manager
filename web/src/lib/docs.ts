/** Enlaces a la guía de configuración de Instagram (docs/CONFIGURACION_INSTAGRAM.md). */
export const CONFIG_DOC_URL =
  'https://github.com/ivan-pico/insta_manager/blob/main/docs/CONFIGURACION_INSTAGRAM.md';

/**
 * Anclas esperadas en la guía. Se corresponden con los encabezados
 * que GitHub convierte en anclas (minúsculas, guiones, sin tildes perdidas).
 */
export const CONFIG_DOC_ANCHORS = {
  label: 'nombre-interno',
  igUserId: 'id-de-usuario-de-instagram',
  appId: 'app-id',
  appSecret: 'app-secret',
  accessToken: 'token-de-acceso',
  timezone: 'zona-horaria',
  apiMode: 'crear-app-meta',
} as const;

export function configDocLink(section: keyof typeof CONFIG_DOC_ANCHORS): string {
  return `${CONFIG_DOC_URL}#${CONFIG_DOC_ANCHORS[section]}`;
}
