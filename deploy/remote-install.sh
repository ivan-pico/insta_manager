#!/usr/bin/env bash
# ============================================================================
# remote-install.sh - Se ejecuta EN EL SERVIDOR (lo lanza deploy.sh por SSH),
# sin sudo, con el código ya sincronizado en el directorio de la app.
#
#   1. crea .env (con secretos generados) si no existe y se detiene para que lo revises
#   2. valida el .env
#   3. instala solo las dependencias de producción del servidor (npm ci --omit=dev)
#      y comprueba que cargan los módulos nativos
#
# El reinicio del servicio (systemd) y la comprobación de salud los hace deploy.sh.
# Es idempotente. Códigos de salida: 0 = ok, 3 = .env recién creado o incompleto.
# ============================================================================
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

log()  { printf '[remoto] %s\n' "$*"; }
fail() { printf '[remoto] ERROR: %s\n' "$*" >&2; exit "${2:-1}"; }

cd "$APP_DIR"
mkdir -p data

# ---------------------------------------------------------------- 1. .env
if [[ ! -f .env ]]; then
  [[ -f deploy/.env.production.example ]] || fail "falta deploy/.env.production.example"
  log "No hay .env: se crea a partir de deploy/.env.production.example"
  cp deploy/.env.production.example .env
  chmod 600 .env
  sed -i "s|<usuario>|$(id -un)|g" .env
  # Secretos generados aquí (no salen del servidor).
  if command -v openssl >/dev/null 2>&1; then
    sed -i "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=$(openssl rand -base64 32)|" .env
    sed -i "s|^SESSION_SECRET=.*|SESSION_SECRET=$(openssl rand -hex 32)|" .env
  fi
  log "Revisa y completa ${APP_DIR}/.env (al menos ADMIN_PASSWORD) y vuelve a lanzar el despliegue."
  log "Guarda una copia de ENCRYPTION_KEY en un lugar seguro: sin ella no se pueden descifrar los tokens."
  exit 3
fi

env_value() { grep -E "^$1=" .env | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true; }

# ---------------------------------------------------------------- 2. validación
for key in ENCRYPTION_KEY SESSION_SECRET PUBLIC_BASE_URL; do
  [[ -n "$(env_value "$key")" ]] || fail ".env: falta $key" 3
done
if grep -v '^[[:space:]]*#' .env | grep -q '<usuario>\|<tu-dominio>'; then
  fail ".env todavía contiene marcadores <usuario> / <tu-dominio>" 3
fi
db_path="$(env_value DATABASE_PATH)"
if [[ ! -f "${db_path:-data/insta-manager.sqlite}" && -z "$(env_value ADMIN_PASSWORD)" ]]; then
  fail ".env: ADMIN_PASSWORD vacío y no hay base de datos todavía (hace falta para crear el usuario inicial)" 3
fi

# ---------------------------------------------------------------- 3. dependencias
log "Instalando dependencias de producción (módulos nativos con binarios precompilados)..."
# --ignore-scripts: better-sqlite3, argon2 y sharp traen binarios precompilados (N-API, linux-x64 glibc);
# así npm nunca intenta compilar con node-gyp (el servidor no tiene compiladores).
npm ci --omit=dev --workspace=server --ignore-scripts --no-audit --no-fund --loglevel=error
log "Comprobando que los módulos nativos cargan..."
(cd server && node -e "require('better-sqlite3'); require('argon2'); require('sharp'); console.log('módulos nativos OK')") \
  || fail "no cargan los módulos nativos (¿plataforma/glibc distinta de linux-x64?)"
