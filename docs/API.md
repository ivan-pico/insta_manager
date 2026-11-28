# Contrato de la API interna (v0.1)

Este documento es el contrato entre `server/` (Fastify) y `web/` (React). Si un cambio lo rompe, actualiza este archivo en el mismo commit.

- Base: `/api`. JSON en peticiones y respuestas, salvo la subida de medios (`multipart/form-data`).
- Autenticación: cookie de sesión `im_session` (httpOnly, SameSite=Lax). Todas las rutas excepto `POST /api/auth/login`, `GET /api/health` y `GET /media/*` exigen sesión → si no, `401`.
- CSRF: las peticiones que modifican datos deben enviar la cabecera `X-CSRF-Token` con el valor devuelto por `GET /api/auth/me`.
- Errores: `{ "error": { "code": "STRING_CODE", "message": "texto legible en español" } }` con el código HTTP adecuado.
- Fechas: ISO 8601 en UTC (`2026-12-01T09:30:00.000Z`). La zona horaria de visualización va aparte (`timezone`, IANA).

## Salud
`GET /api/health` → `{ "status": "ok", "version": "0.1.0" }`

## Autenticación
- `POST /api/auth/login` `{ username, password }` → `200 { user: { id, username } }` + cookie. `401 INVALID_CREDENTIALS`, `429 TOO_MANY_ATTEMPTS`.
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
  appId: string;
  hasAppSecret: boolean;       // los secretos nunca se devuelven
  hasAccessToken: boolean;
  tokenExpiresAt: string | null;
  timezone: string;            // por defecto "Europe/Madrid"
  status: "unverified" | "ok" | "token_expiring" | "error";
  lastError: string | null;
  createdAt: string; updatedAt: string;
};
```
- `GET /api/accounts` → `{ accounts: Account[] }`
- `POST /api/accounts` `{ label, igUserId, appId, appSecret, accessToken, timezone? }` → `201 { account }`
- `PATCH /api/accounts/:id` (mismos campos, todos opcionales; secretos vacíos = no cambiar) → `{ account }`
- `DELETE /api/accounts/:id` → `204`
- `POST /api/accounts/:id/verify` → `{ account }` (llama a la API de Instagram, actualiza username/foto/seguidores/estado)
- `POST /api/accounts/:id/refresh-token` → `{ account }`
- `GET /api/accounts/:id/publishing-limit` → `{ quotaUsage: number, quotaTotal: number }`

## Medios
```ts
type Media = {
  id: string; accountId: string | null;
  kind: "image" | "video";
  mimeType: string; sizeBytes: number;
  width: number | null; height: number | null; durationSec: number | null;
  url: string;                 // URL pública absoluta (PUBLIC_BASE_URL + /media/<archivo>)
  createdAt: string;
};
```
- `POST /api/media` multipart campo `file` → `201 { media }`. `400 UNSUPPORTED_MEDIA`, `413 FILE_TOO_LARGE`.
- `GET /api/media/:id` → `{ media }`
- `DELETE /api/media/:id` → `204` (`409 MEDIA_IN_USE` si lo usa una publicación pendiente)
- `GET /media/:filename` → archivo estático, sin autenticación (Instagram lo descarga desde aquí).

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
  locationId: string | null;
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
- `GET /api/posts?accountId=&status=&from=&to=` → `{ posts: Post[] }` (`from`/`to` filtran por `scheduledAt` o `publishedAt`)
- `GET /api/posts/:id` → `{ post, media: Media[] }`
- `POST /api/posts` `{ accountId, type, caption, mediaIds, shareToFeed?, coverUrl?, locationId?, scheduledAt?, action: "draft" | "schedule" | "publish_now" }` → `201 { post }`. `422 VALIDATION_ERROR` con `details: [{ field, message }]`.
- `PATCH /api/posts/:id` (solo si `draft`, `scheduled` o `failed`) → `{ post }`
- `POST /api/posts/:id/publish` → `202 { post }` (publica ya)
- `POST /api/posts/:id/cancel` → `{ post }`
- `POST /api/posts/:id/retry` → `202 { post }`
- `DELETE /api/posts/:id` → `204` (no permitido en `publishing`)

## Reglas de validación (compartidas)
- `caption` ≤ 2200 caracteres y ≤ 30 hashtags; ≤ 20 menciones.
- Imagen: JPEG, ≤ 8 MB, relación de aspecto entre 4:5 y 1.91:1 (stories: cualquiera, recomendada 9:16).
- Vídeo (reel/story): MP4/MOV, ≤ 300 MB (reel) / ≤ 100 MB (story), 3 s – 15 min (reel), 3 – 60 s (story).
- `scheduledAt` debe ser al menos 2 minutos en el futuro y como mucho 75 días después.
- Carrusel: 2 a 10 elementos, imágenes y/o vídeos.
