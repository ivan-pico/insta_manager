# Atributos `data-testid` de la interfaz

Selectores estables para pruebas E2E (Playwright: `page.getByTestId('…')`). Si cambias uno, actualiza esta tabla.
`<id>` es el `id` de la entidad (cuenta o publicación), `<i>` es la posición empezando en 0 y `<fecha>` va en formato `yyyy-MM-dd`, en la zona horaria de la cuenta activa.

Algunos elementos llevan también `data-status` con el estado de la API (`draft`, `scheduled`, `publishing`, `published`, `failed`, `cancelled`; o `ok`, `token_expiring`, `error`, `unverified` en las cuentas).

## Comunes
| testid | Elemento |
|---|---|
| `state-loading` / `state-empty` / `state-error` | Estados de carga, vacío y error de cualquier vista |
| `toasts`, `toast-success`, `toast-error` | Contenedor de avisos y cada aviso |
| `confirm-dialog` | Diálogo de confirmación genérico (p. ej. eliminar) |
| `confirm-accept` / `confirm-cancel` | Botones de los diálogos de confirmación |
| `post-status` | Etiqueta de estado de una publicación (`data-status`) |
| `account-status` | Etiqueta de estado de una cuenta (`data-status`) |

## Login y sesión
| testid | Elemento |
|---|---|
| `login-form` | Formulario de inicio de sesión |
| `login-username` / `login-password` | Campos |
| `login-submit` | Botón «Entrar» |
| `login-error` | Error de credenciales o bloqueo (429) |
| `current-user` | Nombre del usuario en la cabecera |

## Layout y navegación
| testid | Elemento |
|---|---|
| `nav-dashboard`, `nav-new-post`, `nav-calendar`, `nav-posts`, `nav-accounts`, `nav-settings` | Enlaces del menú |
| `nav-toggle` | Botón del menú en móvil |
| `account-switcher` | Selector de cuenta activa (`<select>`, valor = id de cuenta) |
| `account-switcher-empty` | Botón «Añadir cuenta» cuando no hay ninguna |

## Panel
| testid | Elemento |
|---|---|
| `dashboard-upcoming`, `dashboard-published`, `dashboard-errors`, `dashboard-accounts` | Secciones |
| `post-summary-<id>` | Publicación dentro de una sección |
| `dashboard-account-<id>` | Fila de estado de una cuenta |
| `dashboard-new-post` / `dashboard-add-account` | Accesos rápidos |

## Cuentas
| testid | Elemento |
|---|---|
| `account-add` | Botón «Añadir cuenta» |
| `account-list` | Lista de cuentas |
| `account-card-<id>` | Tarjeta de una cuenta |
| `account-alert-<id>` | Aviso de token caducado o a punto de caducar, o de error |
| `account-quota-<id>` | Uso de la cuota (`x/total publicaciones en 24 h`, el total lo da el servidor) |
| `account-verify-<id>` | «Probar conexión» |
| `account-refresh-<id>` | «Renovar token» (deshabilitado en `facebook_login`) |
| `account-edit-<id>` / `account-delete-<id>` | Editar / eliminar |
| `account-form` | Formulario para añadir o editar |
| `account-label`, `account-apiMode`, `account-igUserId`, `account-appId`, `account-appSecret`, `account-accessToken`, `account-timezone` | Campos |
| `help-link-<campo>` | Enlace «¿Dónde encuentro esto?» (`label`, `apiMode`, `igUserId`, `appId`, `appSecret`, `accessToken`, `timezone`) |
| `account-save` / `account-cancel` | Botones del formulario |
| `account-form-error` | Error general del formulario |
| `error-acc-<campo>` | Error de un campo (p. ej. `error-acc-igUserId`) |

## Editor de publicación
| testid | Elemento |
|---|---|
| `post-editor-form` | Formulario del editor |
| `post-readonly` | Vista de solo lectura (publicada, publicando o cancelada) |
| `editor-account` | Selector de cuenta |
| `editor-type-image`, `editor-type-carousel`, `editor-type-reel`, `editor-type-story` | Tipo (radio) |
| `media-dropzone` | Zona de arrastrar y soltar |
| `media-input` | `<input type="file">` (para `setInputFiles`) |
| `media-list` | Lista de elementos |
| `media-item-<i>` | Elemento `i` |
| `media-progress-<i>` | Barra de progreso de la subida |
| `media-error-<i>` | Error de un elemento (formato, tamaño, proporción…) |
| `media-up-<i>` / `media-down-<i>` / `media-remove-<i>` | Reordenar o quitar |
| `error-media` | Error de número de elementos o de medios del servidor |
| `editor-share-to-feed` | Checkbox «Compartir también en el feed» (solo reels) |
| `editor-cover-url` | URL de portada (solo reels) |
| `editor-caption` | Texto |
| `editor-alt-text` | Texto alternativo (solo imágenes) |
| `editor-collaborators` | Colaboradores, p. ej. `@ana @beto` (no en stories; máx. 3) |
| `error-post-caption` | Error del texto |
| `counter-chars`, `counter-hashtags`, `counter-mentions` | Contadores (`data-over="true"` si se supera el límite) |
| `editor-date` / `editor-time` | Fecha y hora (zona horaria de la cuenta) |
| `error-scheduledAt` | Error de la fecha |
| `editor-schedule-summary` | Resumen «Se publicará el…» |
| `editor-local-time` | Hora local del navegador, si es distinta de la de la cuenta |
| `editor-save-draft`, `editor-schedule`, `editor-publish-now` | Acciones |
| `publish-confirm-dialog` | Confirmación de «Publicar ahora» (usa `confirm-accept` / `confirm-cancel`) |
| `editor-form-error` | Error general |
| `editor-preview` | Vista previa estilo móvil |

