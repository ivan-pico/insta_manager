# Uso con varias cuentas de Instagram

Verificación realizada sobre v0.1.1 (revisión de código + `server/test/multicuenta.test.ts` + `e2e/tests/10-multicuenta.spec.ts`). No se ha modificado código de la aplicación.

**Veredicto: sí soporta varias cuentas a la vez, con limitaciones.** El aislamiento por `account_id` es correcto en datos, rutas, token, host y zona horaria. Las limitaciones están en: ausencia de protección contra cuentas duplicadas, publicación en serie (una cuenta lenta retrasa a las demás), medios subidos desde la web sin dueño y falta de vista "todas las cuentas".

## Qué funciona (verificado)

| Área | Resultado | Evidencia |
|---|---|---|
| Datos | `posts.account_id` NOT NULL con `ON DELETE CASCADE`; `media.account_id` opcional con `SET NULL`. Índice `idx_posts_account`. | `server/migrations/001_inicial.sql:46,59,82` |
| Listados | `GET /api/posts?accountId=` filtra por cuenta, combinable con estado y fechas; cuenta inexistente → lista vacía. | `server/src/repos/posts.ts:512-515`; test `no mezcla datos entre cuentas` |
| Crear/editar post con medios de otra cuenta | Rechazado (422, «El medio pertenece a otra cuenta») al crear, editar medios o mover el post de cuenta, en borrador, programar y publicar ya. | `server/src/services/posts.ts:119-121` |
| Token, host e igUserId por post | `publishClaimed` carga la cuenta del post, descifra SU token y usa `ctx.igClient(account.api_mode)` (host `graph.instagram.com` o `graph.facebook.com`). | `server/src/scheduler/index.ts:218-236`, `server/src/context.ts:41-58` |
| Aislamiento de fallos | Un 190 (token inválido) deja esa cuenta en `error` y el post en `failed`; un rate limit (código 4) deja el post en `scheduled` con backoff propio (`next_attempt_at`). Las demás cuentas publican y no se reintentan. | `scheduler/index.ts:265-292`; tests de aislamiento y e2e MC-02 |
| Modos mezclados | `instagram_login` verifica con `/me` y comprueba `user_id`; `facebook_login` con `/{igUserId}`. Renovar token en `facebook_login` → 422. | tests `modos mezclados` y e2e MC-01 |
| Cuota | `GET /api/accounts/:id/publishing-limit` usa token e igUserId de cada cuenta. | `services/accounts.ts:117-126` |
| Renovación de tokens | Bucle diario por cuenta con `try/catch` individual: el fallo de una no impide renovar las demás; `facebook_login` solo pasa a `token_expiring`. | `services/accounts.ts:133-178` |
| Zona horaria | Cada cuenta tiene la suya; el editor usa la de la cuenta elegida en el formulario, el calendario/lista/panel la de la cuenta activa. En base de datos todo es UTC. | `web/src/pages/EditorPage.tsx:130-143`, `CalendarPage.tsx:54`, `ActiveAccount.tsx:48` |
| Selector de cuenta | Filtra panel, calendario y publicaciones; se guarda en `localStorage` (`im.activeAccountId`) y sobrevive a recargar. Si la cuenta guardada ya no existe cae a la primera. | `ActiveAccount.tsx:6-32`; e2e MC-01 y MC-03 |
| Borrar cuenta | Borra sus publicaciones (cascada) sin tocar las de otras; `409 ACCOUNT_BUSY` si tiene una publicando. | `routes/accounts.ts:107-115`; tests y e2e MC-03 |
| Número de cuentas | Sin límite en el servidor; 30 cuentas se crean y listan sin problema. | test `no hay límite` |

## Cómo se usa

1. Cuentas → «Añadir cuenta», una vez por cuenta de Instagram (cada una con su `igUserId`, token, modo y zona horaria). Pulsa «Probar conexión».
2. Elige la cuenta activa en el selector de la cabecera. Panel, Calendario y Publicaciones muestran solo esa cuenta.
3. «Nueva publicación» propone la cuenta activa; se puede cambiar en el formulario (cambia también la zona horaria de la fecha).
4. Cada cuenta puede estar en un modo distinto (`instagram_login` y `facebook_login`) a la vez.

## Limitaciones y bugs

Gravedad: Alta (pérdida/duplicado de datos o publicaciones), Media (degradación o riesgo operativo), Baja (incomodidad).

### BUG-MC-1 — Se puede dar de alta dos veces el mismo `igUserId` (Media)
No hay `UNIQUE` sobre `ig_user_id` (`server/migrations/001_inicial.sql:25`) ni comprobación al crear (`server/src/routes/accounts.ts:61-73`) o editar (`:80-105`). Dos entradas para la misma cuenta real publican dos veces lo mismo si se programa en ambas y comparten la cuota de 24 h sin saberlo. Tests: `it.fails` «BUG-MC-1», «BUG-MC-1b» y `test.fail` e2e. Arreglo sugerido: índice único (`ig_user_id`) y 409 `ACCOUNT_DUPLICATE`.

