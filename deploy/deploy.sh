#!/usr/bin/env bash
# ============================================================================
# deploy.sh - Despliega Insta Manager en el VPS (sin Docker, servicio systemd + nginx).
# Se ejecuta DESDE LA MÁQUINA DEL DESARROLLADOR, en la raíz del repositorio.
#
#   DEPLOY_HOST=<usuario>@<host> ./deploy/deploy.sh [--dry-run] [--skip-build] [--help]
#
# Variables:
#   DEPLOY_HOST   (obligatoria) destino SSH, p. ej. <usuario>@vls18743.dinaserver.com
#   DEPLOY_PATH   directorio en el servidor (def.: /var/www/insta-manager)
#   SSH_OPTS      opciones extra de ssh (p. ej. "-p 2222 -i ~/.ssh/clave")
#   SERVICE       servicio systemd (def.: insta-manager)
#   HEALTH_URL    URL pública de salud (def.: https://vls18743.dinaserver.com/insta/api/health)
#
# Qué hace (idempotente):
#   1. npm ci + build (servidor y web) en local
#   2. rsync a DEPLOY_HOST:DEPLOY_PATH (excluye node_modules, data y .env)
#   3. en el servidor (deploy/remote-install.sh): npm ci --omit=dev
#   4. sudo -n systemctl restart insta-manager y comprobación (is-active + HEALTH_URL)
#
# Requisito previo (una vez, con sudo en el servidor): deploy/setup-servidor.sh, que crea el
# servicio y la regla sudoers sin contraseña solo para restart e is-active.
# La primera vez crea el .env en el servidor y se detiene: edítalo y vuelve a ejecutar.
# --dry-run solo muestra lo que haría (no ejecuta nada ni se conecta al servidor).
# ============================================================================
# SSH_OPTS se divide a propósito en palabras; "~" se pasa literal al servidor.
# shellcheck disable=SC2086,SC2088
set -euo pipefail

DRY_RUN=0
SKIP_BUILD=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    -h|--help) sed -n '2,27p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Opción desconocida: $arg (usa --help)" >&2; exit 2 ;;
  esac
done

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEPLOY_PATH="${DEPLOY_PATH:-/var/www/insta-manager}"
SSH_OPTS="${SSH_OPTS:-}"
SERVICE="${SERVICE:-insta-manager}"
HEALTH_URL="${HEALTH_URL:-https://vls18743.dinaserver.com/insta/api/health}"

if [[ -z "${DEPLOY_HOST:-}" ]]; then
  if (( DRY_RUN )); then
    DEPLOY_HOST="<usuario>@<host>"
  else
    echo "Falta DEPLOY_HOST (p. ej. DEPLOY_HOST=<usuario>@<host> ./deploy/deploy.sh)" >&2
    exit 2
  fi
fi

# "~/x" se pasa como ruta relativa al HOME remoto (rsync y ssh no expanden "~" entre comillas).
REMOTE_PATH="${DEPLOY_PATH#\~/}"
REMOTE_PATH="${REMOTE_PATH#\~}"
[[ -n "$REMOTE_PATH" ]] || REMOTE_PATH="."

log() { printf '\033[1m==> %s\033[0m\n' "$*"; }

