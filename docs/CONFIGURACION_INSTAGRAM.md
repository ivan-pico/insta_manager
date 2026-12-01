# Configurar la cuenta de Instagram para Insta Manager

Esta guía explica, paso a paso, qué hay que hacer en **Instagram**, en **Meta Business Suite** y en **Meta for Developers** para que Insta Manager pueda publicar en la cuenta **@momentsviajes**. Al final sabrás qué dato copiar en cada campo de la pantalla **Cuentas** de la app.

No hace falta saber programar. Solo hay que seguir los pasos en orden y copiar los datos en el sitio indicado.

> **Comprobado en el panel de Meta el 01/12/2026** creando una app nueva, y con la documentación oficial de Meta (Graph API **v27.0**). Meta cambia a menudo los nombres de los menús. Si algún botón no se llama exactamente como aquí, busca uno parecido en la misma zona. El panel puede salir en inglés, en español o mezclado con otros idiomas (por ejemplo, **Tauler** en vez de *Dashboard*, **Bàsic** en vez de *Basic*); depende del idioma de tu cuenta de Facebook.
>
> Fuentes principales:
> - [Migrate to the Instagram API with Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide) (explica Unified Login y lo compara con Instagram Login)
> - [Content Publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/)
> - [IG User Media (especificaciones)](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media)
> - [App Review](https://developers.facebook.com/documentation/instagram-platform/app-review)
> - [Error codes](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes)
> - [Instagram API with Instagram Login](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/) (solo apps antiguas, ver el [anexo](#anexo-instagram-login))

> **Seguridad.** El **App Secret** y el **token de acceso** son como contraseñas. Con ellos cualquiera podría publicar en tu cuenta. **No los compartas con nadie**: ni por correo, ni por WhatsApp, ni en capturas de pantalla, ni con "soporte técnico". Solo se escriben en la pantalla **Cuentas** de Insta Manager, que los guarda cifrados y no los vuelve a mostrar. Si crees que alguien los ha visto, sigue los pasos de [Si el token o el secreto se filtran](#si-se-filtran).

<a id="tipo-de-conexion"></a>
> **Qué tipo de conexión usa esta guía: "Unified Login".** Desde noviembre de 2026, Meta **no deja configurar "Instagram Login" en apps nuevas**. El panel lo dice así: *"API setup with Instagram login is not available for newer apps"*. Las apps nuevas usan la **Instagram API with Unified Login**:
>
> - App ID y App Secret **de Meta** (los de *App settings → Basic*).
> - Un token de tipo **System-user access token** (SUAT), que con la configuración por defecto **no caduca**.
> - Servidor `graph.facebook.com` y permisos `instagram_*`.
> - Hace falta un **portfolio comercial** (*Business portfolio*). No hace falta Página de Facebook.
>
> En Insta Manager corresponde al tipo de conexión **Facebook / Unified Login (graph.facebook.com)**. Si tienes una app antigua que ya usa *Instagram Login*, sigue funcionando: mira el [anexo](#anexo-instagram-login).

---

## Índice

1. [Requisitos](#requisitos)
2. [Pasar la cuenta a profesional](#cuenta-profesional)
3. [Crear la app en Meta for Developers](#crear-app-meta)
4. [Permisos y revisión de la app](#permisos)
5. [Token de acceso, App ID y App Secret](#token-de-acceso)
6. [ID de usuario de Instagram (igUserId)](#id-de-usuario)
7. [Qué copiar en cada campo de la app](#datos-en-la-app)
8. [Caducidad del token](#renovacion-del-token)
9. [URL pública y HTTPS](#url-publica)
10. [Límites y formatos](#limites)
11. [Problemas frecuentes](#problemas-frecuentes)
12. [Checklist final](#checklist-final)
13. [Anexo: apps antiguas con Instagram Login](#anexo-instagram-login)

---

<a id="requisitos"></a>
## 1. Requisitos

Antes de empezar necesitas:

| Requisito | ¿Obligatorio? | Notas |
|---|---|---|
| Cuenta de Instagram **profesional** (tipo **Empresa** o **Creador**) | Sí | Las cuentas personales no pueden usar la API. Ver el [paso 2](#cuenta-profesional). |
| Cuenta de Instagram **pública** | Sí | Meta pide que la cuenta que añades como tester sea pública. |
| **Portfolio comercial** (*Business portfolio*) en Meta Business Suite | Sí | Toda cuenta profesional de Instagram ya tiene uno. La app se conecta a él en el [paso 3.2](#crear-app-meta). |
| Cuenta **personal de Facebook** para entrar en Meta for Developers | Sí | Tiene que ser una cuenta personal de Facebook, **no** una cuenta de trabajo de Meta Business Suite. Ver el aviso de abajo. No hace falta vincularla a Instagram. |
| Registro como **desarrollador de Meta** | Sí | Es gratis. Se hace en [developers.facebook.com/async/registration](https://developers.facebook.com/async/registration/). Pide verificar la cuenta con un teléfono. |
| **Página de Facebook** | **No** | Con Unified Login no hace falta. |
| Servidor de Insta Manager accesible por **HTTPS** desde Internet | Sí, para publicar | Instagram descarga las fotos y los vídeos desde tu servidor. Ver el [paso 9](#url-publica). |
| Una URL de **política de privacidad** | Recomendado | El panel la pide en los ajustes básicos y la exige para pasar la app a modo Live o pedir revisión. Para uso propio basta con una página sencilla en tu web. |

> **Cuenta personal de Facebook, no cuenta de trabajo.** Si en el navegador tienes abierta Meta Business Suite con una **cuenta de trabajo de Meta** (*WorkPlatform*), el portal de desarrolladores no te reconoce:
> - [developers.facebook.com/apps](https://developers.facebook.com/apps) muestra *"Sorry, the link you followed may be broken…"* (página no encontrada).
> - El botón **Login** te devuelve a Business Suite sin iniciar sesión en el portal.
> - Al registrarte como desarrollador, Meta avisa de que tienes que salir de Business Suite y usar tu **cuenta personal de Facebook**.
>
> Solución: entra en [facebook.com](https://www.facebook.com/) con tu cuenta personal y vuelve a abrir el portal.

### Qué tipos de conexión existen

Meta ofrece varias formas de conectar una cuenta de Instagram a una app:

- **Instagram API with Unified Login** (la de esta guía). Se inicia sesión con Instagram o con Facebook, hace falta un portfolio comercial y no una Página. Llamadas a `graph.facebook.com`, permisos `instagram_*`. En Insta Manager: **Facebook / Unified Login**.
- **Instagram API with Facebook Login.** La cuenta de Instagram **tiene que estar vinculada a una Página de Facebook**. También usa `graph.facebook.com`. No la necesitas.
- **Instagram API with Instagram Login** (antigua). Ya no se puede configurar en apps nuevas. Llamadas a `graph.instagram.com`, permisos `instagram_business_*`. En Insta Manager: **Instagram Login**. Ver el [anexo](#anexo-instagram-login).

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
7. Los pasos opcionales (datos de contacto, vincular una Página de Facebook) **se pueden saltar**.
8. Comprueba que la cuenta es **pública**: **Configuración y actividad → Privacidad de la cuenta → Cuenta privada** debe estar **desactivado**.

> El cambio es gratuito y se puede deshacer, pero si vuelves a cuenta personal la app deja de poder publicar.

---

<a id="crear-app-meta"></a>
## 3. Crear la app en Meta for Developers

La "app" de Meta es solo un registro en el panel de Meta que da permiso a Insta Manager para hablar con Instagram. No tienes que programar nada.

### 3.1 Crear la app

1. Inicia sesión en [facebook.com](https://www.facebook.com/) con tu **cuenta personal** (ver el aviso del [paso 1](#requisitos)).
2. Abre [developers.facebook.com/apps](https://developers.facebook.com/apps) (**My Apps**). Si es la primera vez, verás *"No apps yet"*.
   > Si sale *"Sorry, the link you followed may be broken…"*, no has iniciado sesión con una cuenta personal de Facebook, o todavía no estás registrado como desarrollador.
3. Pulsa **Create App**. Puede salir un aviso, *"There's a new way to create apps with Meta"*; pulsa **Create app** para continuar.
4. El asistente tiene cinco pasos: **App details → Use cases → Business → Requirements → Overview**.
   1. **App details**:
      - **App name**: por ejemplo, `Moments Viajes Publisher`. **No** puede contener marcas de Meta ni partes de ellas: ni "Instagram", ni **"insta"**, "gram", "FB", "face" o "book". Se puede cambiar después.
      - **App contact email**: sale rellenado con el email de tu cuenta de Facebook. Pon uno que mires a menudo.
      - Pulsa **Next** (puede salir como **Següent** o **Siguiente**).
   2. **Use cases**: en el filtro **Content management**, marca **Manage messaging & content on Instagram**. Pulsa **Next**.
   3. **Business**: puedes elegir ya tu portfolio (por ejemplo, *Moments Viajes*) o marcar **I don't want to connect a business portfolio yet** y hacerlo en el [paso 3.2](#conectar-portfolio). Pulsa **Next**.
   4. **Requirements**: debe decir *"No requirements identified"*. Pulsa **Next**.
   5. **Overview**: revisa los datos y pulsa **Create app**. Al hacerlo aceptas las *Meta Platform Terms* y las *Developer Policies*. Puede que te pida la contraseña de Facebook.
5. Se abre el **Dashboard** de la app, con el estado **Unpublished** (modo desarrollo). Déjalo así.

<a id="conectar-portfolio"></a>
### 3.2 Conectar la app al portfolio comercial

La configuración de Instagram solo aparece si la app pertenece a un portfolio comercial.

1. En el Dashboard, pulsa **Customize the Manage messaging & content on Instagram use case**. También puedes ir a **Use cases → Customize** en el menú de la izquierda.
2. En la columna de la izquierda verás **Permissions and features**, **API setup with Unified login** y **API setup with Facebook login**. Abre **API setup with Unified login**.
3. Si la app no tiene portfolio, sale *"Business portfolio selection is mandatory to use the Instagram API setup with Unified login"*. Pulsa **+ Business portfolio**.
4. Elige el portfolio al que pertenece @momentsviajes y pulsa **Connect**. Puede salir como *Unverified*: no importa para uso propio.
5. Sale *"Your app is now being managed by …"*. Pulsa **Done**.

> En la pestaña **API setup with Unified login** verás ahora el aviso *"API setup with Instagram login is not available for newer apps"*. Es normal.

### 3.3 Crear la configuración de inicio de sesión (paso "1. Configure your app")

En **API setup with Unified login** hay cuatro bloques numerados. El primero es **1. Configure your app**.

1. Sale *"No compatible configurations found"* con una propuesta de configuración:

   | | |
   |---|---|
   | Login variation | General |
   | Access token | **System-user access token (SUAT)** |
   | Expiration | **Never** (el token no caduca) |
   | Business assets | Instagram account (obligatoria), Ad account (opcional) |
   | Permissions | `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_messages`, `ads_management`, `ads_read` |

2. Pulsa **Create new configuration**. En la ventana *"Confirm login configuration details"* pulsa **Create from template**.
3. Aparece la configuración **Instagram API (Unified Login)**, con la etiqueta *Instagram Login Compatible* y el estado **Selected**.

Si quieres quitar permisos que no vas a usar (por ejemplo, los de anuncios), abre **Preview → Edit permissions**. `instagram_basic` e `instagram_manage_messages` siempre van incluidos.

### 3.4 URL de redirección (Redirect URL)

Debajo de la configuración está **Redirect URL → Register a new redirect URL**. Es la dirección a la que vuelve el navegador después de iniciar sesión con el enlace de login (**Login URL**).

- **Para Insta Manager ahora mismo no hace falta.** El token se genera desde el panel ([paso 5](#token-de-acceso)) y se pega a mano. Insta Manager no tiene un botón "Conectar con Instagram".
- **No admite comodines** (`*`): *"Only URLs registered here will work"*. Tiene que ser una dirección HTTPS exacta, aunque puedes registrar varias.
- Si cambias de dominio (por ejemplo, de un subdominio a un dominio propio), registra la URL nueva y borra la antigua. La configuración y el token no cambian.
- Si en el futuro Insta Manager incluye un botón "Conectar con Instagram", el responsable técnico te dirá la URL exacta, por ejemplo `https://insta.ejemplo.com/api/instagram/callback`. Tiene que coincidir **carácter por carácter**, incluida la barra final.

### 3.5 Ajustes básicos (App settings → Basic)

En el menú de la izquierda, **App settings → Basic** (puede salir como **Bàsic** o **Básica**):

- **Privacy Policy URL**: la URL de tu política de privacidad. Insta Manager trae una en `/privacidad.html` (archivo [web/public/privacidad.html](../web/public/privacidad.html)), por ejemplo `https://<tu-dominio>/privacidad.html`. Adapta el responsable y el contacto a tu negocio.
- **Terms of Service URL**: opcional.
- **App icon** (1024 × 1024) y **Category**: opcionales en modo desarrollo. Son obligatorios si algún día pides revisión.
- **Data deletion**: elige *Data deletion instructions URL* y pon la misma página con el ancla de eliminación: `https://<tu-dominio>/privacidad.html#eliminacion-de-datos`.
- **App domains**: el dominio donde está la política (por ejemplo `tu-dominio.com`). Un subdominio sirve.
- Pulsa **Save changes**.

> **Deja la app en modo desarrollo** (**Publish → Unpublished**). Para publicar solo en tu propia cuenta no hace falta publicarla.

---

<a id="permisos"></a>
## 4. Permisos y revisión de la app

### 4.1 Permisos que usa Insta Manager

Con Unified Login los permisos se llaman `instagram_*`, no `instagram_business_*` (esos son los de Instagram Login). Los define la configuración del [paso 3.3](#crear-app-meta).

| Permiso | Para qué sirve | ¿Necesario ahora? |
|---|---|---|
| `instagram_basic` | Leer el perfil (usuario, foto, seguidores) y la lista de publicaciones. | **Sí** (siempre incluido) |
| `instagram_content_publish` | Publicar fotos, carruseles, reels y stories. | **Sí** |
| `instagram_manage_comments` | Leer, responder, ocultar y borrar comentarios (panel de comentarios, v0.3.0). | Opcional: solo si usas los comentarios |
| `instagram_manage_contents` | **Borrar publicaciones de Instagram** desde la app (v0.3.0). | Opcional: solo si quieres usar «Borrar de Instagram» |
| `pages_read_engagement` | Acompaña a `instagram_manage_contents` y a `instagram_manage_comments` en Facebook Login. | Opcional: solo si borras publicaciones o usas los comentarios |
| `instagram_manage_messages` | Leer y enviar mensajes directos. | Siempre incluido; Insta Manager aún no lo usa |
| `ads_management`, `ads_read` | Gestionar y leer anuncios. | Opcional; Insta Manager no los usa |

<a id="permisos-borrado"></a>
#### Para borrar publicaciones y gestionar comentarios (v0.3.0)

Estas dos funciones **no se activan solas**: la app de Meta y el token tienen que incluir permisos extra. Si faltan, Insta Manager lo avisa con un mensaje claro y no rompe nada.

1. En el panel de Meta: **Casos de uso → Personalizar → Permisos y funciones** (*Use cases → Customize → Permissions and features*) de tu caso de uso de Instagram. Añade:
   - `instagram_manage_contents` y `pages_read_engagement` (borrar publicaciones),
   - `instagram_manage_comments` (comentarios; también con `pages_read_engagement`).
2. **Genera un token nuevo** (los permisos solo entran en tokens creados después: [paso 5.2](#token-de-acceso)) y pégalo en **Cuentas → Editar**.
3. Pulsa «Probar conexión».

- Borrar publicaciones **solo está disponible con Facebook / Unified Login**. Con Instagram Login la API de Meta no ofrece esa operación, y Insta Manager no muestra el botón.
- Con Instagram Login los comentarios usan el permiso `instagram_business_manage_comments`.
- Mientras la app esté en modo desarrollo (Standard Access) estos permisos funcionan para las cuentas con rol en la app, igual que la publicación.
- El borrado es **irreversible** y no se puede borrar un elemento suelto de un carrusel (solo el carrusel completo) ni una publicación de anuncio.

### 4.2 ¿Hace falta la revisión de la app (App Review)?

**No, para uso propio.** Al guardar la configuración, la app recibe **Standard Access** a sus permisos. Eso basta para las cuentas que tienen un rol en la app, como @momentsviajes cuando la añades como tester.

| Escenario | Nivel de acceso | Revisión |
|---|---|---|
| La app es solo para cuentas que **tú posees o gestionas** | **Standard Access** | **No necesaria** |
| La app da servicio a cuentas de **otras empresas** | Advanced Access y app en modo Live | Obligatoria, con verificación del negocio |

El bloque **4. Complete App Review** del panel y el botón **Become a Tech Provider** del Dashboard **no hacen falta** para uso propio. El propio panel lo dice: *"You can skip this step if you're a direct developer who only builds for your own Instagram businesses"*.

### 4.3 Webhooks

El bloque **3. Configure webhooks** no hace falta para publicar: deja vacíos **Callback URL** y **Verify token**, y el interruptor *Webhook Subscription* de la cuenta en **Off**. Sirve para recibir avisos de comentarios y mensajes (fases futuras).

> **Resumen de URLs que pide el panel.** Mientras la app siga *Unpublished* y solo publique en tu cuenta, **ninguna es obligatoria**: ni la Redirect URL ([3.4](#crear-app-meta)), ni las de webhooks, ni las de *App settings → Basic* (Privacy policy, Terms of Service, Data deletion, App domains). La única que Meta acaba exigiendo, para publicar la app o pedir revisión, es la **Privacy policy URL**.

---

<a id="token-de-acceso"></a>
## 5. Token de acceso, App ID y App Secret

### 5.1 Dónde están el App ID y el App Secret

> **Cuidado:** con Unified Login se usan el **App ID** y el **App Secret de Meta**, no los "de Instagram". Si tienes una app antigua con Instagram Login, esos son otros (ver el [anexo](#anexo-instagram-login)).

1. En el menú de la izquierda, **App settings → Basic**.
2. Copia:
   - **App ID**: un número largo, por ejemplo `1234567890123456` (ficticio). También sale en la URL del panel: `developers.facebook.com/apps/<App ID>/…`.
   - **App Secret**: pulsa **Show**, escribe tu contraseña de Facebook si la pide y copia la cadena, por ejemplo `0a1b2c3d4e5f60718293a4b5c6d7e8f9` (ficticio).

### 5.2 Añadir la cuenta como tester y generar el token

En **Use cases → Customize → API setup with Unified login**, bloque **2. Generate access tokens**:

1. Pulsa **Add account** e inicia sesión con **@momentsviajes**. La cuenta queda invitada como **Instagram Tester** de la app. También se puede hacer en **App roles → Roles**.
2. Acepta la invitación **desde Instagram en el navegador** (en la web es donde aparece de forma fiable):
   - Entra en [instagram.com](https://www.instagram.com/) con la cuenta @momentsviajes.
   - Ve a **Configuración → Permisos del sitio web** (*Website permissions*) **→ Apps y sitios web** (*Apps and websites*) **→ Invitaciones de tester** (*Tester invites*).
   - Pulsa **Aceptar**.
3. Vuelve al panel y recarga la página. La cuenta debe aparecer en la tabla.
4. Pulsa **Generate token** en la fila de la cuenta y completa el inicio de sesión: elige el portfolio y la cuenta de Instagram que compartes con la app, y acepta los permisos.
5. Copia el token **en ese momento**: **solo se muestra una vez**. Pégalo directamente en Insta Manager ([paso 7](#datos-en-la-app)). No lo guardes en notas, documentos ni chats.

> El token sirve para todas las cuentas de Instagram que compartiste al iniciar sesión, no solo para la de esa fila.

---

<a id="id-de-usuario"></a>
## 6. ID de usuario de Instagram (igUserId)

El `igUserId` es el número que identifica la **cuenta profesional** de Instagram en la API. Tiene un aspecto como `17841400000000000` (ficticio) y suele empezar por `1784…`.

Formas de obtenerlo:

1. **En el panel** (lo más fácil): en **2. Generate access tokens**, el número que sale debajo del nombre de la cuenta, en la columna *Instagram account*.
2. **Con el token**: abre esta dirección en el navegador, sustituyendo el token, y **no compartas esa URL**, porque lleva el token dentro:
   ```
   https://graph.facebook.com/v27.0/me/assigned_instagram_accounts?access_token=<TU_TOKEN>
   ```
   La respuesta incluye una lista con el `id` de cada cuenta de Instagram que compartiste. Ese `id` es el igUserId.
   > Con Unified Login, `/me` **no** devuelve la cuenta de Instagram; usa `/me/assigned_instagram_accounts`.
3. **Desde Insta Manager**: después de guardar la cuenta, el botón **Probar conexión** comprueba con Instagram que el ID y el token corresponden a la misma cuenta.

---

<a id="datos-en-la-app"></a>
## 7. Qué copiar en cada campo de la app

En Insta Manager, ve a **Cuentas → Añadir cuenta** y rellena:

| Campo en la app | Qué poner | De dónde sale | Ejemplo (ficticio) |
|---|---|---|---|
| **Nombre interno** (`label`) | Un nombre para reconocer la cuenta. Solo lo ves tú. | Lo eliges tú. | `Moments Viajes` |
| **Tipo de conexión** (`apiMode`) | **Facebook / Unified Login (graph.facebook.com)** | Apps nuevas ([aviso del principio](#tipo-de-conexion)). | — |
| **ID de usuario de Instagram** (`igUserId`) | El ID de la cuenta profesional. | [Paso 6](#id-de-usuario). | `17841400000000000` |
| **App ID** (`appId`) | El **App ID de Meta**. | **App settings → Basic** ([5.1](#token-de-acceso)). | `1234567890123456` |
| **App Secret** (`appSecret`) | El **App Secret de Meta**. | El mismo sitio, botón **Show**. | `0a1b2c3d4e5f60718293a4b5c6d7e8f9` |
| **Token de acceso** (`accessToken`) | El System-user access token. | **Generate token** ([5.2](#token-de-acceso)). | `EAAxxxxEJEMPLOxxxx…` |
| **Zona horaria** (`timezone`) | La zona en la que programas las publicaciones. | La eliges tú. | `Europe/Madrid` |

Después:

1. Pulsa **Añadir cuenta**.
2. Pulsa **Probar conexión**. Deben aparecer el usuario `momentsviajes`, la foto de perfil y los seguidores, y el estado debe quedar en **Conectada**.
3. Si sale un error, consulta [Problemas frecuentes](#problemas-frecuentes).

> Al editar una cuenta, deja **App Secret** y **Token** en blanco si no quieres cambiarlos. La app nunca muestra los valores guardados.

---

<a id="renovacion-del-token"></a>
## 8. Caducidad del token

- Con la configuración por defecto, el System-user access token **no caduca** (*Expiration: Never*). En **Cuentas** verás "token sin caducidad".
- Insta Manager **no renueva** este tipo de token. El botón **Renovar token** es solo para cuentas con Instagram Login.
- Si eliges una configuración con caducidad, Insta Manager avisa con el estado **"Token por caducar"** (`token_expiring`) cuando quedan menos de 10 días. Entonces genera uno nuevo como abajo.

El token deja de funcionar si:

- quitas la app del portfolio comercial,
- mueves la cuenta de Instagram a otro portfolio,
- la cuenta vuelve a ser **personal**,
- o regeneras el **App Secret**.

### Generar un token nuevo

1. Ve a **Use cases → Customize → API setup with Unified login → 2. Generate access tokens**.
2. Pulsa **Generate token** junto a @momentsviajes y completa el inicio de sesión. Si moviste la cuenta, elige el portfolio nuevo.
3. En Insta Manager: **Cuentas → Editar**, pega el token nuevo en **Token de acceso**, guarda y pulsa **Probar conexión**.

<a id="si-se-filtran"></a>
### Si el token o el secreto se filtran

1. En el panel de Meta, **App settings → Basic**, pulsa **Reset** junto al **App Secret** para regenerarlo.
2. Invalida el token: quita el acceso de la app a la cuenta de Instagram desde la configuración del portfolio en Meta Business Suite (apartado de apps o integraciones conectadas). El nombre exacto del menú cambia a menudo; si no lo encuentras, desconectar la app del portfolio también invalida el token.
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

Si cambias de dominio, actualiza `PUBLIC_BASE_URL`. La Redirect URL del panel solo hay que cambiarla si la usas ([3.4](#crear-app-meta)).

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

### 10.4 Lo que Insta Manager no hace (hay que hacerlo desde la app de Instagram)

- **Filtros** y efectos de edición de Instagram.
- **Música de la biblioteca de Instagram.** Solo se publica el audio que ya lleve el vídeo.
- **Stickers en stories**: enlace, encuesta, ubicación, preguntas, música, etc. Sí se puede mencionar a usuarios sin sticker.
- **Etiquetas de productos** (Instagram Shopping).
- **Anuncios** ni promocionar publicaciones, aunque la configuración incluya permisos de anuncios.
- Publicar en **Mejores amigos**, publicaciones **en directo** o **notas**.
- Publicar en una cuenta **personal**.
- Imágenes que no sean **JPEG**.

La API sí permite, entre otras cosas: etiquetar a personas en fotos (`user_tags`), añadir hasta 3 **colaboradores** (feed, reels y carruseles; no en stories), indicar una **ubicación** (`location_id`), elegir si el reel sale también en el feed (`share_to_feed`), marcar el contenido como **generado con IA** (`is_ai_generated`) y publicar *reels de prueba* (*trial reels*).

---

<a id="problemas-frecuentes"></a>
## 11. Problemas frecuentes

Los errores de la API llegan con un **código** (`code`) y, a veces, un **subcódigo** (`error_subcode`). Insta Manager los muestra en el estado de la publicación o de la cuenta.

| Código / subcódigo | Mensaje (resumen) | Qué significa | Solución |
|---|---|---|---|
| **190** | *Invalid OAuth access token* / *Error validating access token* | El token se ha revocado, ha caducado o está mal copiado. | Genera un token nuevo ([paso 8](#renovacion-del-token)) y pégalo sin espacios al principio ni al final. |
| **10** o **200** | *Permission denied* / *does not have permission* | Falta un permiso o la cuenta no es tester de la app. | Revisa que la configuración incluye `instagram_basic` e `instagram_content_publish`, que la invitación de tester está aceptada ([5.2](#token-de-acceso)) y genera el token de nuevo. |
| **10** o **200** al **borrar** o al usar **comentarios** | *Permission denied* | Falta `instagram_manage_contents` (borrar) o `instagram_manage_comments` + `pages_read_engagement` (comentarios; en Instagram Login, `instagram_business_manage_comments`). | Añade el permiso en Meta y [genera un token nuevo](#permisos-borrado). Insta Manager muestra «Falta el permiso instagram_manage_contents en la app de Meta; añádelo y genera un token nuevo». |
| **-1 / 2207073** al borrar | *Media type not supported* | Intentas borrar un elemento suelto de un carrusel o una publicación de anuncio. | Borra el carrusel completo; los anuncios se gestionan desde el Administrador de anuncios. |
| **100** | *Invalid parameter* / *Unsupported get request* | Algún dato no es válido. A menudo es un **igUserId** incorrecto, o el **tipo de conexión** de la cuenta no coincide con el token. | Repasa el [paso 6](#id-de-usuario) y comprueba que el tipo de conexión es **Facebook / Unified Login** ([paso 7](#datos-en-la-app)). |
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
| (sin código) *"Sorry, the link you followed may be broken…"* en developers.facebook.com/apps | — | No has iniciado sesión con una cuenta personal de Facebook (quizá tienes abierta una cuenta de trabajo de Business Suite), o no estás registrado como desarrollador. | Ver el aviso del [paso 1](#requisitos). |
| (sin código) El nombre de la app da error | *Certain terms like "insta" are not allowed* | El nombre contiene una marca de Meta o parte de ella. | Quita "insta", "gram", "FB", "face", "book"… ([3.1](#crear-app-meta)). |
| (sin código) *"Business portfolio selection is mandatory…"* | — | La app no está conectada a un portfolio comercial. | Conéctala ([3.2](#conectar-portfolio)). |
| (sin código) No aparece la invitación de tester | — | La invitación solo se ve en la web. | Entra en instagram.com → **Configuración → Permisos del sitio web → Apps y sitios web → Invitaciones de tester** ([5.2](#token-de-acceso)). |
| (sin código) No aparece la cuenta al generar el token | — | La cuenta de Instagram está en otro portfolio distinto del de la app. | Al iniciar sesión, elige el portfolio correcto; o conecta la app al portfolio donde está la cuenta. |
| (sin código) "Invalid redirect_uri" o "redirect_uri mismatch" | Solo con el enlace de login | La URL de redirección no coincide con la registrada. | Haz que coincidan exactamente, incluida la barra final ([3.4](#crear-app-meta)). |

---

<a id="checklist-final"></a>
## 12. Checklist final

Marca cada punto antes de dar la configuración por terminada:

- [ ] @momentsviajes es una cuenta **profesional** (Empresa o Creador) y **pública**.
- [ ] He entrado en Meta for Developers con mi **cuenta personal de Facebook** y estoy registrado como desarrollador.
- [ ] He creado la app con el caso de uso **Manage messaging & content on Instagram**.
- [ ] La app está conectada al **portfolio comercial** de @momentsviajes.
- [ ] En **API setup with Unified login** hay una configuración **Instagram API (Unified Login)** marcada como **Selected**.
- [ ] He rellenado la **Privacy Policy URL** en *App settings → Basic*.
- [ ] La app está **Unpublished** (modo desarrollo) y @momentsviajes es **Instagram Tester** con la invitación **aceptada**.
- [ ] He generado el **token** con **Generate token** y lo he pegado directamente en Insta Manager.
- [ ] He copiado el **App ID** y el **App Secret de Meta** (*App settings → Basic*).
- [ ] He copiado el **igUserId** (de `/me/assigned_instagram_accounts`, suele empezar por `1784…`).
- [ ] En Insta Manager, el tipo de conexión es **Facebook / Unified Login** y la zona horaria es `Europe/Madrid`.
- [ ] En **Cuentas**, el botón **Probar conexión** muestra `momentsviajes` y el estado **Conectada**.
- [ ] `PUBLIC_BASE_URL` es una dirección **HTTPS pública** y la URL de un medio se abre desde el móvil con datos móviles.
- [ ] He publicado una **foto de prueba** (JPEG, 1080 × 1350) y aparece en Instagram.
- [ ] No he compartido el **App Secret** ni el **token** con nadie, ni los he guardado fuera de la app.

---

<a id="anexo-instagram-login"></a>
## 13. Anexo: apps antiguas con Instagram Login

Solo para apps creadas antes de noviembre de 2026 que ya tienen la pestaña **API setup with Instagram login**. Siguen funcionando, sin fecha de fin anunciada, pero Meta solo añade novedades a Unified Login. En Insta Manager se usa el tipo de conexión **Instagram Login (graph.instagram.com)**.

Diferencias con el resto de la guía:

| | Instagram Login | Unified Login |
|---|---|---|
| App ID y App Secret | **Instagram app ID / secret**: *Instagram → API setup with Instagram login → Business login settings* | De Meta: *App settings → Basic* |
| Token | Instagram User access token, **60 días** | System-user access token, normalmente sin caducidad |
| Servidor | `graph.instagram.com` | `graph.facebook.com` |
| Permisos | `instagram_business_basic`, `instagram_business_content_publish`, … | `instagram_basic`, `instagram_content_publish`, … |
| igUserId | Campo `user_id` (no `id`) de `https://graph.instagram.com/v27.0/me?fields=user_id,username&access_token=<TOKEN>` | `id` de `/me/assigned_instagram_accounts` |

**Token y renovación con Instagram Login:**

- Se genera en **Instagram → API setup with Instagram login → 1. Generate access tokens → Add account → Generate token**. Ya es de larga duración (60 días).
- Se puede renovar si tiene **al menos 24 horas**, **no ha caducado** y se concedió `instagram_business_basic`. Cada renovación da otros 60 días.
- **Insta Manager lo renueva sola** antes de que caduque (`GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token`). También puedes pulsar **Renovar token** en **Cuentas**. El servidor tiene que estar encendido de vez en cuando: si está apagado más de 60 días seguidos, el token caduca.
- Un token caducado no se puede renovar: genera uno nuevo y pégalo en **Cuentas → Editar**.
- También deja de funcionar si cambias la contraseña de Instagram, quitas el acceso de la app (**Configuración → Permisos del sitio web → Apps y sitios web**) o regeneras el Instagram app secret.

Pasarse a Unified Login exige que la cuenta se conecte de nuevo una vez. Consulta la [guía de migración de Meta](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide).
