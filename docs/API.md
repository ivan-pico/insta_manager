# Contrato de la API interna (v0.2.0)

Este documento es el contrato entre `server/` (Fastify) y `web/` (React). Si un cambio lo rompe, actualiza este archivo en el mismo commit.

- Base: `/api`. Si el servidor se ejecuta con `BASE_PATH=/insta`, **todas** las rutas (`/api/...`, `/media/...` y la web) cuelgan de ese prefijo: `/insta/api/...`, `/insta/media/...`. En este documento las rutas se escriben sin prefijo. La cookie de sesión lleva `Path=<BASE_PATH>` (o `/` si no hay). JSON en peticiones y respuestas, salvo la subida de medios (`multipart/form-data`).
- Autenticación: cookie de sesión `im_session` (httpOnly, SameSite=Lax). Todas las rutas excepto `POST /api/auth/login`, `GET /api/health` y `GET /media/*` exigen sesión → si no, `401`.
- CSRF: las peticiones que modifican datos deben enviar la cabecera `X-CSRF-Token` con el valor devuelto por `GET /api/auth/me`.
- Errores: `{ "error": { "code": "STRING_CODE", "message": "texto legible en español" } }` con el código HTTP adecuado.
  Códigos comunes: `401 UNAUTHORIZED` (sin sesión), `403 CSRF_INVALID`, `404 NOT_FOUND`, `422 VALIDATION_ERROR` (con `details`), `409` (conflictos de estado, ver cada ruta), `502 INSTAGRAM_ERROR` (la API de Instagram devolvió un error; `message` lleva el detalle), `500 INTERNAL_ERROR`.
- Fechas: ISO 8601 en UTC (`2026-12-01T09:30:00.000Z`). La zona horaria de visualización va aparte (`timezone`, IANA).

## Salud
`GET /api/health` → `{ "status": "ok", "version": "0.2.0" }`

## Autenticación
- `POST /api/auth/login` `{ username, password }` → `200 { user: { id, username } }` + cookie. `401 INVALID_CREDENTIALS`, `429 TOO_MANY_ATTEMPTS` (máximo 5 peticiones de login por IP cada 15 minutos, sean correctas o no).
- `POST /api/auth/logout` → `204`.
- `GET /api/auth/me` → `{ user: { id, username }, csrfToken }`.
- `POST /api/auth/password` `{ currentPassword, newPassword }` → `204`.

El primer usuario se crea al arrancar a partir de `ADMIN_USERNAME` / `ADMIN_PASSWORD` si la tabla está vacía.

