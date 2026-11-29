# Despliegue

Guía para poner Insta Manager en producción. La aplicación es un único proceso Node (API + programador + interfaz web) con una base de datos SQLite y una carpeta de medios, todo dentro de `data/`.

## Requisitos

- **URL pública con HTTPS (obligatorio).** Instagram no recibe los archivos: los **descarga** desde `PUBLIC_BASE_URL/media/<archivo>` en el momento de publicar. Esa URL debe:
  - ser accesible desde Internet (no `localhost`, ni una IP privada, ni detrás de una VPN o de autenticación);
  - usar HTTPS con un certificado válido;
  - contener solo caracteres ASCII (usa punycode si el dominio tiene tildes o eñes).
- Docker 24+ con Docker Compose, **o** Node 22 + ffmpeg (para leer duración y dimensiones de los vídeos).
- Un proxy inverso con HTTPS delante del contenedor (Caddy, Nginx, Traefik...). El ejemplo de Compose publica el puerto solo en `127.0.0.1`.
- Una cuenta profesional de Instagram y una app de Meta: ver [CONFIGURACION_INSTAGRAM.md](CONFIGURACION_INSTAGRAM.md).

## Variables de entorno

Copia `.env.example` a `.env` y rellénalo. El servidor valida la configuración al arrancar y se detiene con un mensaje claro si falta algo.

| Variable | Obligatoria | Descripción |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | Sí | URL pública HTTPS, p. ej. `https://insta.ejemplo.com` (sin barra final). |
| `ENCRYPTION_KEY` | Sí | 32 bytes en base64 para cifrar tokens y secretos: `openssl rand -base64 32`. **Si la pierdes, tendrás que volver a introducir los tokens de todas las cuentas.** |
| `SESSION_SECRET` | Sí | Mínimo 32 caracteres para firmar la cookie de sesión: `openssl rand -hex 32`. |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Solo la primera vez | Crean el usuario inicial si la base de datos está vacía (contraseña ≥ 8 caracteres). Después se puede cambiar desde la interfaz y quitar del `.env`. |
| `PORT` | No (3000) | Puerto HTTP. |
| `DATABASE_PATH` | No | Ruta del archivo SQLite (`./data/insta-manager.sqlite`). |
| `UPLOADS_DIR` | No | Carpeta de medios (`./data/uploads`). |
| `DEFAULT_TIMEZONE` | No | Zona horaria IANA por defecto de las cuentas (`Europe/Madrid`). |
| `IG_GRAPH_VERSION` | No | Versión de la Graph API (`v27.0`). |
| `IG_GRAPH_HOST` | No | Fuerza un host de la Graph API para todas las cuentas. Normalmente vacío: cada cuenta usa el de su modo (`graph.instagram.com` o `graph.facebook.com`). |
| `TRUST_PROXY` | No (`false`) | `true` detrás de un proxy inverso, para que el límite de intentos de login use la IP real. |
| `COOKIE_SECURE` | No | Cookie solo por HTTPS. Por defecto `true` en producción. |
| `WEB_DIST_DIR` | No | Carpeta con el build de `web/`. En producción se usa `web/dist` si existe. |
| `SCHEDULER_ENABLED` | No (`true`) | Desactiva el programador (p. ej. en una segunda instancia). Ejecuta **solo una** instancia con el programador activo. |
| `SCHEDULER_INTERVAL_MS` | No (30000) | Intervalo del programador. |
| `IG_POLL_INTERVAL_MS`, `IG_POLL_MAX_INTERVAL_MS`, `IG_CONTAINER_TIMEOUT_MS` | No | Sondeo de contenedores de Instagram (20 s → 60 s, máximo 5 min). |
| `LOG_LEVEL` | No (`info`) | Nivel de log (pino, JSON). |
| `FFPROBE_PATH` | No (`ffprobe`) | Ruta de ffprobe. |

## Con Docker (recomendado)

```bash
cp .env.example .env        # y rellénalo
docker compose up -d --build
docker compose logs -f
curl http://127.0.0.1:3000/api/health   # → {"status":"ok","version":"0.1.0"}
```

La imagen (multi-stage, Node 22 + ffmpeg) compila `server/` y `web/`, sirve la interfaz y la API en el mismo puerto y guarda todo en el volumen `insta-data` (`/app/data`). Las migraciones de la base de datos se aplican solas al arrancar.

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

Si usas Nginx, sube `client_max_body_size` a `300m` para permitir la subida de vídeos.

## Sin Docker

```bash
npm ci
npm run build
NODE_ENV=production node server/dist/index.js
```

El servidor lee `.env` del directorio actual o de la raíz del repositorio. Usa un gestor de procesos (systemd, pm2...) para reiniciarlo si se cae. Al reiniciar, las publicaciones que estaban a medias se recuperan automáticamente.

Desarrollo: `npm run dev -w server` (recarga con tsx).

## Copias de seguridad

Todo el estado está en `data/`:

- `insta-manager.sqlite` (+ `-wal` / `-shm`): usuarios, cuentas (tokens cifrados), publicaciones.
- `uploads/`: los medios subidos.

Copia en caliente de la base de datos (consistente aunque el servidor esté en marcha):

```bash
docker compose exec insta-manager node -e "require('better-sqlite3')('/app/data/insta-manager.sqlite').backup('/app/data/backup.sqlite').then(()=>console.log('ok'))"
docker compose cp insta-manager:/app/data/backup.sqlite ./backup-$(date +%F).sqlite
```

O bien detén el contenedor y copia el volumen completo:

```bash
docker compose stop
docker run --rm -v insta-manager_insta-data:/data -v "$PWD":/backup alpine tar czf /backup/insta-data-$(date +%F).tar.gz -C /data .
docker compose start
```

Guarda también, **por separado y en lugar seguro**, el `.env` (sobre todo `ENCRYPTION_KEY`): sin esa clave los tokens de la copia no se pueden descifrar.

Restaurar: detén el servicio, sustituye el contenido del volumen por la copia y arráncalo.

## Comprobaciones tras desplegar

1. `https://insta.ejemplo.com/api/health` responde `ok`.
2. Sube una imagen y abre su `url` desde otra red (p. ej. el móvil sin wifi): debe verse. Si no, Instagram tampoco podrá descargarla.
3. Añade la cuenta, pulsa **Verificar** y consulta el límite de publicación.
4. Publica una prueba con "Publicar ahora".
