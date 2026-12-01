# Changelog

## v0.3.0 — sin tag todavía

Multicuenta sin los fallos de v0.1.1 (BUG-MC-1 a 4) y borrado de publicaciones y comentarios de Instagram.

### Corregido (docs/MULTICUENTA.md)
- **BUG-MC-1** — `igUserId` único: migración `004` con índice `UNIQUE` (si ya hay duplicados no falla: avisa en el log y no lo crea hasta que se corrijan) y `409 ACCOUNT_DUPLICATE` en `POST` y `PATCH /api/accounts`; la web muestra el error en el formulario.
- **BUG-MC-2** — la web sube los medios con `accountId` (la cuenta elegida en el editor; al cambiar de cuenta se quitan los archivos de la anterior). El servidor rechaza usar un medio de otra cuenta y asigna los medios sin dueño a la cuenta de la primera publicación que los use.
- **BUG-MC-3** — el programador publica en paralelo entre cuentas y en serie dentro de cada una (`SCHEDULER_MAX_PARALLEL_ACCOUNTS`, por defecto 2). Un rate limit (4, 17, 32, 613) o el límite diario (9 / 2207042) pausa solo esa cuenta (`pausedUntil`) y reprograma sus publicaciones en vez de marcarlas como fallidas. Antes de publicar se consulta `content_publishing_limit`.
- **BUG-MC-4** — `GET /api/accounts/:id/usage` y aviso en la web de cuántas publicaciones pendientes y medios se borrarán; al borrar una cuenta se borran también sus medios (filas y archivos).
- Limitaciones: opción «Todas las cuentas» en el selector (Publicaciones, Calendario y Panel muestran la cuenta de cada elemento); `422 ACCOUNT_NOT_READY` al programar o publicar en cuentas `error` o `unverified`, con aviso en el editor.
- `ConfirmDialog` ya no devuelve el foco al botón «Cancelar» en cada render (impedía escribir en campos dentro del diálogo).

### Añadido
- Migración `005`: `accounts.paused_until` / `pause_reason` y `posts.deleted_on_instagram_at`.
- **Borrar de Instagram** (solo `facebook_login`, permiso `instagram_manage_contents`): `DELETE /api/instagram-media/:id` y `POST /api/posts/:id/delete-on-instagram`, ambos con `{ "confirm": "BORRAR" }`. El cliente usa `DELETE` y reintenta con `POST` + `method=delete` si la API no admite el método. Errores traducidos: permiso (10/200), elemento no borrable (-1 / 2207073), `instagram_login` no soportado. El post de la app no cambia de estado: se marca con `deletedOnInstagramAt`.
- **Comentarios** (ambos modos): listar con paginación y respuestas, responder, ocultar/mostrar y borrar, bajo `/api/instagram-media/:id/comments` y `/api/posts/:id/comments`. `GET /api/instagram-media/:id`.
- Web: botón «Borrar de Instagram» con diálogo de confirmación fuerte (miniatura, fecha, texto, aviso de irreversibilidad y escribir BORRAR), detalle de publicaciones sincronizadas (`/instagram/:id`) y panel de comentarios. `data-testid` documentados en `web/TESTIDS.md`.
- Variables nuevas: `SCHEDULER_MAX_PARALLEL_ACCOUNTS`, `SCHEDULER_RATE_LIMIT_PAUSE_MIN`, `SCHEDULER_DAILY_LIMIT_PAUSE_MIN`.
- Simulador E2E: borrado de medios (hijos de carrusel con error 2207073), comentarios con respuestas, ocultar y borrar.
- Documentación: permisos extra en `docs/CONFIGURACION_INSTAGRAM.md`, casos QA-M19 a QA-M25 en `docs/QA.md`, bugs marcados como resueltos en `docs/MULTICUENTA.md`.

### Para el dueño (Meta)
Para borrar publicaciones hay que añadir `instagram_manage_contents` y `pages_read_engagement` (y `instagram_manage_comments` para los comentarios) en la app de Meta y **generar un token nuevo**. Ver `docs/CONFIGURACION_INSTAGRAM.md`.

## v0.2.0 — 2026-12-01

Sincronización de las publicaciones que ya existen en el perfil de Instagram.

### Añadido
- Cliente: `listMedia` (`GET /{ig-user-id}/media`) con paginación por cursores, en `instagram_login` y `facebook_login`; si la API rechaza algún campo (error 100) reintenta con los campos básicos.
- Migración `003`: tabla `instagram_media` (upsert por cuenta + `ig_media_id`, URLs refrescadas en cada sincronización, nunca se descargan archivos) y columnas `accounts.last_sync_at` / `last_sync_error`.
- `POST /api/accounts/:id/sync-media` (manual), tarea periódica cada `IG_SYNC_INTERVAL_MIN` (360 min) para cuentas con estado `ok` y sincronización tras cada publicación correcta. Bloqueo por cuenta, pausa entre páginas, parada ante límites de uso (códigos 4, 17, 32, 613) y sincronización incremental (hasta encontrar elementos conocidos; primera vez hasta 500).
- `GET /api/instagram-media` (solo lectura, filtros `accountId`, `from`, `to`); las publicaciones de la app que coinciden no se duplican. `Account` incluye `lastSyncAt` y `lastSyncError`; `Post` incluye `source: "app"`.
- Web: publicaciones de Instagram con miniatura, distintivo «Instagram» y enlace en Publicaciones, Calendario y Panel (sin acciones de edición); filtro de origen; botón «Sincronizar publicaciones» en Cuentas con fecha y error de la última sincronización; mensaje cuando aún no se ha sincronizado.
- Variables nuevas: `IG_SYNC_INTERVAL_MIN`, `IG_SYNC_MAX_ITEMS`, `IG_SYNC_PAGE_SIZE`, `IG_SYNC_PAGE_DELAY_MS`.
- Pruebas: cliente, repositorio, ruta y programador; web con MSW; E2E con publicaciones previas en el simulador.