## Cuentas de Instagram
```ts
type Account = {
  id: string;
  label: string;               // nombre interno, p. ej. "Moments Viajes"
  igUserId: string;            // ID de la cuenta profesional de Instagram
  username: string | null;     // rellenado al verificar
  profilePictureUrl: string | null;
  followersCount: number | null;
  apiMode: "instagram_login" | "facebook_login"; // por defecto "facebook_login" al crear
  appId: string;
  hasAppSecret: boolean;       // los secretos nunca se devuelven
  hasAccessToken: boolean;
  tokenExpiresAt: string | null;
  timezone: string;            // por defecto "Europe/Madrid"
  status: "unverified" | "ok" | "token_expiring" | "error";
  lastError: string | null;
  lastSyncAt: string | null;   // última sincronización de publicaciones de Instagram (null = nunca)
  lastSyncError: string | null; // error de la última sincronización, si lo hubo
  createdAt: string; updatedAt: string;
};
```
- `GET /api/accounts` → `{ accounts: Account[] }`
- `POST /api/accounts` `{ label, igUserId, appId, appSecret?, accessToken, timezone?, apiMode? }` → `201 { account }` (`status: "unverified"`)
- `GET /api/accounts/:id` → `{ account }`
- `PATCH /api/accounts/:id` (mismos campos, todos opcionales; secretos vacíos o `null` = no cambiar) → `{ account }`. Cambiar `igUserId`, `apiMode` o `accessToken` devuelve la cuenta a `unverified`; un token nuevo borra `tokenExpiresAt`.
- `DELETE /api/accounts/:id` → `204` (borra también sus publicaciones). `409 ACCOUNT_BUSY` si hay una publicación en curso.
- `POST /api/accounts/:id/verify` → `{ account }` (llama a la API de Instagram, actualiza username/foto/seguidores/estado). Errores: `502 INSTAGRAM_ERROR` (la cuenta queda en `error` si no es transitorio, con `lastError`), `422 ACCOUNT_MISMATCH` (en `instagram_login`, el `user_id` del token no coincide con `igUserId`).
- `POST /api/accounts/:id/refresh-token` → `{ account }`. Solo `instagram_login`; en `facebook_login` → `422 TOKEN_REFRESH_UNSUPPORTED`. Token ya caducado → `422 TOKEN_EXPIRED`. Error de Instagram → `502 INSTAGRAM_ERROR`.
- `GET /api/accounts/:id/publishing-limit` → `{ quotaUsage: number, quotaTotal: number }` (`quotaTotal` es `config.quota_total` de la API, no un valor fijo). Error → `502 INSTAGRAM_ERROR`.
- `POST /api/accounts/:id/sync-media` → `{ account, sync: SyncResult }`. Trae las publicaciones ya existentes del perfil de Instagram (ver «Sincronización»). `SyncResult = { fetched, created, updated, linked, stopped: "complete" | "known" | "limit" | "rate_limited" | "error", error: string | null }`. Un límite de uso de la API (códigos 4, 17, 32, 613) **no** es un fallo: responde `200` con `stopped: "rate_limited"`, conserva lo ya traído y deja el aviso en `account.lastSyncError`. Otros errores de Instagram → `502 INSTAGRAM_ERROR` (también en `lastSyncError`). Ya hay una sincronización de esa cuenta en curso → `409 SYNC_IN_PROGRESS`.
- Sin token guardado, verify/refresh/limit/sync-media → `422 MISSING_ACCESS_TOKEN`.

### Modos de API (`apiMode`)
- `instagram_login` — "Instagram API with Instagram Login". Host `graph.instagram.com`. Verificación con `GET /me?fields=user_id,username,profile_picture_url,followers_count,account_type` (`igUserId` debe ser el `user_id`). Renovación con `GET /refresh_access_token?grant_type=ig_refresh_token` (token ≥ 24 h y no caducado).
- `facebook_login` — Facebook Login for Business / token de usuario de sistema. Host `graph.facebook.com`. Verificación con `GET /{igUserId}?fields=username,profile_picture_url,followers_count`. El token no se renueva automáticamente; si no tiene `tokenExpiresAt` se considera sin caducidad.
- La publicación usa en ambos modos `POST /{igUserId}/media` y `POST /{igUserId}/media_publish`.

### Renovación automática
Una tarea diaria renueva los tokens `instagram_login` que caducan en < 10 días (o sin caducidad conocida y con > 24 h). Si falla y el token sigue vigente → `token_expiring`; si ha caducado → `error`. En `facebook_login` con caducidad < 10 días → `token_expiring` (renovación manual).

## Medios
```ts
type Media = {
  id: string; accountId: string | null;
  kind: "image" | "video";
  mimeType: string; sizeBytes: number;
  width: number | null; height: number | null; durationSec: number | null;
  url: string | null;          // URL pública absoluta (PUBLIC_BASE_URL + /media/<archivo>); null si está eliminado
  createdAt: string;
  deletedAt: string | null;    // fecha en que se borró el archivo en una limpieza manual (la fila se conserva)
};
```
- `POST /api/media` multipart campo `file` (y opcional `accountId`) → `201 { media }`. `400 UNSUPPORTED_MEDIA`, `413 FILE_TOO_LARGE`, `422` si `accountId` no existe.
  - El tipo se detecta por el contenido (magic bytes): JPEG, PNG, WebP, MP4, MOV. PNG y WebP se convierten a JPEG (Instagram solo acepta JPEG), así que `mimeType` de una imagen siempre es `image/jpeg`.
  - Máximo 300 MB por subida; imágenes ≤ 8 MB (tras la conversión). Aspecto y duración se validan al crear/programar la publicación, porque dependen del tipo (las stories admiten cualquier aspecto).
  - Vídeo: `width`/`height`/`durationSec` con ffprobe; si no está disponible quedan `null` y no se valida la duración.
