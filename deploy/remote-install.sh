#!/usr/bin/env bash
# ============================================================================
# remote-install.sh - Se ejecuta EN EL SERVIDOR (lo lanza deploy.sh por SSH).
#
# Con el código ya sincronizado en el directorio de la app:
#   1. crea .env (con secretos generados) si no existe y se detiene para que lo revises
#   2. instala solo las dependencias de producción del servidor (npm ci --omit=dev)
#   3. arranca/recarga con pm2 y guarda la lista (pm2 save)
#   4. instala en el crontab del usuario (sin duplicar): @reboot pm2 resurrect y la copia diaria
#   5. comprueba /api/health
#
# Es idempotente: se puede ejecutar tantas veces como se quiera.
# Códigos de salida: 0 = ok, 3 = .env recién creado o incompleto, 4 = health check fallido.
# ============================================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="insta-manager"
BACKUP_HOUR="${BACKUP_CRON:-30 3 * * *}"   # copia diaria a las 03:30
HEALTH_TIMEOUT="${HEALTH_TIMEOUT:-45}"
SKIP_PM2="${SKIP_PM2:-0}"                  # solo para pruebas locales
SKIP_CRON="${SKIP_CRON:-0}"

log()  { printf '[remoto] %s\n' "$*"; }
fail() { printf '[remoto] ERROR: %s\n' "$*" >&2; exit "${2:-1}"; }

cd "$APP_DIR"
mkdir -p data logs

# ---------------------------------------------------------------- 1. .env
if [[ ! -f .env ]]; then
  [[ -f deploy/.env.production.example ]] || fail "falta deploy/.env.production.example"
  log "No hay .env: se crea a partir de deploy/.env.production.example"
  cp deploy/.env.production.example .env
  chmod 600 .env
  # Rutas reales y secretos generados aquí (no salen del servidor).
  sed -i "s|/home/<usuario>/apps/insta-manager|${APP_DIR}|g" .env
  if command -v openssl >/dev/null 2>&1; then
    sed -i "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
    sed -i "s|^SESSION_SECRET=.*|SESSION_SECRET=$(openssl rand -hex 32)|" .env
  fi
  log "Revisa y completa ${APP_DIR}/.env (al menos ADMIN_PASSWORD y PUBLIC_BASE_URL) y vuelve a lanzar el despliegue."
  log "Guarda una copia de ENCRYPTION_KEY en un lugar seguro: sin ella no se pueden descifrar los tokens."
  exit 3
fi

env_value() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true; }

for key in ENCRYPTION_KEY SESSION_SECRET PUBLIC_BASE_URL; do
  [[ -n "$(env_value "$key")" ]] || fail ".env: falta $key" 3
done
if grep -v '^[[:space:]]*#' .env | grep -q '<usuario>\|<tu-dominio>'; then
  fail ".env todavía contiene marcadores <usuario> / <tu-dominio>" 3
fi
if [[ ! -f data/insta-manager.sqlite && -z "$(env_value ADMIN_PASSWORD)" ]]; then
  # La ruta de la base de datos puede ser otra; esto solo avisa.
  log "AVISO: ADMIN_PASSWORD está vacío; es necesario la primera vez para crear el usuario inicial."
fi

# ---------------------------------------------------------------- 2. dependencias
log "Instalando dependencias de producción (módulos nativos con binarios precompilados)..."
# --ignore-scripts: better-sqlite3, argon2 y sharp traen binarios precompilados (N-API, linux-x64 glibc);
# así npm nunca intenta compilar con node-gyp (el servidor no tiene compiladores).
npm ci --omit=dev --workspace=server --ignore-scripts --no-audit --no-fund --loglevel=error
log "Comprobando que los módulos nativos cargan..."
(cd server && node -e "require('better-sqlite3'); require('argon2'); require('sharp'); console.log('módulos nativos OK')") \
  || fail "no cargan los módulos nativos (¿plataforma/glibc distinta de linux-x64?)"

# ---------------------------------------------------------------- 3. pm2
if [[ "$SKIP_PM2" != "1" ]]; then
  command -v pm2 >/dev/null 2>&1 || fail "pm2 no está instalado (npm install -g pm2)"
  log "Arrancando/recargando con pm2..."
  pm2 startOrReload deploy/ecosystem.config.cjs --update-env
  pm2 save
fi

# ---------------------------------------------------------------- 4. crontab (sin sudo, sin duplicar)
install_cron() {
  command -v crontab >/dev/null 2>&1 || { log "AVISO: no hay crontab; añade a mano @reboot pm2 resurrect"; return 0; }
  local node_bin pm2_bin node_dir current wanted
  node_bin="$(command -v node)"
  node_dir="$(dirname "$node_bin")"
  pm2_bin="$(command -v pm2 || echo pm2)"
  current="$(crontab -l 2>/dev/null || true)"
  # Se descartan nuestras líneas anteriores (marcadas) y se vuelven a escribir: así no se duplican.
  wanted="$(printf '%s\n' "$current" | grep -v "# ${APP_NAME}:" || true)"
  wanted="${wanted%$'\n'}"
  {
    [[ -n "$wanted" ]] && printf '%s\n' "$wanted"
    printf '@reboot PATH=%s:/usr/local/bin:/usr/bin:/bin %s resurrect # %s:resurrect\n' "$node_dir" "$pm2_bin" "$APP_NAME"
    printf '%s cd %s && %s server/dist/scripts/backup.js >> logs/backup.log 2>&1 # %s:backup\n' \
      "$BACKUP_HOUR" "$APP_DIR" "$node_bin" "$APP_NAME"
  } > "${APP_DIR}/.crontab.new"
  if [[ "$(crontab -l 2>/dev/null || true)" == "$(cat "${APP_DIR}/.crontab.new")" ]]; then
    log "crontab: ya estaba al día"
  else
    crontab "${APP_DIR}/.crontab.new"
    log "crontab: instaladas @reboot pm2 resurrect y la copia diaria (${BACKUP_HOUR})"
  fi
  rm -f "${APP_DIR}/.crontab.new"
}
if [[ "$SKIP_CRON" != "1" ]]; then install_cron; fi

# ---------------------------------------------------------------- 5. health check
port="$(env_value PORT)"; port="${port:-3000}"
base="$(env_value BASE_PATH)"
url="http://127.0.0.1:${port}${base}/api/health"
if [[ "$SKIP_PM2" == "1" ]]; then
  log "Comprobación omitida (SKIP_PM2=1)"
  exit 0
fi
log "Comprobando ${url} ..."
for ((i = 0; i < HEALTH_TIMEOUT; i++)); do
  if body="$(node -e "fetch(process.argv[1]).then(async r=>{if(!r.ok)process.exit(1);console.log(await r.text())}).catch(()=>process.exit(1))" "$url" 2>/dev/null)"; then
    log "OK: ${body}"
    exit 0
  fi
  sleep 1
done
pm2 logs "$APP_NAME" --lines 30 --nostream || true
fail "la aplicación no responde en ${url} tras ${HEALTH_TIMEOUT}s" 4