### BUG-MC-2 — El aislamiento de medios no se aplica a lo subido desde la web (Media)
`services/posts.ts:119` solo rechaza si el medio tiene `account_id`; pero `uploadMedia` (`web/src/api/endpoints.ts:81`) no envía `accountId`, así que todo medio subido desde la interfaz queda con `account_id = NULL` y es utilizable por cualquier cuenta. La protección solo existe para clientes de API que envíen `accountId`. Test: `BUG-MC-2` (documenta el comportamiento actual). Arreglo: que la web envíe `accountId` (cuenta del formulario, y reasignar si cambia) o decidir que los medios son compartidos y quitar la comprobación.

### BUG-MC-3 — Publicación en serie: una cuenta lenta retrasa a todas (Media)
`Scheduler.tick` hace `await this.run(post)` dentro de un bucle (`server/src/scheduler/index.ts:179-184`). Una publicación que sondea el contenedor (hasta 5 min por contenedor; un carrusel de 10 elementos puede acumular decenas de minutos, `client.ts:105-107, 365-367`) bloquea las demás cuentas hasta terminar. Los reintentos por rate limit no bloquean (usan `next_attempt_at`). Con 1 vCPU no hay problema de CPU (todo es E/S), solo de latencia. Test: `it.fails` «BUG-MC-3». Arreglo: carriles por cuenta (una publicación en curso por cuenta, varias cuentas en paralelo con tope pequeño, p. ej. 3).

### BUG-MC-4 — Los medios de una cuenta borrada quedan huérfanos y reutilizables (Baja)
`media.account_id ... ON DELETE SET NULL` (`001_inicial.sql:46`): los archivos siguen en disco y pasan a ser de nadie (utilizables por otra cuenta). Solo se liberan por la limpieza manual de Ajustes. Test: `BUG-MC-4`. Además el borrado de cuenta elimina en cascada publicaciones programadas sin aviso del número afectado (la confirmación de la web es genérica).

### Otras limitaciones (no son fallos)
- **No hay vista «todas las cuentas»**: panel, calendario y lista siempre filtran por la cuenta activa (`activeAccountId`); hay que cambiar de cuenta para ver el resto. El panel sí lista el estado de todas las cuentas (`dashboard-account-<id>`).
- **Sin control de cuota al programar**: el programador no consulta `content_publishing_limit` antes de publicar; si una cuenta agota su cuota, Instagram devolverá error y el post pasará a `failed` si el código no es de los transitorios (`instagram/errors.ts:6-10`). La cuota solo se muestra en Cuentas.
- **Un rate limit no pausa la cuenta**: el backoff es por publicación; si la cuenta tiene 20 posts a la misma hora, cada uno reintentará por separado. El código 4 de Meta es a nivel de app, así que afecta a todas las cuentas de la misma app a la vez (no es un fallo de esta aplicación).
- Se puede programar/publicar en una cuenta en estado `error` o `unverified`; solo se exige que tenga token.
- `IG_GRAPH_HOST` (variable de entorno) sustituye el host de AMBOS modos; úsese solo en pruebas.
- El simulador e2e lleva una cuota global (no por cuenta) y ambos modos comparten host; por eso los hosts reales por modo se comprueban en el test de servidor, y en e2e se distinguen por ruta (`/me` frente a `/{igUserId}`).
- El calendario conserva el mes visible al cambiar de cuenta con otra zona horaria (efecto menor).
- Prueba web ajena a este trabajo: `web/src/test/posts.test.tsx` «filtra por estado y fechas enviando los parámetros a la API» falla en esta fecha/entorno con `main` (no se ha tocado).

## Recomendaciones para añadir cuentas reales

- **Una app de Meta por negocio vs. varias cuentas en la misma app**: mientras la app esté en modo desarrollo (Standard Access) solo funcionan cuentas de personas con rol en la app (o en el portfolio de negocio reclamado). Para cuentas propias o de tu equipo, basta una sola app con cada cuenta añadida como tester/rol; los límites de rate (Business Use Case, por par app/usuario) y el código 4 (por app) se comparten. Si gestionas cuentas de **terceros** sin rol en tu app, Meta exige Advanced Access: App Review + verificación de empresa (documentación oficial de Instagram Platform). Recomendación: una app por negocio/cliente cuando haya terceros o cuando se quiera aislar límites y revocaciones; una app compartida para cuentas propias.
- No he podido confirmar en la documentación consultada un número máximo de cuentas tester/roles por app; compruébalo en el panel de la app (Roles) antes de depender de un número.
- Cada cuenta nueva: añadir como Instagram Tester (modo Instagram Login) o asignar el activo en el portfolio (Facebook Login), aceptar la invitación, generar su token y su `igUserId`, y registrarla aquí con su modo. Ver `docs/CONFIGURACION_INSTAGRAM.md`.
- No dar de alta dos veces el mismo `igUserId` (BUG-MC-1).
- Programar publicaciones de varias cuentas a la misma hora es seguro en datos, pero se publican una tras otra; para publicaciones de vídeo/carrusel conviene escalonarlas varios minutos (BUG-MC-3).