# Ejecuta (o, con --dry-run, solo muestra) un comando.
run() {
  if (( DRY_RUN )); then
    printf '[dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

# --------------------------------------------------------------- comprobaciones
cd "$REPO_ROOT"
for tool in node npm rsync ssh; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Falta '$tool' en esta máquina" >&2; exit 1; }
done
[[ -f deploy/remote-install.sh ]] || { echo "Ejecuta el script desde el repositorio" >&2; exit 1; }
if (( DRY_RUN )); then log "Modo --dry-run: no se ejecuta nada"; fi

# --------------------------------------------------------------- 1. build local
if (( SKIP_BUILD )); then
  log "1/4 Build omitido (--skip-build)"
else
  log "1/4 Build local"
  # --ignore-scripts: los módulos nativos (better-sqlite3, argon2, sharp) traen binarios
  # precompilados N-API; así no depende de un node-gyp/compilador local.
  run npm ci --ignore-scripts --no-audit --no-fund
  run npm run build -w server -w web
fi
if (( ! DRY_RUN )) && [[ ! -f server/dist/index.js || ! -f server/dist/scripts/backup.js || ! -f web/dist/index.html ]]; then
  echo "Faltan server/dist o web/dist: ejecuta sin --skip-build" >&2
  exit 1
fi

# --------------------------------------------------------------- 2. rsync
log "2/4 Sincronizando con ${DEPLOY_HOST}:${REMOTE_PATH}"
# Solo lo necesario en producción. Los package.json de web/ y e2e/ hacen falta para que npm ci
# resuelva el workspace con el package-lock.json (no se instalan sus dependencias).
RSYNC_ARGS=(
  -az --delete --human-readable --itemize-changes
  --include='/package.json' --include='/package-lock.json'
  --include='/server/' --include='/server/package.json' --include='/server/migrations/***' --include='/server/dist/***'
  --include='/web/' --include='/web/package.json' --include='/web/dist/***'
  --include='/e2e/' --include='/e2e/package.json'
  --include='/deploy/***'
  --include='/docs/***' --include='/README.md' --include='/CHANGELOG.md'
  --exclude='*'
  # Estado del servidor: nunca se borra ni se sobrescribe (protegido también por --delete).
  --filter='protect /.env' --filter='protect /data/' --filter='protect /node_modules/'
  --filter='protect /server/node_modules/'
)
run ssh ${SSH_OPTS} "${DEPLOY_HOST}" "mkdir -p '${REMOTE_PATH}'"
run rsync "${RSYNC_ARGS[@]}" -e "ssh ${SSH_OPTS}" ./ "${DEPLOY_HOST}:${REMOTE_PATH}/"

# --------------------------------------------------------------- 3. instalación remota
log "3/4 Dependencias de producción en el servidor (npm ci --omit=dev)"
if (( DRY_RUN )); then
  printf '[dry-run] ssh %s %s "cd %s && bash deploy/remote-install.sh"\n' "${SSH_OPTS}" "${DEPLOY_HOST}" "${REMOTE_PATH}"
else
  set +e
  ssh ${SSH_OPTS} "${DEPLOY_HOST}" "cd '${REMOTE_PATH}' && bash deploy/remote-install.sh"
  status=$?
  set -e
  if (( status == 3 )); then
    echo
    echo "Falta configurar el .env en el servidor (${DEPLOY_HOST}:${DEPLOY_PATH}/.env, chmod 600)."
    echo "Edítalo (ADMIN_PASSWORD, PUBLIC_BASE_URL...) y vuelve a ejecutar este script."
    exit 3
  elif (( status != 0 )); then
    echo "La instalación remota falló (código ${status})." >&2
    exit "$status"
  fi
fi

# --------------------------------------------------------------- 4. reinicio y comprobación
log "4/4 Reiniciando el servicio ${SERVICE} y comprobando"
if (( DRY_RUN )); then
  printf '[dry-run] ssh %s %s "sudo -n systemctl restart %s"\n' "${SSH_OPTS}" "${DEPLOY_HOST}" "${SERVICE}"
  printf '[dry-run] ssh %s %s "sudo -n systemctl is-active %s"\n' "${SSH_OPTS}" "${DEPLOY_HOST}" "${SERVICE}"
  printf '[dry-run] curl -fsS %s\n' "${HEALTH_URL}"
else
  if ! ssh ${SSH_OPTS} "${DEPLOY_HOST}" "sudo -n systemctl restart ${SERVICE}"; then
    echo >&2
    echo "No se pudo reiniciar ${SERVICE} con 'sudo -n'. Probablemente falta preparar el servidor:" >&2
    echo "  ejecuta una vez, en el servidor:  sudo bash ~/insta-manager-setup/setup-servidor.sh" >&2
    echo "  (crea el servicio systemd y la regla sudoers sin contraseña; ver docs/DESPLIEGUE.md)" >&2
    exit 5
  fi
  ok=0
  for _ in $(seq 1 30); do
    # La regla sudoers solo admite exactamente "systemctl is-active <servicio>" (sin opciones).
    if [[ "$(ssh ${SSH_OPTS} "${DEPLOY_HOST}" "sudo -n systemctl is-active ${SERVICE}" 2>/dev/null || true)" == "active" ]] \
       && curl -fsS --max-time 5 "${HEALTH_URL}" >/dev/null 2>&1; then
      ok=1
      break
    fi
    sleep 2
  done
  if (( ! ok )); then
    echo "El servicio no responde correctamente en ${HEALTH_URL}." >&2
    echo "Revisa: ssh ${DEPLOY_HOST} 'systemctl status ${SERVICE} --no-pager; journalctl -u ${SERVICE} -n 50 --no-pager'" >&2
    exit 4
  fi
  echo "Servicio activo. Salud: $(curl -fsS --max-time 5 "${HEALTH_URL}")"
fi

log "Listo."