- `GET /api/media/:id` → `{ media }`
- `DELETE /api/media/:id` → `204` (`409 MEDIA_IN_USE` si lo usa una publicación en `draft`, `scheduled`, `publishing` o `failed`)
- `GET /media/:filename` → archivo estático, sin autenticación (Instagram lo descarga desde aquí). `404` si el archivo fue eliminado.
- Las subidas se escriben en streaming a disco (nunca se cargan enteras en memoria) y se procesan de una en una (cola en serie; sharp con 1 hilo y sin caché por defecto).
- Un medio con `deletedAt` no se puede añadir a una publicación (`422`, campo `mediaIds.N`); las publicaciones ya publicadas/canceladas lo conservan en su historial y la web muestra «medio eliminado».

## Almacenamiento y limpieza manual
Los medios **no caducan automáticamente**: solo se borran a mano (o con `DELETE /api/media/:id`).

- `GET /api/storage` →
  ```ts
  {
    uploads: { bytes: number; files: number };            // carpeta UPLOADS_DIR
    disk: { totalBytes: number; freeBytes: number; freePercent: number };  // fs.statfs
    thresholds: { warnUploadsBytes: number; warnDiskFreePercent: number; criticalDiskFreePercent: number };
    level: "ok" | "warning" | "critical";
    reasons: string[];                                    // motivos legibles del nivel
  }
  ```
  `critical` si el espacio libre del disco < `STORAGE_CRITICAL_DISK_FREE_PERCENT` (def. 5); `warning` si < `STORAGE_WARN_DISK_FREE_PERCENT` (def. 15) o si los medios superan `STORAGE_WARN_UPLOADS_GB` (def. 5).
- `GET /api/storage/cleanup-preview?olderThanDays=N` (1–3650) →
  `{ olderThanDays, cutoff, items: [{ id, kind, filename, sizeBytes, createdAt, reason, referenceAt }], count, totalBytes }`.
  Candidatos: medios cuyas publicaciones están **todas** en `published` o `cancelled` y la más reciente (`publishedAt`, o `updatedAt` si no hay) es anterior a N días, y medios **huérfanos** (sin publicación) creados hace más de N días (`reason`: `old_post` | `orphan`). Nunca incluye medios usados por borradores, programadas, publicando o fallidas.
- `POST /api/storage/cleanup` `{ olderThanDays, mediaIds: string[] }` → `200 { deleted, freedBytes, skipped: string[] }`. Revalida en el servidor: solo borra los ids que siguen siendo candidatos; el resto va en `skipped`. Borra el archivo y marca la fila con `deletedAt`.

## Sistema
- `GET /api/system/info` (requiere sesión; solo lectura) →
  ```ts
  {
    version: string;
    health: { status: "ok" | "error"; database: boolean };
    defaultTimezone: string;                 // DEFAULT_TIMEZONE
    basePath: string;                        // BASE_PATH ("" = raíz)
    publicBaseUrl: string;                   // PUBLIC_BASE_URL
    scheduler: { enabled: boolean; intervalMs: number };
    sync: { intervalMin: number };           // IG_SYNC_INTERVAL_MIN (0 = desactivada)
    storageThresholds: { warnUploadsGb: number; warnDiskFreePercent: number; criticalDiskFreePercent: number };
    backups: { dir: string; keep: number };  // carpeta de copias y nº que se conservan
    ffprobeAvailable: boolean;               // si ffprobe responde (sin revelar su ruta)
  }
  ```
  Nunca devuelve secretos (`ENCRYPTION_KEY`, `SESSION_SECRET`, contraseñas), tokens ni rutas de claves.