### Cambiado
- Las historias no se sincronizan (la API no las devuelve en `/media`).
- Corregidos dos avisos de lint (`no-useless-assignment`) y una prueba web que dependía de la hora del día.

## v0.1.1 — 2026-12-01

Despliegue en un VPS pequeño sin Docker, bajo una subruta.

### Añadido
- `BASE_PATH` (p. ej. `/insta`): API, `/media`, interfaz web y cookie de sesión bajo una subruta, configurable en tiempo de ejecución (el servidor inyecta la subruta en `index.html`; no hay que recompilar). `PUBLIC_BASE_URL` incluye la subruta. Funciona igual en la raíz.
- Despliegue sin Docker: `deploy/deploy.sh` (build local, rsync, `npm ci --omit=dev`, reinicio del servicio systemd y comprobación de salud; `--dry-run`), `deploy/remote-install.sh`, `deploy/nginx-insta-subruta.conf` y `deploy/.env.production.example`. Docker sigue disponible.
- Almacenamiento: `GET /api/storage` (uso, disco libre, umbrales y nivel `ok`/`warning`/`critical`), `GET /api/storage/cleanup-preview` y `POST /api/storage/cleanup` (limpieza manual con revalidación en servidor). Los medios borrados conservan la fila (`deletedAt`) y la publicación muestra «medio eliminado». Aviso en la cabecera y sección **Ajustes → Almacenamiento**. Los medios no caducan automáticamente.
- Copias de seguridad: `npm run backup -w server` (`server/dist/scripts/backup.js`) con la API `.backup()` de SQLite, gzip y rotación (`BACKUP_DIR`, `BACKUP_KEEP`).
- Variables nuevas: `BASE_PATH`, `SHARP_CONCURRENCY`, `SHARP_CACHE`, `STORAGE_WARN_UPLOADS_GB`, `STORAGE_WARN_DISK_FREE_PERCENT`, `STORAGE_CRITICAL_DISK_FREE_PERCENT`, `BACKUP_DIR`, `BACKUP_KEEP`.
- CI con matriz Node 22 y 24 (E2E solo en 22) y comprobación de los scripts de despliegue.
- Pruebas: servidor (subruta, almacenamiento, copias), web (subruta, almacenamiento) y E2E con el arnés servido bajo `/insta` y limpieza de medios.

### Cambiado
- Bajo consumo: sharp con 1 hilo y sin caché, y procesamiento de subidas en serie (las subidas ya se escribían en streaming a disco).
- Migración `002`: columna `media.deleted_at`.
- El healthcheck de Docker respeta `BASE_PATH`.
- `docs/DESPLIEGUE.md` reescrito (VPS Debian con nginx existente y servicio systemd, y Docker).

## v0.1.0 — 2026-11-29

Primera versión: publicar y programar contenido en Instagram.

### Añadido
- Login de administrador con sesión por cookie, CSRF y límite de intentos.
- Cuentas de Instagram (varias) con secretos cifrados (AES-256-GCM), modos *Instagram Login* y *Facebook / Unified Login*, verificación de conexión, cuota de publicación y renovación automática del token.
- Publicación de imagen, carrusel, reel y story mediante la Graph API (v27.0), con texto alternativo y colaboradores.
- Subida de medios con validación, conversión a JPEG y URL pública para Instagram.
- Programador con bloqueo contra doble publicación, reintentos y recuperación tras reinicio.
- Interfaz en español: panel, editor con vista previa, calendario (arrastrar para reprogramar), lista de publicaciones, cuentas y ajustes.
- Docker, CI en GitHub Actions y documentación: configuración de Instagram, despliegue, API y QA.
- Pruebas: 103 de servidor, 53 de web y 56 E2E con Playwright contra un simulador de la Graph API.

### Limitaciones conocidas
- No probado aún contra la API real de Instagram (ver plan manual en docs/QA.md).
- El límite de login cuenta también los accesos correctos (5 cada 15 min por IP).
- El límite diario de Instagram (código 9 / 2207042) deja la publicación en error sin reintento automático.
- Tras un error transitorio en «Publicar ahora» la publicación aparece como «Programada» sin fecha hasta el reintento.

## Sin publicar — Ajustes por secciones
### Añadido
- Ajustes organizado en secciones con URL propia (`/ajustes/usuario|almacenamiento|sistema|cuentas|agente-ia`; `/ajustes` redirige a la primera). Navegación lateral en escritorio y desplegable en móvil.
- Sección «Sistema» (solo lectura) y `GET /api/system/info` (requiere sesión; sin secretos).
- Sección «Agente IA»: solo interfaz, deshabilitada y marcada «Próximamente». Diseño en `docs/AGENTE_IA.md`.
- Pruebas: servidor, web y `e2e/tests/11-ajustes.spec.ts`.
### Cambiado
- Contraseña y cierre de sesión pasan a «Mi usuario» y el almacenamiento a su propia sección (mismos `data-testid`).
