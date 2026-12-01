# Despliegue

Insta Manager es un único proceso Node (API + programador + interfaz web) con una base de datos SQLite y una carpeta de medios. Hay dos caminos:

- **A. VPS sin Docker, servicio systemd (principal)**: pensado para un VPS pequeño (1 vCPU, ~1 GB de RAM) que ya sirve otras webs con nginx. Ver [VPS Debian con nginx existente](#vps-debian-con-nginx-existente-paso-a-paso).
- **B. Docker / Docker Compose**: [más abajo](#b-con-docker).

## Requisitos comunes

- **URL pública con HTTPS (obligatorio).** Instagram no recibe los archivos: los **descarga** desde `PUBLIC_BASE_URL/media/<archivo>` en el momento de publicar. Esa URL debe:
  - ser accesible desde Internet (no `localhost`, ni una IP privada, ni detrás de una VPN o de autenticación);
  - usar HTTPS con un certificado válido;
  - contener solo caracteres ASCII (usa punycode si el dominio tiene tildes o eñes).
- Node 22 o superior (probado en 22 y 24) y **ffmpeg** (aporta `ffprobe`, que lee duración y dimensiones de los vídeos).
- Un proxy inverso con HTTPS delante de la aplicación (nginx, Caddy, Traefik...).
- Una cuenta profesional de Instagram y una app de Meta: ver [CONFIGURACION_INSTAGRAM.md](CONFIGURACION_INSTAGRAM.md).

## Subruta (`BASE_PATH`)

La aplicación se sirve bajo una subruta configurable **sin recompilar**. En el servidor de referencia: `BASE_PATH=/insta` y `PUBLIC_BASE_URL=https://vls18743.dinaserver.com/insta`.

- Con `BASE_PATH=/insta`, **todo** cuelga de ese prefijo: `/insta/api/...`, `/insta/media/...` y la web (`/insta/`, `/insta/calendario`...). El servidor reescribe `index.html` al arrancar (prefija los recursos e inyecta `window.__BASE_PATH__`), así que el mismo build vale para cualquier subruta.
- La cookie de sesión se limita a `Path=/insta`.
- `PUBLIC_BASE_URL` **incluye la subruta** y debe terminar en `BASE_PATH`; si no, el servidor se niega a arrancar con un mensaje claro.
- nginx **no debe quitar el prefijo** (`proxy_pass http://127.0.0.1:3002;` sin URI final).
- Con `BASE_PATH` vacío (valor por defecto, útil en desarrollo y con Docker) la app se sirve en la raíz.

## Variables de entorno

Plantilla para producción: [`deploy/.env.production.example`](../deploy/.env.production.example) (para Docker o desarrollo: `.env.example`). El servidor valida la configuración al arrancar y se detiene con un mensaje claro si falta algo.

| Variable | Obligatoria | Descripción |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | Sí | URL pública HTTPS, **incluida la subruta** si hay `BASE_PATH` (sin barra final). |
| `BASE_PATH` | No (vacío) | Subruta, p. ej. `/insta`. |
| `ENCRYPTION_KEY` | Sí | 32 bytes en base64 para cifrar tokens y secretos: `openssl rand -base64 32`. **Si la pierdes, tendrás que volver a introducir los tokens de todas las cuentas.** |
| `SESSION_SECRET` | Sí | Mínimo 32 caracteres para firmar la cookie de sesión: `openssl rand -hex 32`. |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Solo la primera vez | Crean el usuario inicial si la base de datos está vacía (contraseña ≥ 8 caracteres). Después se puede cambiar desde la interfaz y quitar del `.env`. |
| `HOST` | No (`0.0.0.0`) | Interfaz de escucha. En el VPS con proxy local: `127.0.0.1`. |
| `PORT` | No (3000) | Puerto HTTP (en el VPS: `3002`). |
| `DATABASE_PATH` | No | Ruta del archivo SQLite (`./data/insta-manager.sqlite`). |
| `UPLOADS_DIR` | No | Carpeta de medios (`./data/uploads`). |
| `DEFAULT_TIMEZONE` | No | Zona horaria IANA por defecto de las cuentas (`Europe/Madrid`). |
| `IG_GRAPH_VERSION` | No | Versión de la Graph API (`v27.0`). |
| `IG_GRAPH_HOST` | No | Fuerza un host de la Graph API para todas las cuentas. Normalmente vacío. |
| `TRUST_PROXY` | No (`false`) | `true` detrás de un proxy inverso, para que el límite de intentos de login use la IP real. |
| `COOKIE_SECURE` | No | Cookie solo por HTTPS. Por defecto `true` en producción. |
| `WEB_DIST_DIR` | No | Carpeta con el build de `web/`. En producción se usa `web/dist` si existe. |
| `SCHEDULER_ENABLED` | No (`true`) | Desactiva el programador. Ejecuta **solo una** instancia con el programador activo. |
| `SCHEDULER_INTERVAL_MS` | No (30000) | Intervalo del programador. |
| `SCHEDULER_MAX_PARALLEL_ACCOUNTS` | No (2) | Cuentas que publican a la vez (dentro de cada cuenta siempre en serie). Con 1 vCPU y 1 GB, 2 es un valor prudente. |
| `SCHEDULER_RATE_LIMIT_PAUSE_MIN`, `SCHEDULER_DAILY_LIMIT_PAUSE_MIN` | No (15, 60) | Minutos que se pausa solo la cuenta afectada tras un rate limit o con la cuota diaria agotada. |
| `IG_SYNC_INTERVAL_MIN` | No (360) | Minutos entre sincronizaciones automáticas de las publicaciones de Instagram (0 = solo manual y tras publicar). |
| `IG_SYNC_MAX_ITEMS`, `IG_SYNC_PAGE_SIZE`, `IG_SYNC_PAGE_DELAY_MS` | No (500, 50, 1000) | Máximo por sincronización, tamaño de página y pausa entre páginas. |
| `IG_POLL_INTERVAL_MS`, `IG_POLL_MAX_INTERVAL_MS`, `IG_CONTAINER_TIMEOUT_MS` | No | Sondeo de contenedores de Instagram (20 s → 60 s, máximo 5 min). |
| `LOG_LEVEL` | No (`info`) | Nivel de log (pino, JSON). |
| `FFPROBE_PATH` | No (`ffprobe`) | Ruta de ffprobe. |
| `SHARP_CONCURRENCY` | No (`1`) | Hilos de procesamiento de imágenes (bajo consumo). |
| `SHARP_CACHE` | No (`false`) | Caché de libvips; desactivada para ahorrar RAM. |
| `STORAGE_WARN_UPLOADS_GB` | No (`5`) | Aviso cuando los medios superan estos GB. |
| `STORAGE_WARN_DISK_FREE_PERCENT` | No (`15`) | Aviso cuando el espacio libre del disco baja de este %. |
| `STORAGE_CRITICAL_DISK_FREE_PERCENT` | No (`5`) | Nivel crítico por debajo de este % libre. |
| `BACKUP_DIR` | No | Carpeta de copias (`<carpeta de la base de datos>/backups`). En el VPS: `/home/<usuario>/backup/insta-manager`. |
| `BACKUP_KEEP` | No (`7`) | Copias que se conservan. |

---

## A. VPS sin Docker (servicio systemd)

Resumen del flujo: **construyes en tu máquina**, `deploy/deploy.sh` sube el resultado por `rsync` a `/var/www/insta-manager`, instala solo las dependencias de producción en el servidor (los módulos nativos `better-sqlite3`, `argon2` y `sharp` traen binarios precompilados N-API para linux-x64/glibc: no hace falta compilador) y reinicia el servicio systemd `insta-manager`. Con sudo solo se hace una vez la preparación del servidor (`setup-servidor.sh`).

Archivos en [`deploy/`](../deploy):

| Archivo | Uso |
| --- | --- |
| `setup-servidor.sh` | **Con sudo, una vez**: instala ffmpeg, el snippet de nginx, el servicio systemd `insta-manager`, la regla sudoers (solo `restart` e `is-active` de ese servicio) y el timer de copias (en `/home/<usuario>/backup`). Admite `--simular`. |
| `deploy.sh` | Se ejecuta en tu máquina: build + rsync + instalación remota + reinicio y comprobación. `--dry-run` solo muestra los pasos. |
| `remote-install.sh` | Lo lanza `deploy.sh` en el servidor (sin sudo): crea el `.env` si falta y ejecuta `npm ci --omit=dev`. |
| `.env.production.example` | Plantilla del `.env` del servidor. |
| `nginx-insta-subruta.conf` | Referencia del bloque de nginx que instala `setup-servidor.sh`. |

## VPS Debian con nginx existente (paso a paso)

Servidor de referencia: Debian 12, 1 vCPU, ~960 MB de RAM compartidos con otras webs, Node 24, nginx + certbot. La app se publica en `https://vls18743.dinaserver.com/insta/` y escucha en `127.0.0.1:3002`; la otra app de la raíz (`127.0.0.1:3000`) no se toca. La app vive en `/var/www/insta-manager` y la ejecuta el servicio de sistema `insta-manager.service` (`User=<usuario>`, `EnvironmentFile=/var/www/insta-manager/.env`, `node --max-old-space-size=256 server/dist/index.js`).

### 1. Preparar el servidor (con sudo, una sola vez)

```bash
# En tu máquina: copia el script al servidor
ssh <usuario>@vls18743.dinaserver.com 'mkdir -p ~/insta-manager-setup'
scp deploy/setup-servidor.sh <usuario>@vls18743.dinaserver.com:~/insta-manager-setup/

# En el servidor
sudo bash ~/insta-manager-setup/setup-servidor.sh --simular   # opcional: ver qué haría
sudo bash ~/insta-manager-setup/setup-servidor.sh
```

El script (en el repositorio: `deploy/setup-servidor.sh`) instala ffmpeg, crea el snippet de nginx con la `location /insta/` (la referencia está en `deploy/nginx-insta-subruta.conf`), lo incluye en el server block con copia de seguridad, valida con `nginx -t`, recarga nginx, crea el servicio, la regla sudoers y el timer de copias. **No modifica la `location /` de la otra app.**

### 2. Crear el `.env` en `/var/www/insta-manager`

```bash
# En tu máquina: sube la plantilla
scp deploy/.env.production.example <usuario>@vls18743.dinaserver.com:/var/www/insta-manager/.env

# En el servidor
ssh <usuario>@vls18743.dinaserver.com
cd /var/www/insta-manager
chmod 600 .env
sed -i "s|<usuario>|$(id -un)|g" .env
sed -i "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=$(openssl rand -base64 32)|; s|^SESSION_SECRET=.*|SESSION_SECRET=$(openssl rand -hex 32)|" .env
nano .env          # pon ADMIN_PASSWORD y revisa el resto
```

(Si te saltas este paso, la primera ejecución de `deploy.sh` crea el `.env` con los secretos generados y se detiene para que lo completes.) Valores clave:

```ini
BASE_PATH=/insta
PUBLIC_BASE_URL=https://vls18743.dinaserver.com/insta   # incluye /insta
ADMIN_PASSWORD=<una-contraseña-larga>                     # solo para crear el usuario inicial
HOST=127.0.0.1
PORT=3002
TRUST_PROXY=true
DATABASE_PATH=/var/www/insta-manager/data/insta-manager.sqlite
UPLOADS_DIR=/var/www/insta-manager/data/uploads
BACKUP_DIR=/home/<usuario>/backup/insta-manager
BACKUP_KEEP=7
```

**Guarda una copia de `ENCRYPTION_KEY` en un lugar seguro y aparte** (gestor de contraseñas): sin ella, las copias de seguridad no permiten descifrar los tokens de las cuentas.

### 3. Desplegar (desde tu máquina)

```bash
export DEPLOY_HOST=<usuario>@vls18743.dinaserver.com
# DEPLOY_PATH=/var/www/insta-manager es el valor por defecto
./deploy/deploy.sh --dry-run     # revisa los pasos
./deploy/deploy.sh
```

Hace `npm ci` y build local, `rsync` (excluye `node_modules`, `data/` y `.env`), `npm ci --omit=dev` en el servidor, `sudo -n systemctl restart insta-manager` y comprueba `systemctl is-active` y `https://vls18743.dinaserver.com/insta/api/health`. Si `sudo -n` falla, es que falta ejecutar `setup-servidor.sh` (paso 1).

### 4. Comprobaciones

1. `curl -s https://vls18743.dinaserver.com/insta/api/health` → `{"status":"ok","version":"0.3.0"}`; `https://vls18743.dinaserver.com/insta/` muestra el login. La otra web (`https://vls18743.dinaserver.com/`) sigue como antes.
2. En el servidor: `systemctl status insta-manager --no-pager` (sin sudo; activo) y `systemctl list-timers | grep insta` (copias).
3. Inicia sesión, sube una imagen y abre su `url` (debe empezar por `https://vls18743.dinaserver.com/insta/media/`) desde otra red (el móvil sin wifi): debe verse. Si no, Instagram tampoco podrá descargarla.
4. Añade la cuenta, pulsa **Verificar** y consulta el límite de publicación.
5. Publica una prueba con "Publicar ahora".
6. Tras reiniciar la máquina, el servicio arranca solo (`systemctl is-enabled insta-manager`).

### 5. Actualizaciones

```bash
git pull            # o tu rama
./deploy/deploy.sh
```

Es idempotente: no toca `.env` ni `data/`. Las migraciones de la base de datos se aplican solas al arrancar y, tras el reinicio, las publicaciones que estaban a medias se recuperan.

### 6. Copias de seguridad y restauración

Un timer de systemd (instalado por `setup-servidor.sh`) ejecuta cada día, desde `/var/www/insta-manager`, `node server/dist/scripts/backup.js` (equivale a `npm run backup -w server`) con `BACKUP_DIR=/home/<usuario>/backup/insta-manager` y `BACKUP_KEEP=7`. Usa la API `.backup()` de better-sqlite3 (consistente con el servidor en marcha; no hace falta el binario `sqlite3`), comprime con gzip y conserva las últimas 7: `insta-manager-AAAAMMDD-HHMMSS.sqlite.gz`. Lee `DATABASE_PATH`, `BACKUP_DIR` y `BACKUP_KEEP` del entorno o del `.env`.

Copia manual: `cd /var/www/insta-manager && node server/dist/scripts/backup.js`.

Qué contiene y qué no:
- La copia incluye la base de datos (usuarios, cuentas con tokens cifrados, publicaciones). **No incluye `data/uploads/`** (los medios): cópialos aparte si quieres conservarlos (`rsync -a <usuario>@vls18743.dinaserver.com:/var/www/insta-manager/data/uploads/ ./uploads-backup/`).
- Guarda también el `.env`, sobre todo `ENCRYPTION_KEY`.
- Descarga copias a otra máquina de vez en cuando: una copia en el mismo disco no protege de un fallo del disco.

Restaurar:

```bash
sudo systemctl stop insta-manager        # o pide al dueño que lo haga si no hay sudoers para stop
cd /var/www/insta-manager/data
mv insta-manager.sqlite insta-manager.sqlite.antes
rm -f insta-manager.sqlite-wal insta-manager.sqlite-shm
gunzip -c /home/<usuario>/backup/insta-manager/insta-manager-AAAAMMDD-HHMMSS.sqlite.gz > insta-manager.sqlite
sudo systemctl start insta-manager
```

### 7. Espacio en disco y limpieza de medios

Los medios **no caducan solos**. En **Ajustes → Almacenamiento** ves el uso, el espacio libre y los umbrales (`STORAGE_*`); cuando se supera un umbral aparece un aviso en la cabecera. Para liberar espacio, elige una antigüedad (30/60/90/180 días o personalizada), revisa la vista previa y confirma. Solo se borran medios de publicaciones ya publicadas o canceladas, y medios subidos sin usar; nunca los de borradores, programadas, publicando o fallidas. Las publicaciones se conservan en el historial («medio eliminado»).

### 8. Logs

```bash
journalctl -u insta-manager -f                  # en vivo
journalctl -u insta-manager -n 200 --no-pager
journalctl -u insta-manager-backup -n 20 --no-pager   # última copia diaria
```

journald ya rota y limita los logs del sistema.

### 9. Solución de problemas

| Síntoma | Causa y solución |
| --- | --- |
| **`deploy.sh` dice que `sudo -n` falla** | Falta la regla sudoers: ejecuta `sudo bash ~/insta-manager-setup/setup-servidor.sh` (paso 1). |
| **413 Request Entity Too Large** al subir un vídeo | nginx limita el cuerpo. Falta `client_max_body_size 300m;` en la `location /insta/`. Después `sudo nginx -t && sudo systemctl reload nginx`. |
| **504 / se corta la subida** de un vídeo grande | Revisa `proxy_read_timeout`/`proxy_send_timeout` (300 s) y `proxy_request_buffering off`. |
| **El login funciona pero la sesión no persiste** (vuelve al login) | La cookie es `Secure` en producción: entra por **HTTPS**. Por HTTP el navegador la descarta. Solo para pruebas internas sin HTTPS: `COOKIE_SECURE=false`. Comprueba también `TRUST_PROXY=true` y que nginx envía `X-Forwarded-Proto`. |
| **La web carga en blanco o los recursos dan 404** bajo `/insta/` | `BASE_PATH` no coincide con nginx. Con `BASE_PATH=/insta`, nginx debe usar `proxy_pass http://127.0.0.1:3002;` **sin barra ni URI** (si no, quita el prefijo y la app no lo reconoce). |
| **El servidor no arranca: «PUBLIC_BASE_URL debe terminar en /insta»** | `PUBLIC_BASE_URL` debe incluir la subruta: `https://vls18743.dinaserver.com/insta`. |
| El servicio está `failed` / reinicia en bucle | `journalctl -u insta-manager -n 50`: normalmente falta una variable del `.env` o la ruta de datos no es escribible. |
| Se reinicia por falta de memoria | El proceso usa `--max-old-space-size=256`; revisa subidas simultáneas muy grandes y `SHARP_CONCURRENCY=1`. |
| Instagram no descarga el medio | `PUBLIC_BASE_URL` incorrecta o no pública. Abre la `url` del medio desde el móvil sin wifi. |

---

## B. Con Docker

```bash
cp .env.example .env        # y rellénalo
docker compose up -d --build
docker compose logs -f
curl http://127.0.0.1:3000/api/health   # → {"status":"ok","version":"0.3.0"}
```

La imagen (multi-stage, Node 22 + ffmpeg) compila `server/` y `web/`, sirve la interfaz y la API en el mismo puerto y guarda todo en el volumen `insta-data` (`/app/data`). Las migraciones se aplican solas. `BASE_PATH` también funciona con Docker (el *healthcheck* lo respeta): ponlo en el `.env` junto con `PUBLIC_BASE_URL` con la subruta.

Actualizar:

```bash
git pull
docker compose up -d --build
```

### Proxy inverso (ejemplo con Caddy)

```
insta.ejemplo.com {
    reverse_proxy 127.0.0.1:3000
}
```

Con nginx, sube `client_max_body_size` a `300m` para los vídeos (ver `deploy/nginx-insta-subruta.conf`).

### Copias de seguridad con Docker

```bash
docker compose exec insta-manager node server/dist/scripts/backup.js
docker compose cp insta-manager:/app/data/backups ./backups
```

(Guarda en `/app/data/backups`, con rotación.) O detén el contenedor y copia el volumen completo:

```bash
docker compose stop
docker run --rm -v insta-manager_insta-data:/data -v "$PWD":/backup alpine tar czf /backup/insta-data-$(date +%F).tar.gz -C /data .
docker compose start
```

Guarda también, **por separado y en lugar seguro**, el `.env` (sobre todo `ENCRYPTION_KEY`). Restaurar: detén el servicio, sustituye el contenido del volumen por la copia y arráncalo.

## Desarrollo

`npm run dev -w server` (recarga con tsx) y `npm run dev -w web` (Vite, con proxy a `localhost:3000`). En desarrollo la subruta no se usa.