## Publicaciones
```ts
type PostType = "image" | "carousel" | "reel" | "story";
type PostStatus = "draft" | "scheduled" | "publishing" | "published" | "failed" | "cancelled";
type Post = {
  id: string; accountId: string;
  type: PostType;
  caption: string;             // máx. 2200 caracteres, máx. 30 hashtags
  mediaIds: string[];          // ordenados; carousel 2-10; image/reel/story 1
  shareToFeed: boolean;        // solo reels
  coverUrl: string | null;     // portada opcional de reel
  locationId: string | null;   // no admitido en stories
  altText: string | null;      // texto alternativo; solo type "image", máx. 1000 caracteres
  collaborators: string[];     // usernames (sin @), máx. 3; no admitido en stories
  scheduledAt: string | null;  // UTC; null = borrador o "publicar ahora"
  status: PostStatus;
  attempts: number;
  lastError: string | null;
  igMediaId: string | null;
  permalink: string | null;
  publishedAt: string | null;
  createdAt: string; updatedAt: string;
};
```
- `GET /api/posts?accountId=&status=&from=&to=` → `{ posts: Post[] }` (`from`/`to` filtran por `scheduledAt` o `publishedAt`; `status` admite varios separados por comas, p. ej. `status=scheduled,failed`). Orden: más recientes primero por `scheduledAt` → `publishedAt` → `createdAt`.
- `GET /api/posts/:id` → `{ post, media: Media[] }`
- `POST /api/posts` `{ accountId, type, caption, mediaIds, shareToFeed?, coverUrl?, locationId?, altText?, collaborators?, scheduledAt?, action: "draft" | "schedule" | "publish_now" }` → `201 { post }`. `422 VALIDATION_ERROR` con `details: [{ field, message }]` (`field` como `caption`, `scheduledAt`, `mediaIds.0`...).
  - `draft`: validación ligera (texto, existencia de medios, campos); no exige número de medios ni fecha.
  - `schedule`: validación completa + `scheduledAt` obligatorio → `status: "scheduled"`.
  - `publish_now`: validación completa → `status: "publishing"`, `scheduledAt: null`; se publica en segundo plano (consulta `GET /api/posts/:id` para ver el resultado).
  - `shareToFeed` por defecto `true` en reels (siempre `false` en otros tipos).
- `PATCH /api/posts/:id` (solo si `draft`, `scheduled` o `failed`; si no, `409 POST_NOT_EDITABLE`) → `{ post }`. Mismos campos que el POST, todos opcionales, y `action` opcional: sin `action` conserva el estado; `action` cambia de estado como en el POST. Editar una programada sin cambiar `scheduledAt` no vuelve a exigir la antelación mínima.
- `POST /api/posts/:id/publish` → `202 { post }` (publica ya; desde `draft`, `scheduled` o `failed`; si no, `409 INVALID_STATUS`)
- `POST /api/posts/:id/cancel` → `{ post }` (desde `draft`, `scheduled` o `failed`; si no, `409 INVALID_STATUS`)
- `POST /api/posts/:id/retry` → `202 { post }` (solo desde `failed`; reinicia `attempts` a 0)
- `DELETE /api/posts/:id` → `204` (`409 POST_PUBLISHING` en `publishing`)

## Sincronización de publicaciones de Instagram (v0.2.0)
La app lee el perfil con `GET /{igUserId}/media` (mismo endpoint en `instagram_login` y `facebook_login`; solo cambia el host) y lo guarda en la tabla `instagram_media`. Son publicaciones **de solo lectura**: no se pueden editar, cancelar ni reintentar desde la app. Los archivos nunca se descargan: se guardan las URLs de miniatura/medio de Instagram, que caducan y se refrescan en cada sincronización.

