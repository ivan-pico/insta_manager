# Configurar la cuenta de Instagram para Insta Manager

Esta guía explica, paso a paso, qué hay que hacer en **Instagram** y en **Meta for Developers** para que Insta Manager pueda publicar en la cuenta **@momentsviajes**. Al final sabrás qué dato copiar en cada campo de la pantalla **Cuentas** de la app.

No hace falta saber programar. Solo hay que seguir los pasos en orden y copiar los datos en el sitio indicado.

> **Comprobado con la documentación oficial de Meta el 28/11/2026.** Versión de la Graph API en la documentación: **v27.0**. Meta cambia a menudo los nombres de los menús del panel. Si algún botón no se llama exactamente como aquí, busca uno con un nombre parecido en la misma zona.
>
> Fuentes principales:
> - [Instagram API with Instagram Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/)
> - [Create a Meta app with Instagram](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/create-a-meta-app-with-instagram)
> - [Business Login for Instagram](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login)
> - [Get started](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/get-started)
> - [Content Publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/)
> - [IG User Media (especificaciones)](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media)
> - [Refresh Access Token](https://developers.facebook.com/documentation/instagram-platform/reference/refresh_access_token)
> - [App Review](https://developers.facebook.com/documentation/instagram-platform/app-review)
> - [Error codes](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes)
> - [Migración a Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide)

> **Seguridad.** El **App Secret** y el **token de acceso** son como contraseñas. Con ellos cualquiera podría publicar en tu cuenta. **No los compartas con nadie**: ni por correo, ni por WhatsApp, ni en capturas de pantalla, ni con "soporte técnico". Solo se escriben en la pantalla **Cuentas** de Insta Manager, que los guarda cifrados y no los vuelve a mostrar. Si crees que alguien los ha visto, sigue los pasos de [Si el token o el secreto se filtran](#si-se-filtran).

> **Aviso importante: "Instagram Login" y el nuevo "Unified Login" (noviembre de 2026).** Insta Manager usa la **Instagram API with Instagram Login**: servidor `graph.instagram.com`, App ID y App Secret **de Instagram** y un token que dura 60 días. Meta ha publicado una configuración nueva, la **Instagram API with Unified Login**, y su guía de migración dice que *"las apps creadas nuevas no pueden configurar la Instagram API with Instagram Login"*. Las apps que ya la tienen siguen funcionando, sin fecha de fin anunciada.
>
> Qué significa para ti: cuando crees la app en el [paso 3](#crear-app-meta), comprueba que aparece la pestaña **API setup with Instagram login** (configuración de la API con inicio de sesión de Instagram). Si solo ves **API setup with Unified login**, para y avisa al responsable técnico. En ese caso los datos son otros: App ID y App Secret de Meta, un token de tipo *System-user access token*, el servidor `graph.facebook.com` y permisos con otros nombres. La versión actual de Insta Manager todavía no admite ese modo.

---

## Índice

1. [Requisitos](#requisitos)
2. [Pasar la cuenta a profesional](#cuenta-profesional)
3. [Crear la app en Meta for Developers](#crear-app-meta)
4. [Permisos y revisión de la app](#permisos)
5. [Token de acceso, App ID y App Secret](#token-de-acceso)
6. [ID de usuario de Instagram (igUserId)](#id-de-usuario)
7. [Qué copiar en cada campo de la app](#datos-en-la-app)
8. [Renovación del token](#renovacion-del-token)
9. [URL pública y HTTPS](#url-publica)
10. [Límites y formatos](#limites)
11. [Problemas frecuentes](#problemas-frecuentes)
12. [Checklist final](#checklist-final)

---

<a id="requisitos"></a>
## 1. Requisitos

Antes de empezar necesitas:

| Requisito | ¿Obligatorio? | Notas |
|---|---|---|
| Cuenta de Instagram **profesional** (tipo **Empresa** o **Creador**) | Sí | Las cuentas personales no pueden usar la API. Ver el [paso 2](#cuenta-profesional). |
| Cuenta de Instagram **pública** | Sí | Meta pide que la cuenta que añades como tester sea pública. |
| Cuenta de **Facebook** para entrar en Meta for Developers | Sí | Solo sirve para entrar en el panel de desarrolladores. No tiene por qué estar vinculada a Instagram. |
| Registro como **desarrollador de Meta** | Sí | Es gratis. Se hace en [developers.facebook.com](https://developers.facebook.com/) con **Get Started** / **Empezar**. Pide verificar la cuenta con un teléfono o una tarjeta. |
| **Página de Facebook** | **No** | Con *Instagram Login* no hace falta. Ver la explicación de abajo. |
| Servidor de Insta Manager accesible por **HTTPS** desde Internet | Sí, para publicar | Instagram descarga las fotos y los vídeos desde tu servidor. Ver el [paso 9](#url-publica). |
| Una URL de **política de privacidad** | Recomendado | El panel de Meta la pide en los ajustes básicos y la exige para pasar la app a modo Live o para pedir revisión. Para uso propio en modo desarrollo suele bastar con una página sencilla en tu web. |

### Instagram Login o Facebook Login: ¿cuál usa la app?

Meta ofrece varias formas de conectar una cuenta de Instagram a una app:

- **Instagram API with Instagram Login** (la que usa Insta Manager). Inicias sesión con tu usuario de Instagram. **No necesitas una Página de Facebook.** Las llamadas van a `graph.instagram.com` y los permisos empiezan por `instagram_business_…`.
- **Instagram API with Facebook Login.** Inicias sesión con Facebook, y la cuenta de Instagram **tiene que estar vinculada a una Página de Facebook** que administres. Las llamadas van a `graph.facebook.com` y los permisos se llaman `instagram_basic`, `instagram_content_publish`, `pages_read_engagement`, etc.
- **Instagram API with Unified Login** (nueva). Inicias sesión con Instagram o con Facebook, no hace falta Página, pero sí un *portfolio comercial* (Business Portfolio). Insta Manager todavía no la admite. Lee el aviso del principio.

Para Insta Manager, sigue siempre la opción **Instagram Login**. Una misma app de Meta no puede usar Instagram Login y Facebook Login a la vez.

---

<a id="cuenta-profesional"></a>
## 2. Pasar la cuenta a profesional

Si @momentsviajes ya es una cuenta de Empresa o de Creador, salta al [paso 3](#crear-app-meta). Para comprobarlo, en tu perfil debe aparecer el **Panel profesional** (*Professional dashboard*).

Desde la app de Instagram en el móvil:

1. Entra en tu **perfil** (el icono con tu foto, abajo a la derecha).
2. Toca el menú **☰** (arriba a la derecha) para abrir **Configuración y actividad**.
3. Busca la sección **Para profesionales** y toca **Tipo de cuenta y herramientas**.
4. Toca **Cambiar a cuenta profesional**.
5. Elige una **categoría** (por ejemplo, "Agencia de viajes" o "Blog de viajes").
6. Elige el tipo:
   - **Empresa**: pensada para negocios y marcas.
   - **Creador**: pensada para creadores de contenido.

   Las dos sirven para publicar con la API.
7. Los pasos opcionales (datos de contacto, vincular una Página de Facebook) **se pueden saltar**. Para Insta Manager no hace falta vincular ninguna Página.
8. Comprueba que la cuenta es **pública**: **Configuración y actividad → Privacidad de la cuenta → Cuenta privada** debe estar **desactivado**.

> El cambio es gratuito y se puede deshacer, pero si vuelves a cuenta personal la app deja de poder publicar.

---

<a id="crear-app-meta"></a>
## 3. Crear la app en Meta for Developers

La "app" de Meta es solo un registro en el panel de Meta que da permiso a Insta Manager para hablar con Instagram. No tienes que programar nada.

### 3.1 Crear la app

1. Entra en [developers.facebook.com/apps](https://developers.facebook.com/apps) con tu cuenta de Facebook.
2. Pulsa **Create App** / **Crear app** (arriba a la derecha).
3. **Conectar un negocio** (*Connect a business*): es opcional en este momento. Puedes saltarlo y hacerlo más tarde en **App settings → Basic**. Solo es obligatorio si algún día quieres pasar la app a modo Live.
4. **Caso de uso** (*Use case*): elige **Other** (*Otro*) y pulsa **Next**. Si aparece directamente un caso de uso de Instagram, como *Manage messaging & content on Instagram*, también vale.
5. **Tipo de app** (*App type*): elige **Business** (*Negocio*). El producto Instagram solo funciona con apps de tipo Business.
6. **Detalles**: pon un nombre (por ejemplo, `Insta Manager Moments`; no puede contener la palabra "Instagram") y un email de contacto. Pulsa **Create app**. Puede que te pida tu contraseña de Facebook.

### 3.2 Añadir el producto Instagram

1. En el panel de la app, busca el producto **Instagram** y pulsa **Set up** (*Configurar*).
2. Se abre la sección **API setup with Instagram login**. Esa es la que necesitamos.
   - **No** elijas *API setup with Facebook login*.
   - Si solo aparece **API setup with Unified login**, lee el aviso del principio de esta guía.

Dentro de **Instagram → API setup with Instagram login** verás varios bloques numerados:

1. **Generate access tokens**: añadir la cuenta y generar el token. Se ve en el [paso 5](#token-de-acceso).
2. **Configure webhooks**: no hace falta para publicar. Déjalo para fases futuras (comentarios y mensajes).
3. **Set up Instagram business login**: la URL de redirección. Se ve a continuación.
4. **Complete app review**: no hace falta para uso propio. Ver el [paso 4](#permisos).

### 3.3 Configurar la URL de redirección (Business login settings)

Meta pide al menos una URL de redirección (*Redirect URL* / *OAuth Redirect URIs*). Es la dirección a la que Instagram vuelve después de que inicies sesión.

1. En el bloque **3. Set up Instagram business login**, pulsa **Set up**.
2. En **Redirect URL** escribe una dirección **HTTPS** de tu servidor. Por ejemplo: `https://insta.ejemplo.com/` (usa tu dominio real, el mismo que `PUBLIC_BASE_URL`).
   - Si generas el token desde el panel (el método recomendado del [paso 5](#token-de-acceso)), esta URL apenas se usa. Basta con que sea una dirección HTTPS tuya.
   - Si en el futuro la app incluye un botón "Conectar con Instagram", el responsable técnico te dirá la URL exacta, por ejemplo `https://insta.ejemplo.com/api/instagram/callback`. Tiene que coincidir **carácter por carácter**, incluida la barra final.
3. Pulsa **Save**.
4. Pulsa **Business login settings** y revisa:
   - **OAuth redirect URIs**: la URL anterior.
   - **Deauthorize callback URL** y **Data deletion request URL**: puedes poner una página de tu web, por ejemplo `https://insta.ejemplo.com/privacidad`.
5. Pulsa **Save**.

### 3.4 Ajustes básicos (App settings → Basic)

En el menú de la izquierda, **App settings → Basic** (*Configuración de la app → Básica*):

- **Privacy Policy URL**: la URL de tu política de privacidad (por ejemplo, una página en tu web).
- **Terms of Service URL**: opcional.
- **App icon** (1024 × 1024) y **Category**: opcionales en modo desarrollo. Son obligatorios si algún día pides revisión.
- **Data deletion**: una URL o instrucciones para borrar datos (puede ser la misma página de privacidad).
- Pulsa **Save changes**.

> **Deja la app en modo "Development"** (*Desarrollo*), el interruptor de arriba del panel. Para publicar solo en tu propia cuenta no hace falta pasarla a **Live**.

---

<a id="permisos"></a>
## 4. Permisos y revisión de la app

### 4.1 Permisos que usa Insta Manager

Nombres actuales de los permisos de *Instagram Login* (los antiguos `business_basic`, `business_content_publish`, etc. dejaron de funcionar el 27/01/2025):

| Permiso | Para qué sirve | ¿Necesario ahora? |
|---|---|---|
| `instagram_business_basic` | Leer el perfil (usuario, foto, seguidores) y la lista de publicaciones. También es necesario para **renovar el token**. | **Sí** |
| `instagram_business_content_publish` | Publicar fotos, carruseles, reels y stories. | **Sí** |
| `instagram_business_manage_comments` | Leer, responder y moderar comentarios. | Opcional (fase futura) |
| `instagram_business_manage_messages` | Leer y enviar mensajes directos. | Opcional (fase futura) |
| `instagram_business_manage_insights` | Estadísticas de la cuenta y de las publicaciones. | Opcional (fase futura) |

Cuando generas el token desde el panel ([paso 5](#token-de-acceso)), Instagram te muestra la lista de permisos que pide la app. **Acéptalos todos**, o como mínimo los dos primeros. Si más adelante se activan comentarios, mensajes o estadísticas, habrá que **generar un token nuevo** que incluya esos permisos.

### 4.2 ¿Hace falta la revisión de la app (App Review)?

**No, para uso propio.** Según la guía oficial de App Review:

| Escenario | Nivel de acceso | Revisión |
|---|---|---|
| La app es solo para cuentas que **tú posees o gestionas** | **Standard Access** | **No necesaria** |
| La app da servicio a cuentas de **otras empresas** (proveedor tecnológico) | Advanced Access | Obligatoria, junto con la verificación del negocio (*Business Verification*) |

Insta Manager gestiona solo @momentsviajes, así que basta con:

1. Dejar la app en **modo Development**.
2. Añadir la cuenta de Instagram como **Instagram Tester** (*probador de Instagram*) de la app.
3. Que la cuenta **acepte la invitación**.

Con eso la app tiene *Standard Access* a los permisos de la tabla para esa cuenta.

### 4.3 Añadir la cuenta como tester y aceptar la invitación

Normalmente se hace a la vez que generas el token ([paso 5](#token-de-acceso)). Si te pide aceptar una invitación:

1. En el panel: **Instagram → API setup with Instagram login → 1. Generate access tokens → Add account**. También puedes ir a **App roles → Roles → Instagram Testers → Add Instagram Testers** y escribir `momentsviajes`.
2. Acepta la invitación **desde Instagram en el navegador** (en la web es donde aparece de forma fiable):
   - Entra en [instagram.com](https://www.instagram.com/) con la cuenta @momentsviajes.
   - Ve a **Configuración** → **Permisos del sitio web** (*Website permissions*) → **Apps y sitios web** (*Apps and websites*) → **Invitaciones de tester** (*Tester invites*).
   - Pulsa **Aceptar**.
3. Vuelve al panel de Meta y recarga la página. La cuenta debe aparecer en la tabla.

---

<a id="token-de-acceso"></a>
## 5. Token de acceso, App ID y App Secret

### 5.1 Dónde están el App ID y el App Secret de Instagram

> **Cuidado:** en el panel hay **dos** parejas de ID y secreto.
> - **App settings → Basic** muestra el **App ID de Meta** y su **App Secret**. **No son estos.**
> - Insta Manager necesita el **Instagram app ID** y el **Instagram app secret**, que están en el producto Instagram.

1. Ve a **Instagram → API setup with Instagram login**.
2. En el bloque **3. Set up Instagram business login**, abre **Business login settings**. En algunas versiones del panel aparecen directamente arriba de la página.
3. Copia:
   - **Instagram app ID**: un número largo, por ejemplo `1234567890123456` (ficticio).
   - **Instagram app secret**: pulsa **Show** (*Mostrar*), escribe tu contraseña de Facebook si la pide y copia la cadena, por ejemplo `0a1b2c3d4e5f60718293a4b5c6d7e8f9` (ficticio).

### 5.2 Generar el token de larga duración desde el panel (método recomendado)

Es el camino más sencillo y el token que se obtiene **ya es de larga duración (60 días)**.

1. Ve a **Instagram → API setup with Instagram login → 1. Generate access tokens**.
2. Pulsa **Add account** e inicia sesión con **@momentsviajes**. Si te lo pide, acepta la invitación de tester ([4.3](#permisos)).
3. Instagram muestra los permisos que pide la app. **Acéptalos** ([4.1](#permisos)).
4. En la fila de la cuenta pulsa **Generate token**.
5. Copia el token **en ese momento**. Es una cadena muy larga que suele empezar por `IG…`, por ejemplo `IGAAxxxxEJEMPLOxxxxFICTICIOxxxx…`. Puede que el panel no lo vuelva a mostrar.
6. En la misma fila verás también el **ID de la cuenta**. Ver el [paso 6](#id-de-usuario).

> Pega el token directamente en Insta Manager ([paso 7](#datos-en-la-app)). No lo guardes en notas, documentos ni chats.

### 5.3 Alternativa: obtener el token por OAuth (avanzado)

Solo hace falta si no puedes usar el botón **Generate token** o si en el futuro Insta Manager incluye un botón "Conectar con Instagram". El flujo oficial es este:

1. **Autorizar.** Abrir en el navegador:
   ```
   https://www.instagram.com/oauth/authorize
     ?client_id=<INSTAGRAM_APP_ID>
     &redirect_uri=<REDIRECT_URL exactamente igual que en el panel>
     &response_type=code
     &scope=instagram_business_basic,instagram_business_content_publish
   ```
   Al aceptar, Instagram redirige a tu URL con `?code=…`. El código caduca en **1 hora**, solo vale una vez y hay que quitarle el `#_` del final.
2. **Token corto (1 hora)**: `POST https://api.instagram.com/oauth/access_token` con `client_id`, `client_secret`, `grant_type=authorization_code`, `redirect_uri` y `code`. La respuesta incluye `access_token`, `user_id` y `permissions`.
3. **Token largo (60 días)**: `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=<INSTAGRAM_APP_SECRET>&access_token=<TOKEN_CORTO>`. La respuesta incluye `access_token`, `token_type` y `expires_in` (unos 5 184 000 segundos).

Los pasos 2 y 3 llevan el App Secret, así que deben hacerse **desde el servidor**, nunca desde el navegador ni compartiendo la URL.

---

<a id="id-de-usuario"></a>
## 6. ID de usuario de Instagram (igUserId)

El `igUserId` es el número que identifica la **cuenta profesional** de Instagram en la API. Tiene un aspecto como `17841400000000000` (ficticio); suele empezar por `1784…`.

Formas de obtenerlo, de más fácil a menos:

1. **En el panel**: en **Instagram → API setup with Instagram login → Generate access tokens**, junto al nombre de la cuenta aparece su ID. Cópialo.
2. **Con el token**: abre esta dirección en el navegador, sustituyendo el token, y **no compartas esa URL** porque lleva el token dentro:
   ```
   https://graph.instagram.com/v27.0/me?fields=user_id,username&access_token=<TU_TOKEN>
   ```
   La respuesta es parecida a:
   ```json
   { "user_id": "17841400000000000", "username": "momentsviajes", "id": "1234567890123456" }
   ```
   **Usa `user_id`, no `id`.** El campo `id` es un identificador distinto, propio de tu app, y no sirve para publicar.
3. **Desde Insta Manager**: después de guardar la cuenta, el botón **Verificar** comprueba con Instagram que el ID y el token corresponden a la misma cuenta.

---

<a id="datos-en-la-app"></a>
## 7. Qué copiar en cada campo de la app

En Insta Manager, ve a **Cuentas → Añadir cuenta** y rellena:

| Campo en la app | Qué poner | De dónde sale | Ejemplo (ficticio) |
|---|---|---|---|
| **Nombre** (`label`) | Un nombre para reconocer la cuenta. Solo lo ves tú. | Lo eliges tú. | `Moments Viajes` |
| **ID de usuario de Instagram** (`igUserId`) | El ID de la cuenta profesional. | [Paso 6](#id-de-usuario): panel o campo `user_id` de `/me`. | `17841400000000000` |
| **App ID** (`appId`) | El **Instagram app ID** (no el App ID de Meta). | **Instagram → API setup with Instagram login → Business login settings** ([5.1](#token-de-acceso)). | `1234567890123456` |
| **App Secret** (`appSecret`) | El **Instagram app secret**. | El mismo sitio, botón **Show**. | `0a1b2c3d4e5f60718293a4b5c6d7e8f9` |
| **Token de acceso** (`accessToken`) | El token de larga duración (60 días). | **Generate token** ([5.2](#token-de-acceso)). | `IGAAxxxxEJEMPLOxxxx…` |
| **Zona horaria** (`timezone`) | La zona en la que programas las publicaciones. | Lo eliges tú. | `Europe/Madrid` |

Después:

1. Pulsa **Guardar**.
2. Pulsa **Verificar**. Deben aparecer el usuario `momentsviajes`, la foto de perfil y los seguidores, y el estado debe quedar en **OK**.
3. Si sale un error, consulta [Problemas frecuentes](#problemas-frecuentes).

> Al editar una cuenta, deja **App Secret** y **Token** en blanco si no quieres cambiarlos. La app nunca muestra los valores guardados.

---

<a id="renovacion-del-token"></a>
## 8. Renovación del token

- El token de larga duración **caduca a los 60 días**.
- Se puede **renovar** siempre que tenga **al menos 24 horas** de antigüedad, **no haya caducado todavía** y se haya concedido el permiso `instagram_business_basic`. Cada renovación da **otros 60 días** desde ese momento.
- **Insta Manager lo renueva sola** antes de que caduque (llama a `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token`). En **Cuentas** puedes ver la fecha de caducidad. El estado **"Token por caducar"** (`token_expiring`) avisa de que queda poco. También puedes pulsar **Renovar token** a mano.
- Para que la renovación automática funcione, **el servidor tiene que estar encendido** de vez en cuando. Si está apagado más de 60 días seguidos, el token caduca.

### Si el token ya ha caducado

Un token caducado **no se puede renovar**. Hay que generar uno nuevo:

1. Ve a **Instagram → API setup with Instagram login → Generate access tokens**.
2. Pulsa **Generate token** junto a @momentsviajes e inicia sesión si lo pide.
3. En Insta Manager: **Cuentas → Editar**, pega el token nuevo en **Token de acceso**, guarda y pulsa **Verificar**.

El token también deja de funcionar, aunque no hayan pasado 60 días, si:

- cambias la **contraseña** de Instagram,
- quitas el acceso de la app desde Instagram (**Configuración → Permisos del sitio web → Apps y sitios web**),
- la cuenta vuelve a ser **personal**,
- o regeneras el **App Secret**.

En todos esos casos, genera un token nuevo como arriba.

<a id="si-se-filtran"></a>
### Si el token o el secreto se filtran

1. En el panel de Meta, **regenera el Instagram app secret** (botón **Reset** junto al secreto).
2. En Instagram, quita el acceso a la app (**Configuración → Permisos del sitio web → Apps y sitios web → Eliminar**) para invalidar el token.
3. Genera un token nuevo ([5.2](#token-de-acceso)) y actualiza el App Secret y el token en Insta Manager.

---

<a id="url-publica"></a>
## 9. URL pública y HTTPS

**Instagram no recibe los archivos directamente de Insta Manager.** La app le pasa una **dirección web** de cada foto o vídeo (por ejemplo, `https://insta.ejemplo.com/media/foto.jpg`) y son los **servidores de Meta los que se conectan a esa dirección para descargarla**. Por eso:

- La dirección tiene que ser **pública**, accesible desde Internet sin contraseña, y debe seguir disponible mientras dura la publicación. En la configuración del servidor es `PUBLIC_BASE_URL`.
- Usa **HTTPS** con un certificado válido.
- Las URL deben usar solo caracteres ASCII. Evita tildes y espacios en los nombres de archivo (la app ya genera nombres seguros).

### Por qué no funciona en `localhost`

`http://localhost:3000` o `http://192.168.x.x` solo existen **dentro de tu casa o de tu ordenador**. Los servidores de Meta no pueden llegar a ellos, así que la publicación falla con el error **9004 / 2207052** ("The media could not be fetched from this uri").

### Opciones

| Opción | Para qué | Cómo |
|---|---|---|
| **Servidor con dominio propio** (recomendado) | Uso diario y publicaciones programadas | Un VPS u hosting con un dominio (p. ej. `insta.tudominio.com`) y un certificado HTTPS gratuito (Let's Encrypt, o automático con un proxy como Caddy). Pon esa URL en `PUBLIC_BASE_URL`. |
| **Cloudflare Tunnel** | Pruebas, o servidor en casa sin abrir puertos | Instala `cloudflared` en el equipo donde corre Insta Manager. Para una prueba rápida, `cloudflared tunnel --url http://localhost:3000` da una URL temporal `https://….trycloudflare.com`. Para algo estable, crea un túnel con nombre asociado a tu dominio en Cloudflare. Pon la URL resultante en `PUBLIC_BASE_URL` y reinicia la app. |
| Otros túneles (ngrok, etc.) | Solo pruebas | Funcionan igual, pero las URL gratuitas cambian cada vez y algunas muestran una página de aviso que impide a Meta descargar el archivo. |

> Las publicaciones **programadas** solo salen si el servidor está **encendido y accesible** a la hora indicada. Con un túnel temporal en tu ordenador, si apagas el ordenador no se publica nada.

Para comprobarlo, abre la URL de un medio subido (`https://tu-dominio/media/…`) **desde el móvil con los datos móviles** (sin wifi). Si se ve la imagen, Meta también podrá descargarla.

---

<a id="limites"></a>
## 10. Límites y formatos

### 10.1 Límite de publicaciones

- **Publicaciones por 24 horas (ventana móvil):** la referencia oficial del endpoint `content_publishing_limit` indica **50** (`quota_total: 50`, `quota_duration: 86400`). La guía de *Content Publishing* menciona **100** en un apartado y 50 en otro. **Insta Manager consulta el valor real** a Instagram y lo muestra en la cuenta (`quotaUsage` / `quotaTotal`). Para planificar, cuenta con 50.
- Un **carrusel cuenta como una sola** publicación.
- Además, se pueden crear como máximo **400 contenedores** (borradores internos de Instagram) por cuenta cada 24 horas.
- Un contenedor que no se publica en **24 horas caduca** (estado `EXPIRED`).
- Las stories desaparecen a las 24 horas, como en la app.

### 10.2 Texto (pie de foto)

- Máximo **2200 caracteres**, **30 hashtags** y **20 menciones** (@).
- Los elementos individuales de un carrusel no llevan texto propio: el texto va en el carrusel.
- Texto alternativo (`alt_text`): hasta 1000 caracteres, solo en publicaciones de imagen (no en reels ni stories).

### 10.3 Formatos admitidos

| Tipo | Formato | Tamaño máx. | Proporción | Otros |
|---|---|---|---|---|
| **Imagen (feed)** | **Solo JPEG** (no PNG, HEIC, WebP, MPO ni JPS) | 8 MB | Entre **4:5** (vertical) y **1.91:1** (horizontal) | Ancho de 320 a 1440 px (se reescala); sRGB |
| **Carrusel** | Imágenes y/o vídeos con las mismas especificaciones | — | Todas se recortan a la proporción de la **primera** imagen (1:1 por defecto) | La referencia actual habla de **hasta 20 elementos**; el mensaje de error 2207028 todavía dice "2 a 10". Insta Manager permite **2 a 10**. No se pueden meter reels dentro de un carrusel. |
| **Reel** | MP4 o MOV; vídeo H.264 o HEVC; audio AAC (máx. 48 kHz, 128 kbps) | 300 MB | De 0.01:1 a 10:1; **recomendada 9:16** | De **3 s a 15 min**; 23–60 fps; ancho máx. 1920 px; bitrate de vídeo máx. 25 Mbps; el índice del vídeo (*moov atom*) al principio del archivo |
| **Portada de reel** | JPEG, sRGB | 8 MB | Recomendada 9:16 | Si no se indica, se usa un fotograma del vídeo |
| **Story (imagen)** | JPEG, sRGB | 8 MB | Recomendada 9:16 | — |
| **Story (vídeo)** | Igual que los reels | 100 MB | De 0.1:1 a 10:1; recomendada 9:16 | De **3 s a 60 s** |

> Consejo para vídeos: exporta en **MP4, H.264, AAC, 1080 × 1920, 30 fps**. Es la combinación que menos problemas da.

### 10.4 Lo que la API NO permite (hay que hacerlo desde la app de Instagram)

- **Filtros** y efectos de edición de Instagram.
- **Música de la biblioteca de Instagram.** Con *Instagram Login* solo se publica el audio que ya lleve el vídeo. El nuevo *Instagram Audio API* es solo para *Facebook Login*. Se puede renombrar el audio original (`audio_name`) una sola vez.
- **Stickers en stories**: enlace, encuesta, ubicación, preguntas, música, etc. Sí se puede mencionar a usuarios sin sticker.
- **Etiquetas de productos** (Instagram Shopping): no están disponibles con *Instagram Login*.
- **Anuncios** ni promocionar publicaciones.
- Publicar en **Mejores amigos**, publicaciones **en directo** o **notas**.
- Publicar en una cuenta **personal**.
- Imágenes que no sean **JPEG**.

Sí se puede, entre otras cosas: etiquetar a personas en fotos (`user_tags`), añadir hasta 3 **colaboradores** (feed, reels y carruseles; no en stories), indicar una **ubicación** (`location_id`, el ID de una página con ubicación), elegir si el reel sale también en el feed (`share_to_feed`), marcar el contenido como **generado con IA** (`is_ai_generated`) y publicar *reels de prueba* (*trial reels*).

---

<a id="problemas-frecuentes"></a>
## 11. Problemas frecuentes

Los errores de la API llegan con un **código** (`code`) y, a veces, un **subcódigo** (`error_subcode`). Insta Manager los muestra en el estado de la publicación o de la cuenta.

| Código / subcódigo | Mensaje (resumen) | Qué significa | Solución |
|---|---|---|---|
| **190** | *Invalid OAuth access token* / *Error validating access token* | El token ha caducado, se ha revocado o está mal copiado. | Genera un token nuevo ([paso 8](#renovacion-del-token)) y pégalo sin espacios al principio ni al final. |
| **10** o **200** | *Permission denied* / *does not have permission* | Falta un permiso o la cuenta no es tester de la app. | Revisa que aceptaste `instagram_business_basic` e `instagram_business_content_publish`, que la invitación de tester está aceptada ([4.3](#permisos)) y genera el token de nuevo. |
| **100** | *Invalid parameter* / *Unsupported get request* | Algún dato no es válido. A menudo es un **igUserId** incorrecto (por ejemplo, se copió `id` en lugar de `user_id`) o un **App ID de Meta** en vez del de Instagram. | Repasa el [paso 6](#id-de-usuario) y el [5.1](#token-de-acceso). |
| 100 / **2207028** | El carrusel necesita entre 2 y 10 elementos | Número de elementos fuera de rango. | Ajusta el número de fotos o vídeos. |
| 100 / **2207023** | Tipo de medio desconocido | El tipo de publicación no coincide con el archivo. | Revisa que el archivo es del tipo elegido (imagen o vídeo). |
| **9004 / 2207052** | *The media could not be fetched from this uri* | Meta **no puede descargar** el archivo desde tu servidor. | Revisa `PUBLIC_BASE_URL`, HTTPS y que no sea `localhost` ([paso 9](#url-publica)). |
| **-2 / 2207003** | *It takes too long to download the media* | El servidor tarda demasiado en servir el archivo. | Reintenta. Si se repite, usa un archivo más ligero o un servidor más rápido. |
| **-1 / 2207001** | Error del servidor de Instagram | Fallo temporal de Instagram. | Reintenta pasados unos minutos (la app reintenta sola). |
| **36000 / 2207004** | *The image is too large to download* | Imagen de más de 8 MB. | Redúcela o comprímela. |
| **36001 / 2207005** | *The image format … is not supported* | No es JPEG. | Exporta en JPEG. |
| **36003 / 2207009** | *…aspect ratio … cannot be published* | Proporción fuera de 4:5 a 1.91:1. | Recorta la imagen (p. ej. 1080 × 1350 o 1080 × 1080). |
| **36004 / 2207010** | Texto demasiado largo | Más de 2200 caracteres, 30 hashtags o 20 menciones. | Acorta el texto. |
| **352 / 2207026** | *The video format is not supported* | El vídeo no es MP4/MOV o tiene códecs no admitidos. | Exporta en MP4 H.264 + AAC ([10.3](#limites)). |
| **9007 / 2207027** | *The media is not ready for publishing* | Instagram aún está procesando el vídeo. | Espera. La app comprueba el estado cada minuto (hasta unos 5 minutos) antes de publicar. |
| **24 / 2207006** | *The media … cannot be found* | Contenedor no encontrado (permiso o token). | Revisa el token y vuelve a intentarlo (se crea un contenedor nuevo). |
| **24 / 2207008** | *The media builder … does not exist or has been expired* | El contenedor caducó o hubo un fallo temporal. | Reintenta. Si sigue fallando, vuelve a publicar desde cero. |
| **1 / 2207057** | *Thumbnail offset …* | El fotograma elegido para la portada está fuera de la duración del vídeo. | Elige un momento dentro del vídeo. |
| **9 / 2207042** | *You reached maximum number of posts…* | Has alcanzado el límite de publicaciones en 24 h. | Espera y programa el resto más tarde ([10.1](#limites)). |
| **4 / 2207051** | *We restrict certain activity to protect our community* | Instagram ha considerado la acción como posible spam. | Entra en la app de Instagram, revisa los avisos y, si no es spam, indícalo. Reduce la frecuencia. |
| **25 / 2207050** | *The Instagram account is restricted* | Cuenta restringida, inactiva o pendiente de verificación. | Entra en la app de Instagram y completa lo que te pida. |
| **4**, **17**, **32**, **613** | *Application request limit reached* / *User request limit reached* | Demasiadas llamadas a la API en poco tiempo. | Espera un rato. Se recupera solo. |
| (sin código) "Invalid redirect_uri" o "redirect_uri mismatch" | Solo en el flujo OAuth | La URL de redirección no coincide con la del panel. | Haz que coincidan exactamente, incluida la barra final ([3.3](#crear-app-meta)). |
| (sin código) No aparece la invitación de tester | — | La invitación solo se ve en la web. | Entra en instagram.com → **Configuración → Permisos del sitio web → Apps y sitios web → Invitaciones de tester** ([4.3](#permisos)). |
| (sin código) No aparece "API setup with Instagram login" | — | La app no es de tipo Business, o es una app nueva que solo admite *Unified Login*. | Crea la app como **Business** ([3.1](#crear-app-meta)). Si aun así solo sale *Unified login*, lee el aviso del principio. |

---

<a id="checklist-final"></a>
## 12. Checklist final

Marca cada punto antes de dar la configuración por terminada:

- [ ] @momentsviajes es una cuenta **profesional** (Empresa o Creador) y **pública**.
- [ ] Tengo cuenta de **desarrollador de Meta** y he creado una app de tipo **Business**.
- [ ] La app tiene el producto **Instagram** con **API setup with Instagram login** (no Facebook login ni Unified login).
- [ ] He configurado una **Redirect URL** HTTPS en *Business login settings*.
- [ ] He rellenado la **Privacy Policy URL** en *App settings → Basic*.
- [ ] La app está en **modo Development** y @momentsviajes aparece como **Instagram Tester** con la invitación **aceptada**.
- [ ] He aceptado los permisos `instagram_business_basic` e `instagram_business_content_publish`.
- [ ] He generado el **token** con **Generate token** y lo he pegado directamente en Insta Manager.
- [ ] He copiado el **Instagram app ID** y el **Instagram app secret** (no los de *App settings → Basic*).
- [ ] He copiado el **igUserId** (`user_id`, suele empezar por `1784…`).
- [ ] He elegido la **zona horaria** (`Europe/Madrid`).
- [ ] En **Cuentas**, el botón **Verificar** muestra `momentsviajes` y el estado **OK**.
- [ ] `PUBLIC_BASE_URL` es una dirección **HTTPS pública** y la URL de un medio se abre desde el móvil con datos móviles.
- [ ] He publicado una **foto de prueba** (JPEG, 1080 × 1350) y aparece en Instagram.
- [ ] No he compartido el **App Secret** ni el **token** con nadie, ni los he guardado fuera de la app.