## Calendario
| testid | Elemento |
|---|---|
| `calendar-view-month` / `calendar-view-week` | Cambiar de vista |
| `calendar-month` / `calendar-week` | Cuadrícula de la vista activa |
| `calendar-prev`, `calendar-today`, `calendar-next` | Navegación |
| `calendar-title` | Mes o semana mostrados |
| `calendar-cell-<fecha>` | Celda de un día (destino al soltar) |
| `calendar-add-<fecha>` | «+» para crear una publicación ese día |
| `calendar-post-<id>` | Publicación (`data-status`; `draggable="true"` solo si está `scheduled`) |

## Lista de publicaciones
| testid | Elemento |
|---|---|
| `posts-filters` | Formulario de filtros |
| `filter-status`, `filter-from`, `filter-to`, `filter-clear` | Filtros |
| `posts-table` | Tabla |
| `post-row-<id>` | Fila (`data-status`) |
| `post-error-<id>` | `lastError` de una fallida |
| `post-edit-<id>` / `post-view-<id>` | Editar (draft/scheduled/failed) o ver |
| `post-cancel-<id>` | Cancelar (draft, scheduled o failed) |
| `post-retry-<id>` | Reintentar (failed) |
| `post-permalink-<id>` | Enlace a Instagram (published) |
| `post-delete-<id>` | Eliminar (todas salvo `publishing`; abre `confirm-dialog`) |

## Ajustes
| testid | Elemento |
|---|---|
| `password-form` | Formulario de cambio de contraseña |
| `password-current`, `password-new`, `password-confirm` | Campos |
| `password-submit` | Botón |
| `logout-button` | Cerrar sesión |

## Datos de la API simulada (MSW)
Con `VITE_USE_MOCKS=true`: usuario `admin` / contraseña `admin1234`. Cuentas `acc_1` (@mi_cuenta, Europe/Madrid) y `acc_2` (@mi_tienda, token a punto de caducar). Publicaciones `post_1`…`post_6` en todos los estados (ver `src/mocks/db.ts`).

## Ajustes por secciones (`/ajustes/<seccion>`: usuario, almacenamiento, sistema, cuentas, agente-ia)
| testid | Elemento |
|---|---|
| `settings-nav` | Navegación lateral (escritorio) |
| `settings-nav-usuario`, `settings-nav-almacenamiento`, `settings-nav-sistema`, `settings-nav-cuentas`, `settings-nav-agente-ia` | Enlaces de cada sección |
| `settings-nav-select` | Desplegable de secciones (móvil) |
| `settings-usuario` | Sección Mi usuario (contiene `password-*` y `logout-button`) |
| `system-section`, `system-version`, `system-health` (`data-status`), `system-timezone`, `system-basepath`, `system-publicurl`, `system-scheduler`, `system-sync`, `system-thresholds`, `system-backups`, `system-ffprobe` | Sección Sistema (solo lectura) |
| `settings-accounts`, `settings-accounts-link` | Sección Cuentas de Instagram y su enlace a `/cuentas` |
| `ai-section`, `ai-soon-badge`, `ai-intro`, `ai-form` | Agente IA: sección, distintivo «Próximamente», explicación y formulario |
| `ai-enabled`, `ai-provider`, `ai-model`, `ai-model-custom`, `ai-base-url`, `ai-api-key`, `ai-language`, `ai-hashtags`, `ai-max-chars`, `ai-monthly-limit`, `ai-tone`, `ai-template`, `ai-feature-<caption\|hashtags\|translate\|besttime>` | Controles (todos deshabilitados) |
| `ai-test`, `ai-save` | «Probar conexión» y «Guardar» (deshabilitados, tooltip «Disponible próximamente») |
| `ai-preview`, `ai-preview-button` | Vista previa estática del botón «✨ Generar descripción con IA» |
