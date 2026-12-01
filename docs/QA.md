# Plan de QA

Estrategia de pruebas de Insta Manager (v0.1), cómo ejecutarla y plan de pruebas manual contra la cuenta real de Instagram.

- [1. Estrategia](#1-estrategia)
- [2. Cómo ejecutar cada nivel](#2-cómo-ejecutar-cada-nivel)
- [3. Matriz de casos automáticos](#3-matriz-de-casos-automáticos)
- [4. Decisiones de integración web ↔ servidor](#4-decisiones-de-integración-web--servidor)
- [5. Plan de pruebas manual con la cuenta real](#5-plan-de-pruebas-manual-con-la-cuenta-real)
- [6. Lo que las pruebas automáticas no cubren](#6-lo-que-las-pruebas-automáticas-no-cubren)

## 1. Estrategia

Hay tres niveles automáticos y uno manual. Cada nivel se apoya en el anterior y busca cosas distintas.

| Nivel | Dónde | Qué prueba | Qué simula |
| --- | --- | --- | --- |
| Unitario / de integración del servidor | `server/test` (Vitest) | Validación, cifrado, cliente de Instagram, programador, rutas HTTP con SQLite en memoria, SPA | La Graph API (`fetch` inyectado) y el reloj |
| Unitario / de componentes de la web | `web/src/test` (Vitest + Testing Library + MSW) | Formularios, validación en vivo, flujos de pantalla, reglas compartidas | Toda la API (MSW) |
| **E2E** | `e2e/` (Playwright) | La web compilada contra el **servidor real** (`server/dist`) con una BD temporal, subida real de archivos, programador real y descarga real de los medios | **Solo la Graph API de Instagram** (simulador HTTP local en `e2e/harness/simulator.mjs`) y el reloj del servidor |
| Manual | Sección 5 | Todo lo que solo Instagram puede confirmar: permisos, formatos reales, tokens, cuota, aspecto en la app | Nada |

Principios:

1. El contrato [API.md](API.md) manda. Si la web y el servidor discrepan, se corrige la web salvo que el contrato esté mal.
2. Las reglas de validación existen en cliente y servidor: hay pruebas de paridad (mismo resultado en el conteo de caracteres, hashtags y menciones; mismos límites de medios).
3. Los medios de prueba se **generan por código** (sharp y ffmpeg, en `e2e/.generated/`); no se suben binarios al repositorio.
4. Las pruebas E2E no tocan Instagram ni el reloj real: el simulador reproduce el flujo de la Graph API (crear contenedor → sondear estado → `media_publish` → permalink), **descarga la URL del medio** como haría Instagram y permite inyectar fallos.

### El simulador de la Graph API

Es un servidor HTTP mínimo (`e2e/harness/simulator.mjs`) al que apunta `IG_GRAPH_HOST`. Admite:

- Tokens de prueba con la forma `igt_<userId>_<usuario>` (Instagram Login), `fbt_…` (Facebook / Unified Login) e `igx_…` (caducado, error 190).
- Reglas de fallo por operación (`create_container`, `container_status`, `media_publish`, `profile`, `refresh`, `limit`, `permalink`), con filtro por texto del `caption` para apuntar a una publicación concreta.
- Estado de consulta (`/__sim/state`) con los contenedores creados, lo publicado y las peticiones recibidas.
- Control del reloj del servidor (`/__sim/clock`): el arnés (`e2e/harness/start.mjs`) inyecta un `now()` con desplazamiento. Así «programar para dentro de 5 minutos» se prueba en segundos (programador cada 1 s y backoff de reintentos de 2/4/8 s).

## 2. Cómo ejecutar cada nivel

Requisitos: Node 22, `npm ci` en la raíz y `ffmpeg`/`ffprobe` instalados (los usan los tests de vídeo y la generación de medios).

```bash
npm ci

# Unitarios e integración del servidor y de la web
npm test                       # server (Vitest) + web (Vitest/MSW)
npm run test -w server
npm run test -w web

# Calidad estática
npm run lint
npm run typecheck              # incluye e2e/

# E2E (una sola vez: instalar el navegador)
npm run build                  # el arnés sirve server/dist y web/dist
npx playwright install chromium        # en CI: npx playwright install --with-deps chromium
npm run e2e                    # todo el E2E
npm run e2e -w e2e -- 05-failures      # un archivo
npm run e2e -w e2e -- -g QA-030        # un caso por ID
npm run e2e:ui -w e2e                  # modo interactivo
```

Notas:

- El E2E arranca solo el servidor, la BD temporal (se borra al terminar) y el simulador, en los puertos 3100 y 3101 (`E2E_PORT`, `E2E_SIM_PORT`). Con `E2E_LOG_LEVEL=info` se ven los logs del servidor.
- Las pruebas se ejecutan en serie (un solo servidor con estado). `99-contrasena` va al final porque cambiar la contraseña cierra las demás sesiones.
- El límite de login (5 intentos por IP cada 15 min, cuenten o no como fallidos) se esquiva en las pruebas con cabeceras `X-Forwarded-For` distintas por archivo (el arnés activa `TRUST_PROXY`).
- En CI el job `e2e` del workflow compila, instala Chromium y sube el informe de Playwright si falla.

## 3. Matriz de casos automáticos

Los casos E2E llevan el ID en el título del test (`-g QA-030`). Los niveles unitarios cubren además las reglas de validación, el cifrado, el cliente de Instagram, el programador (reintentos, recuperación tras reinicio) y los formularios; se listan por área.

| ID | Área | Caso | Resultado esperado |
| --- | --- | --- | --- |
| QA-001 | Login | Contraseña incorrecta | Mensaje de credenciales incorrectas; no entra |
| QA-002 | Login | Login correcto | Entra; cookie `im_session` httpOnly y SameSite=Lax, no visible desde JS |
| QA-003 | Login | Ruta protegida sin sesión | Redirige al login; la API responde 401 `UNAUTHORIZED` |
| QA-004 | Login | Cerrar sesión | La sesión deja de valer (401) |
| QA-005 | Login | 5 intentos y uno más | `429 TOO_MANY_ATTEMPTS` aunque el sexto sea correcto |
| QA-010 | Cuentas | Añadir cuenta Instagram Login (apps antiguas), probar conexión | Estado «Conectada», @usuario, seguidores y cuota `0/100` |
| QA-010 | Cuentas | Secretos | Token y App Secret no aparecen en ninguna respuesta ni en el DOM; solo `hasAccessToken`/`hasAppSecret` |
| QA-011 | Cuentas | Añadir cuenta Facebook / Unified Login (modo de las apps nuevas) | Verifica por `GET /{igUserId}`; «Renovar token» deshabilitado; refresh por API → 422 `TOKEN_REFRESH_UNSUPPORTED` |
| QA-012 | Cuentas | Renovar token (Instagram Login) | Token nuevo guardado (el siguiente verify usa el renovado), caducidad ≈ 60 días |
| QA-013 | Cuentas | Token caducado | Error visible, cuenta en `error` con aviso |
| QA-014 | Cuentas | `user_id` del token ≠ `igUserId` | 422 `ACCOUNT_MISMATCH` |
| QA-015 | Cuentas | Editar sin reenviar secretos y eliminar | El token sigue guardado; la cuenta desaparece |
| QA-016 | Cuentas | Validación del formulario | Errores por campo |
| QA-020 | Publicar ahora | Imagen con texto, alt text y colaboradores | Pasa a «publicada» sola, con permalink; Instagram recibe URL pública descargable, `alt_text` y `collaborators` |
| QA-021 | Publicar ahora | Carrusel (2 imágenes + vídeo) reordenado | `media_type=CAROUSEL`, hijos en el orden elegido |
| QA-022 | Publicar ahora | Reel sin feed y con portada | `REELS`, `share_to_feed=false`, `cover_url` |
| QA-023 | Publicar ahora | Story de imagen y de vídeo | `STORIES`, sin texto ni colaboradores |
| QA-024 | Publicar ahora | Borrador sin medios → completar → publicar | El borrador admite medios incompletos; se publica con un PATCH con `action` |
| QA-025 | Publicar ahora | Publicar ahora una programada | Se publica y pierde `scheduledAt` |
| QA-026 | Publicar ahora | Editar/cancelar/publicar/reintentar una publicada | 409 (`POST_NOT_EDITABLE` / `INVALID_STATUS`); no se republica |
| QA-030 | Programación | Programar a +5 min | Aparece en el calendario como programada; no se publica antes de hora; al llegar la hora se publica sola |
| QA-031 | Programación | Arrastrar en el calendario | Cambia el día y conserva la hora |
| QA-032 | Programación | Cancelar una programada | Queda cancelada y nunca se publica; ya no es editable |
| QA-033 | Programación | Cancelar borrador y cancelar dos veces | 200 la primera vez; 409 `INVALID_STATUS` la segunda |
| QA-034 | Programación | Editar fecha desde el editor | Se actualiza `scheduledAt` y sigue programada |
| QA-035 | Programación | Reloj del servidor adelantado | El error 422 del servidor se muestra en el campo de fecha |
| QA-036 | Programación | Cuenta en otra zona horaria | La hora escrita se interpreta en la zona de la cuenta, no en la del navegador |
| QA-040 | Fallos | Contenedor en `ERROR` | `failed` con el mensaje de Instagram; «Reintentar» publica |
| QA-041 | Fallos | Error transitorio (HTTP 500, código 2) | Vuelve a `scheduled` con «reintento 1 de 3» y se publica solo |
| QA-042 | Fallos | Error transitorio persistente | `failed` tras 3 reintentos (4 intentos); se puede cancelar |
| QA-043 | Fallos | Token inválido (190) al publicar | `failed` sin reintentos y la cuenta pasa a `error` |
| QA-044 | Fallos | Límite diario de Instagram | `failed` con el mensaje de Instagram |
| QA-045 | Fallos | Eliminar una fallida | Desaparece (404) |
| QA-046 | Fallos | Filtro `status=a,b` | Devuelve ambos estados; un valor inventado da 422 |
| QA-050 | Validación | Texto > 2200 | Contador en rojo, error y no se envía nada |
| QA-051 | Validación | > 30 hashtags | Error y no se envía |
| QA-052 | Validación | Paridad cliente/servidor | 2200 emojis válidos (puntos de código); 30 hashtags y 20 menciones válidos; 31/21 rechazados; `a#b`, `x&#y` y correos no cuentan |
| QA-053 | Validación | Carrusel con 1 elemento | Error «al menos 2» |
| QA-054 | Validación | Carrusel con 11 elementos | Error «máximo 10»; al quitar uno se puede programar |
| QA-055 | Validación | Fecha pasada, < 2 min, > 75 días | Error de fecha y no se envía |
| QA-056 | Validación | Programar sin fecha | Error de fecha |
| QA-057 | Validación | Imagen con aspecto 5:1 | Error en el elemento; en una story es válida |
| QA-058 | Validación | Vídeo de 1 s en reel; vídeo de 65 s | < 3 s inválido; 65 s válido en reel, inválido en carrusel (3–60 s) |
| QA-059 | Validación | Colaboradores | Máx. 3 y no en stories; `altText` solo en imágenes (422 del servidor) |
| QA-060 | Validación | `details[].field` de medios | `mediaIds` / `mediaIds.N` y mensaje visible en el editor |
| QA-070 | Contrato | CSRF | Sin cabecera o incorrecta → 403 `CSRF_INVALID`; las lecturas no lo exigen |
| QA-071 | Contrato | Subida de medios | Devuelve `width`, `height`, `durationSec`; archivo público descargable |
| QA-072 | Contrato | Formato no soportado | 400 `UNSUPPORTED_MEDIA` |
| QA-073 | Contrato | PATCH con `action` | Cambia de estado; sin `action` lo conserva; `MEDIA_IN_USE` al borrar un medio pendiente |
| QA-074 | Contrato | Borrar cuenta / `GET /api/accounts/:id` | Se borran sus publicaciones; 404 si no existe |
| QA-075 | Contrato | `publishing-limit` | `{quotaUsage, quotaTotal}`; fallo de Instagram → 502 `INSTAGRAM_ERROR` |
| QA-076 | Contrato | SPA y estáticos | El servidor sirve la web y el fallback del cliente; `/api/*` y `/media/*` inexistentes → 404 |
| QA-080 | Ajustes | Cambio de contraseña | Actual incorrecta → error; < 8 caracteres → error; cambio correcto y la antigua deja de valer |
| QA-090 | Sesión | Cookie perdida durante el uso | La web vuelve al login |
| QA-091 | Sesión | Token CSRF obsoleto | La web lo renueva y reintenta sola |
| QA-092 | Panel | Resumen | Próximas, publicadas y con error en su sección |

Cobertura de los niveles unitarios (resumen, ver cada archivo):

- Servidor: `validation.test.ts` (reglas, configuración), `crypto.test.ts`, `instagram-client.test.ts` (parámetros de cada tipo de publicación, errores, sondeo), `media-process.test.ts` (tipos por magic bytes, conversión a JPEG, ffprobe), `scheduler.test.ts` (reclamo atómico, backoff, recuperación tras reinicio, renovación diaria de tokens), `routes.test.ts` (todas las rutas y códigos de error), `spa.test.ts`.
- Web: `auth.test.tsx`, `accounts.test.tsx`, `editor.test.tsx` (contadores, validación, subida, borrador/programar/publicar ahora, alt text y colaboradores), `posts.test.tsx` (lista, filtros, cancelar, reintentar, eliminar, calendario), `rules.test.ts` (paridad con el servidor).

## 4. Decisiones de integración web ↔ servidor

Resultado de revisar el código real del servidor contra las dudas que dejó el frontend. Lo marcado **(web)** se corrigió en `web/`.

| Tema | Comportamiento real del servidor | Acción |
| --- | --- | --- |
| `PATCH /api/posts/:id` con `action` | Admite `action` y cambia de estado; sin `action` conserva el estado | **(web)** «Publicar ahora» sobre una existente usaba `PATCH` sin `action` (+ `POST /publish`); en una programada el `PATCH` fallaba con 422 «Indica la fecha». Ahora es un único `PATCH` con `action: "publish_now"` |
| Borradores con medios incompletos | Un borrador no exige número de medios ni fecha | Sin cambios (la web ya lo permitía); cubierto por QA-024 y QA-073 |
| Cancelar | Desde `draft`, `scheduled` y `failed` | **(web)** el botón «Cancelar» solo salía en programadas |
| Caracteres | Puntos de código (`[...texto].length`) | Igual que la web; QA-052 |
| Hashtags y menciones | Mismas expresiones regulares | Igual que la web; test de paridad en ambos lados |
| Vídeos de carrusel | ≤ 300 MB y 3–60 s | **(web)** aplicaba los límites de reel (3 s–15 min) |
| Error CSRF | `403 CSRF_INVALID` | La web ya reintentaba si el código contiene `CSRF`; QA-070 y QA-091 |
| `details[].field` | `caption`, `scheduledAt`, `mediaIds`, `mediaIds.N`, `collaborators`, `collaborators.N`, `altText`, `coverUrl` | **(web)** se mapean también `altText`, `collaborators` y `collaborators.N` |
| Filtro `status` | Admite varios separados por comas | **(web)** el cliente acepta un array y lo une con comas |
| Cambio de contraseña | `422 VALIDATION_ERROR` con `details[].field = currentPassword`; mínimo 8 | La web ya lo mapea; QA-080 |
| Subida de medios | Devuelve `width`, `height` y `durationSec` (ffprobe para vídeo) | La web completa sus medidas con las del servidor; QA-071 |
| `altText`, `collaborators` | Admitidos (`altText` solo imágenes ≤ 1000; colaboradores ≤ 3, no en stories) | **(web)** campos nuevos en el editor con validación |
| `GET /api/accounts/:id` | Existe | La web no lo necesita (usa la lista) |
| 409 / 422 / 502 | `ACCOUNT_BUSY`, `MEDIA_IN_USE`, `POST_NOT_EDITABLE`, `INVALID_STATUS`, `POST_PUBLISHING`, `ACCOUNT_MISMATCH`, `TOKEN_EXPIRED`, `TOKEN_REFRESH_UNSUPPORTED`, `MISSING_ACCESS_TOKEN`, `INSTAGRAM_ERROR` | Se muestran con su `message`; probados por API en QA-026, QA-033, QA-073, QA-075 |

Otros fallos encontrados con el E2E y corregidos en la web:

- «Renovar token» estaba deshabilitado en cuentas de Instagram Login con `tokenExpiresAt` nulo (el caso de toda cuenta recién añadida), aunque el servidor sí renueva y fija la caducidad.
- Tras «Publicar ahora» el listado y el detalle no se actualizaban mientras la publicación estaba en `publishing`; ahora se consultan cada 2 s hasta que termina.

## 5. Plan de pruebas manual con la cuenta real

Lo ejecuta el dueño **después** de configurar la cuenta según [CONFIGURACION_INSTAGRAM.md](CONFIGURACION_INSTAGRAM.md) y desplegar según [DESPLIEGUE.md](DESPLIEGUE.md).

### 5.1 Antes de empezar

- [ ] La aplicación está en una URL pública con HTTPS válido (`PUBLIC_BASE_URL`) y `GET /api/health` responde `ok`.
- [ ] La cuenta de Instagram es profesional y pública, la app de Meta está conectada al portfolio comercial y la cuenta está añadida como **Instagram Tester** con la invitación aceptada (app en modo desarrollo, *Unpublished*).
- [ ] Sabes qué tipo de conexión usa tu app de Meta. Las apps creadas desde noviembre de 2026 solo admiten **Facebook / Unified Login** (token de sistema sin caducidad, `graph.facebook.com`). **Instagram Login** solo existe en apps antiguas. Ver el aviso «tipo de conexión» de [CONFIGURACION_INSTAGRAM.md](CONFIGURACION_INSTAGRAM.md#tipo-de-conexion).
- [ ] Tienes a mano, en tu equipo: una imagen JPEG cuadrada (≥ 1080 px), otra vertical 9:16, otra horizontal 1.91:1, un vídeo MP4 (H.264 + AAC) vertical de 10–30 s, un vídeo de 2 s y una imagen muy panorámica (5:1).
- [ ] **Recomendación**: haz la primera ronda con una cuenta de pruebas. Cada publicación real es visible para los seguidores; borra las de prueba desde la app de Instagram al terminar.
- [ ] Anota la versión (`/api/health`), la fecha y quién ejecuta.

| Versión | Fecha | Ejecutado por | Cuenta usada |
| --- | --- | --- | --- |
|  |  |  |  |

Cómo leer los casos: cada paso se hace en la interfaz de Insta Manager salvo que se indique la app de Instagram. Marca **OK** o **Falla** y anota lo observado; ante un fallo guarda una captura y el mensaje exacto. Consulta «Problemas frecuentes» en [CONFIGURACION_INSTAGRAM.md](CONFIGURACION_INSTAGRAM.md#11-problemas-frecuentes).

### 5.2 Casos

#### QA-M01 Acceso y publicación de archivos

1. Abre `https://<tu-dominio>` e inicia sesión con tu usuario administrador.
2. Sube cualquier imagen en «Nueva publicación» y copia la URL de la imagen (clic derecho sobre la miniatura → copiar dirección).
3. Ábrela desde otra red (móvil con datos, sin wifi ni VPN).

Esperado: entras sin errores; la imagen se ve desde fuera sin pedir sesión. Si no se ve, Instagram tampoco podrá descargarla.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M02 Añadir la cuenta y probar la conexión

1. Cuentas → «Añadir cuenta». Tipo de conexión: **Facebook / Unified Login** (o *Instagram Login* solo si tu app es antigua). Rellena ID de Instagram (`igUserId`), App ID, App Secret y token según el [paso 7 de la guía](CONFIGURACION_INSTAGRAM.md#datos-en-la-app). Con Unified Login, App ID y App Secret son los **de Meta** (*App settings → Basic*) y el `igUserId` sale de `/me/assigned_instagram_accounts`.
2. Guarda y pulsa «Probar conexión».
3. Recarga la página y abre el panel de red del navegador (pestaña Red) mirando las respuestas de `/api/accounts`.

Esperado: estado «Conectada», @usuario y foto reales, nº de seguidores correcto, cuota `x/<total>` (el total lo da Instagram). Con Unified Login la tarjeta indica «token sin caducidad». El token y el App Secret no aparecen en ninguna respuesta; al editar, esos campos salen vacíos («guardado ••••»).

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M03 Publicar una imagen ahora

1. Nueva publicación → Imagen → sube la imagen cuadrada.
2. Texto: `Prueba de Insta Manager #prueba` y, si quieres, un texto alternativo.
3. «Publicar ahora» → confirma.
4. Espera en el listado (se actualiza solo). Pulsa «Ver en Instagram».

Esperado: pasa de «Publicando» a «Publicada» en menos de ~1 minuto; el enlace abre la publicación; en la app de Instagram aparece en el feed con el texto y el texto alternativo (Más opciones → ver texto alternativo).

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M04 Publicar un carrusel

1. Nueva publicación → Carrusel → sube 3 imágenes y 1 vídeo corto (≤ 60 s). Reordena para que el vídeo vaya el segundo.
2. «Publicar ahora».

Esperado: se publica como un solo carrusel con 4 elementos en el orden elegido. Con 1 elemento o con 11 la aplicación no deja continuar.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M05 Publicar un reel

1. Nueva publicación → Reel → vídeo vertical MP4.
2. Deja marcado «Compartir también en el feed» y publica ahora.
3. Repite con la casilla desmarcada y, opcionalmente, una URL pública de portada.

Esperado: el reel aparece en la pestaña de reels; con la casilla marcada también en el feed, y sin marcar solo en reels. La portada elegida se respeta.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M06 Publicar una story

1. Nueva publicación → Story → imagen 9:16 → publicar ahora.
2. Repite con un vídeo de ≤ 60 s.

Esperado: aparecen en tus stories (24 h). La app no muestra texto en las stories ni permite colaboradores.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M07 Programar y publicación automática

1. Nueva publicación → imagen → texto → fecha y hora **dentro de 5 minutos** (en la zona de la cuenta) → «Programar».
2. Comprueba en el calendario que aparece como «programada» a esa hora.
3. No toques nada hasta la hora.

Esperado: se publica sola dentro de los 30–60 s siguientes a la hora (el programador revisa cada 30 s) y cambia a «Publicada» con enlace. La hora mostrada coincide con la hora de reloj de la zona de la cuenta.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M08 Reprogramar y cancelar

1. Programa dos publicaciones para mañana.
2. En el calendario arrastra una a otro día: debe conservar la hora.
3. En Publicaciones cancela la otra.
4. Mira Instagram a la hora original.

Esperado: la primera queda en el nuevo día; la cancelada pasa a «Cancelada» y no se publica.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M09 Colaboradores

1. Necesitas una segunda cuenta pública. Nueva publicación (imagen o reel) → «Colaboradores» → `@<cuenta-colaboradora>`.
2. Publica ahora.

Esperado: la publicación sale con la invitación de colaboración pendiente (la segunda cuenta la ve en sus notificaciones). Con 4 colaboradores la aplicación no deja continuar.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M10 Texto con emojis, hashtags y menciones

1. Escribe un texto con emojis, 30 hashtags y 3 menciones a cuentas reales; publica.
2. Prueba un texto de 2200 caracteres (con emojis) y otro de 2201.

Esperado: el contador coincide con lo que acepta Instagram: 2200 válido, 2201 bloqueado en la aplicación; el texto sale íntegro, sin cortar emojis.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M11 Caducidad y renovación del token

Con **Facebook / Unified Login** (apps nuevas):

1. Mira la tarjeta de la cuenta en Cuentas.
2. Comprueba si se puede pulsar «Renovar token».

Esperado: la tarjeta dice «token sin caducidad» y explica que con este tipo de conexión el token no se renueva desde la app; «Renovar token» no está disponible. Al día siguiente la cuenta sigue en «Conectada» sin aviso de caducidad.

Solo si la cuenta usa **Instagram Login** (apps antiguas):

1. Cuentas → «Renovar token» (el token debe tener más de 24 h).
2. Comprueba que ahora aparece «token hasta <fecha>» a unos 60 días.
3. Pulsa «Probar conexión» y publica una prueba.

Esperado: «Token renovado»; la caducidad se muestra; seguimos pudiendo publicar con el token nuevo.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M12 Token caducado o revocado

1. Sustituye el token por uno inválido editando la cuenta (lo más sencillo). Alternativa real: con Unified Login, quita a la app el acceso a la cuenta desde el portfolio en Meta Business Suite; con Instagram Login, desde Instagram → Apps y sitios web.
2. En Insta Manager pulsa «Probar conexión» y después intenta publicar ahora.
3. Genera un token nuevo (**Generate token** en *API setup with Unified login* o, en apps antiguas, en *API setup with Instagram login*), edítalo en la cuenta, «Probar conexión» y pulsa «Reintentar» en la publicación fallida.

Esperado: «Probar conexión» muestra el error de Instagram y la cuenta pasa a «Error» con un aviso claro; la publicación queda «Fallida» con el mensaje y sin reintentos automáticos; con el token nuevo, «Reintentar» publica. No se publica nada duplicado.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M13 Cuota de publicación

1. Anota la cuota en la tarjeta de la cuenta (`x/<total>`).
2. Publica 2 pruebas y recarga la tarjeta.

Esperado: el uso sube en 1 por publicación (las stories y los carruseles cuentan como una). No hace falta agotar la cuota (el total lo informa la cuenta; la documentación de Meta habla de 50 publicaciones en 24 h en un sitio y de 100 en otro; no intentes agotarlo). Si Instagram devolviera el error de límite, la publicación debe quedar «Fallida» con el mensaje de Instagram.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M14 Medio rechazado por Instagram

1. Reel con un vídeo en un códec no admitido (p. ej. HEVC/H.265 de iPhone sin convertir) o un vídeo con proporción extrema.
2. Publica ahora.

Esperado: queda «Fallida» con el motivo que da Instagram (contenedor en ERROR); «Reintentar» no repite sin cambios en bucle. Convierte el vídeo (H.264 + AAC) y publica de nuevo.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M15 Reinicio del servidor durante una publicación

1. Programa un reel y, en cuanto pase a «Publicando», reinicia el servicio (`docker compose restart`).
2. Cuando vuelva, mira el estado y Instagram.

Esperado: o bien vuelve a programada y se publica sola, o queda «Fallida» con el aviso de comprobar en Instagram antes de reintentar. **Nunca** debe haber dos publicaciones iguales.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M16 Zona horaria

1. Con la cuenta en `Europe/Madrid` y tu dispositivo en otra zona (o cambia la zona del dispositivo), programa una publicación a las 12:00.
2. Comprueba la hora que muestra el resumen y la que muestra Instagram al publicarse.

Esperado: se publica a las 12:00 de la zona de la cuenta; el editor muestra además la hora local si difiere.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M17 Seguridad básica

1. Sin sesión, abre `https://<tu-dominio>/api/accounts`.
2. Introduce 5 contraseñas erróneas seguidas.
3. Cambia la contraseña desde Ajustes y comprueba que las otras sesiones (otro navegador) se cierran.

Esperado: 401 sin sesión; al sexto intento 429 con mensaje de espera; tras el cambio, el otro navegador pide iniciar sesión. Ten en cuenta que el bloqueo es por IP y cuenta también los accesos correctos: no inicies sesión más de 5 veces en 15 minutos.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M18 Copia de seguridad y restauración

1. Haz una copia siguiendo [DESPLIEGUE.md](DESPLIEGUE.md#copias-de-seguridad) y restáurala en una instancia de pruebas con el mismo `ENCRYPTION_KEY`.
2. Prueba la conexión de la cuenta restaurada.

Esperado: las publicaciones y cuentas aparecen y «Probar conexión» funciona (con otra clave de cifrado fallaría: es lo esperado).

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M19 Duplicados y cuentas no listas

1. Añade una segunda cuenta con el **mismo ID de Instagram** que una existente.
2. Edita otra cuenta y ponle el ID de la primera.
3. En una cuenta «Sin verificar» o en «Error» abre «Nueva publicación» e intenta programar o publicar ahora.

Esperado: el alta y la edición se rechazan con «Ya existe una cuenta con ese ID de Instagram» en el formulario. En el editor aparece un aviso («aún no está verificada» o «está en error») y los botones «Programar» y «Publicar ahora» están desactivados; «Guardar borrador» sigue disponible.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M20 Varias cuentas: todas a la vez, medios y borrado de cuenta

1. Con dos cuentas, elige «Todas las cuentas» en el selector: Publicaciones, Calendario y Panel muestran el nombre de la cuenta en cada elemento.
2. En el editor sube una imagen para la cuenta A, cambia el desplegable a la cuenta B y comprueba el aviso.
3. En Cuentas pulsa «Eliminar» sobre una cuenta con publicaciones pendientes.

Esperado: el paso 2 quita la imagen con un aviso (los medios pertenecen a la cuenta con la que se subieron). El diálogo del paso 3 indica cuántas publicaciones pendientes y cuántos medios (con su tamaño) se borrarán; tras confirmar, los archivos desaparecen del disco.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M21 Pausa por límite de uso y cuota (cuenta real)

Solo si puedes provocarlo (cuota diaria casi agotada, o un rate limit real): programa varias publicaciones a la misma hora en dos cuentas.

Esperado: la cuenta limitada pasa a «en pausa hasta …» (Cuentas y Panel); sus publicaciones siguen «Programadas» (no «Fallidas») y se reanudan solas al terminar la pausa; la otra cuenta publica con normalidad.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M22 Borrar una publicación de Instagram (Facebook Login)

Requisitos: cuenta con Facebook / Unified Login, permiso `instagram_manage_contents` en el token ([guía](CONFIGURACION_INSTAGRAM.md#permisos-borrado)) y una publicación **de prueba** creada para esto.

1. En Publicaciones localiza una publicación de prueba (sincronizada o creada en la app) y pulsa «Borrar de Instagram».
2. Comprueba el diálogo: miniatura, fecha, texto y el aviso de que es irreversible. El botón de confirmar está desactivado. Escribe `borrar` (minúsculas) y luego `BORRAR`.
3. Confirma y abre el perfil en Instagram.
4. Si era una publicación creada en la app, abre su detalle.
5. Repite con un **carrusel** de prueba.

Esperado: tras confirmar desaparece de la lista (o, si se creó en la app, queda marcada «Borrada de Instagram» y conserva su historial) y ya no existe en Instagram. El botón solo se activa con `BORRAR` exacto y no se usa ningún cuadro de confirmación del navegador. El carrusel se borra entero.

Anota aquí el método con el que respondió Meta (Cuentas no lo muestra; consulta el log: línea «Publicación borrada de Instagram», campo `via`: `DELETE` o `POST`): ________________

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M23 Borrar: Instagram Login, permiso que falta y elementos no borrables

1. Con una cuenta de **Instagram Login** abre una publicación publicada.
2. Con una cuenta de Facebook Login **sin** el permiso `instagram_manage_contents` en el token, intenta borrar una publicación de prueba.
3. (Opcional) Intenta borrar un elemento suelto de un carrusel o un anuncio con una llamada directa a la API.

Esperado: 1) no hay botón «Borrar de Instagram» y se explica por qué. 2) el diálogo muestra «Falta el permiso instagram_manage_contents en la app de Meta; añádelo y genera un token nuevo» y la publicación sigue en su sitio; tras añadir el permiso y un token nuevo, funciona. 3) error «Instagram no permite borrar este elemento…».

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M24 Comentarios: leer y responder

Requisitos: permisos de comentarios ([guía](CONFIGURACION_INSTAGRAM.md#permisos-borrado)) y una publicación de prueba con 2-3 comentarios (uno con respuesta), desde otra cuenta.

1. Abre el detalle de una publicación publicada (creada en la app o sincronizada: «Publicaciones» → pulsa el texto).
2. Comprueba el panel «Comentarios»: autor, fecha y respuestas anidadas. Si hay más de 25, «Cargar más comentarios».
3. Pulsa «Responder», escribe y envía.

Esperado: los comentarios coinciden con Instagram; la respuesta aparece bajo el comentario y también en Instagram. Funciona con ambos tipos de conexión.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

#### QA-M25 Comentarios: ocultar, mostrar y borrar

1. En un comentario de prueba pulsa «Ocultar»; comprueba en Instagram que ya no se ve (para los demás); pulsa «Mostrar».
2. Pulsa «Borrar» en otro comentario de prueba: cancela, y vuelve a pulsar y confirma.
3. Quita a propósito el permiso de comentarios del token y abre el panel.

Esperado: el comentario oculto lleva la etiqueta «Oculto» y el botón cambia a «Mostrar»; el borrado pide confirmación y la cancelación no borra; sin permiso, el panel muestra el aviso con el nombre del permiso que falta.

Resultado: [ ] OK  [ ] Falla  Notas: ________________

### 5.3 Cierre

- [ ] Todas las publicaciones de prueba se han borrado de Instagram.
- [ ] Se han revisado los fallos y registrado como incidencias (versión, caso, mensaje exacto y captura).
- [ ] Decisión: [ ] Apto para uso real  [ ] Apto con reservas  [ ] No apto — Motivo: ________________

## 6. Lo que las pruebas automáticas no cubren

- El comportamiento real de Instagram: aceptación de formatos y códecs, tiempos de procesamiento, permisos de la app, revisión de Meta, cuota real y mensajes de error reales. El simulador solo reproduce el flujo y los errores documentados.
- El borrado real de publicaciones y los comentarios contra Meta (QA-M22 a QA-M25): el simulador reproduce las respuestas documentadas, incluida la duda sobre `DELETE` frente a `POST` (el cliente prueba `DELETE` y reintenta con `POST` si no se admite).
- Que el token de sistema de Unified Login funcione de verdad contra `graph.facebook.com` para perfil, publicación y cuota: el simulador acepta tokens `fbt_…`, pero solo QA-M02 a QA-M06 con la cuenta real lo confirman.
- Descarga de los medios desde la infraestructura de Instagram (HTTPS válido, DNS público, proxy, límites de subida del proxy inverso): solo la prueba manual QA-M01 lo comprueba.
- Reinicios reales del proceso a mitad de publicación (QA-M15); lo cubren los tests del programador con un reinicio simulado, no el E2E.
- Navegadores distintos de Chromium y dispositivos móviles reales (el E2E usa Chromium de escritorio). El Chromium de Playwright puede no decodificar H.264, así que la duración y el tamaño de los vídeos los acaba midiendo el servidor con ffprobe (la web usa esas medidas tras la subida).
- Subidas muy grandes (≥ 100 MB) y la cuota de disco.
