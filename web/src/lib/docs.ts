/** Enlaces a la guía de configuración de Instagram (docs/CONFIGURACION_INSTAGRAM.md). */
export const CONFIG_DOC_URL =
  'https://github.com/ivan-pico/insta_manager/blob/main/docs/CONFIGURACION_INSTAGRAM.md';

/**
 * Anclas de la guía: son los <a id> explícitos de docs/CONFIGURACION_INSTAGRAM.md.
 */
export const CONFIG_DOC_ANCHORS = {
  label: 'datos-en-la-app',
  igUserId: 'id-de-usuario',
  appId: 'token-de-acceso',
  appSecret: 'token-de-acceso',
  accessToken: 'token-de-acceso',
  timezone: 'datos-en-la-app',
  apiMode: 'tipo-de-conexion',
} as const;

export function configDocLink(section: keyof typeof CONFIG_DOC_ANCHORS): string {
  return `${CONFIG_DOC_URL}#${CONFIG_DOC_ANCHORS[section]}`;
}