- Campos pedidos: `id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,children{id,media_type,media_url,thumbnail_url}`. Si la API rechaza algún campo (error 100) se reintenta con el conjunto básico (sin `media_product_type`, `like_count` ni `comments_count`).
- Paginación por cursores (`paging.cursors.after`, `paging.next`), 50 por página (`IG_SYNC_PAGE_SIZE`) con pausa entre páginas (`IG_SYNC_PAGE_DELAY_MS`, 1 s).
- Primera sincronización: hasta `IG_SYNC_MAX_ITEMS` (500). Siguientes: se avanza hasta la primera página que contenga elementos ya conocidos.
- Cuándo se ejecuta: manualmente (`POST /api/accounts/:id/sync-media`), cada `IG_SYNC_INTERVAL_MIN` minutos (360; `0` la desactiva) para las cuentas con estado `ok`, y tras cada publicación correcta desde la app. Un bloqueo por cuenta evita solapes.
- Límites de uso (códigos 4, 17, 32, 613): se detiene, conserva lo traído y reintenta en el siguiente ciclo.
- Si un `ig_media_id` coincide con una publicación creada en la app, no se duplica: el listado de Instagram la omite, y a la publicación de la app se le completa el `permalink` si faltaba.
- Las historias no se sincronizan (`/media` no las devuelve).

### `GET /api/instagram-media?accountId=&from=&to=`
→ `{ media: InstagramPost[] }`, más recientes primero. `from`/`to` (ISO 8601) filtran por `publishedAt`. No incluye las que fueron creadas desde la app (esas salen en `/api/posts`).
```ts
type InstagramPost = {
  id: string;                  // id interno
  source: "instagram";         // las de /api/posts llevan source "app"
  accountId: string;
  igMediaId: string;
  type: "image" | "carousel" | "reel" | "story"; // deducido de media_type / media_product_type
  mediaType: string | null;    // IMAGE | VIDEO | CAROUSEL_ALBUM
  mediaProductType: string | null; // FEED | REELS | STORY | AD (puede ser null)
  caption: string;
  permalink: string | null;
  mediaUrl: string | null;     // caduca; se refresca al sincronizar
  thumbnailUrl: string | null;
  children: { id: string; mediaType: string | null; mediaUrl: string | null; thumbnailUrl: string | null }[];
  likeCount: number | null; commentsCount: number | null;
  status: "published";
  publishedAt: string | null;  // timestamp de Instagram (UTC)
  syncedAt: string;
};
```
Decisión de contrato: se usa un endpoint aparte para no alterar `GET /api/posts` (su respuesta y sus filtros no cambian; solo se añade `source: "app"` a cada `Post`). La web combina ambos.

### Programador
- Cada 30 s publica las `scheduled` vencidas (`scheduledAt <= ahora`). Los contenedores de Instagram se crean en el momento de publicar (caducan a las 24 h).
- Errores transitorios (límites, caídas, timeouts): vuelve a `scheduled` y reintenta con backoff exponencial (1, 2 y 4 min), máximo 3 reintentos; `attempts` cuenta los intentos y `lastError` indica el reintento programado. Errores permanentes → `failed`.
- Si el servidor se reinicia a mitad de una publicación: si aún no se había creado el contenedor vuelve a `scheduled`; si ya se había enviado a Instagram pasa a `failed` con un aviso para comprobarlo antes de reintentar (nunca se publica dos veces).

## Reglas de validación (compartidas)
- `caption` ≤ 2200 caracteres y ≤ 30 hashtags; ≤ 20 menciones.
- Imagen: JPEG, ≤ 8 MB, relación de aspecto entre 4:5 y 1.91:1 (stories: cualquiera, recomendada 9:16).
- Vídeo (reel/story): MP4/MOV, ≤ 300 MB (reel) / ≤ 100 MB (story), 3 s – 15 min (reel), 3 – 60 s (story).
- `scheduledAt` debe ser al menos 2 minutos en el futuro y como mucho 75 días después.
- Carrusel: 2 a 10 elementos, imágenes y/o vídeos. Imágenes con las reglas de imagen; vídeos MP4/MOV ≤ 300 MB y 3 – 60 s.
- `coverUrl` (solo reels) y las URLs de medios deben ser http(s) y solo ASCII.
- `collaborators`: máx. 3 usernames válidos (`[A-Za-z0-9._]`, sin repetir); no en stories. `altText`: solo imágenes.
