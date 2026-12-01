#!/usr/bin/env bash
# ============================================================================
# setup-servidor.sh - Prepara el servidor para desplegar "Insta Manager"
#
# Uso:   sudo bash setup-servidor.sh [--simular] [--si] [--usuario NOMBRE]
#        sudo bash setup-servidor.sh --desinstalar
#        bash setup-servidor.sh --ayuda
#
# La app queda en https://vls18743.dinaserver.com/insta (solo subruta).
#
# Pasos (el script lo va explicando mientras se ejecuta):
#    1. Comprueba el sistema, el usuario, nginx y localiza el vhost
#    2. Instala ffmpeg si falta
#    3. Crea /etc/nginx/snippets/insta-manager.conf (location /insta/ -> 127.0.0.1:3002)
#    4. Copia de seguridad del vhost en ~usuario/backup/nginx
#    5. Inserta UNA línea "include" en el server block HTTPS correcto
#    6. Valida con nginx -t (si falla, restaura la copia) y recarga nginx
#    7. Crea /var/www/insta-manager y las carpetas de copias en la HOME
#    8. Servicio systemd de la app + servicio/timer de copia diaria de la BD
#    9. Permiso sudo limitado para reiniciar la app sin contraseña (aparte)
#   10. Comprobación final con curl
# ============================================================================
set -euo pipefail

# ---------------------------------------------------------------- constantes
DOMINIO="vls18743.dinaserver.com"
NGINX_DIR="${NGINX_DIR:-/etc/nginx}"
SYSTEMD_DIR="${SYSTEMD_DIR:-/etc/systemd/system}"
SUDOERS_DIR="${SUDOERS_DIR:-/etc/sudoers.d}"
HOME_BASE="${HOME_BASE:-/home}"
APP_DIR="${APP_DIR:-/var/www/insta-manager}"
SNIPPET="$NGINX_DIR/snippets/insta-manager.conf"
INCLUDE_REL="snippets/insta-manager.conf"
MARCADOR="# insta-manager"
LINEA_INCLUDE="include $INCLUDE_REL; $MARCADOR (no editar a mano; quitar con --desinstalar)"
UNIT_APP="$SYSTEMD_DIR/insta-manager.service"
UNIT_BKP="$SYSTEMD_DIR/insta-manager-backup.service"
UNIT_TMR="$SYSTEMD_DIR/insta-manager-backup.timer"
SUDOERS_FILE="$SUDOERS_DIR/insta-manager"
TOTAL_PASOS=10

SIMULAR=0
SI=0
DESINSTALAR=0
USUARIO="${SUDO_USER:-}"
GRUPO=""
BACKUP_ROOT=""
BACKUP_DIR=""

HECHO=()
OMITIDO=()
VHOST=""
BACKUP=""
CODIGO_RAIZ_ANTES=""
TMP=""

# -------------------------------------------------------------------- salida
if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
    C_RESET=$'\033[0m'; C_BOLD=$'\033[1m'; C_VERDE=$'\033[32m'
    C_AMAR=$'\033[33m'; C_ROJO=$'\033[31m'; C_AZUL=$'\033[34m'
else
    C_RESET=""; C_BOLD=""; C_VERDE=""; C_AMAR=""; C_ROJO=""; C_AZUL=""
fi

paso()  { echo; echo "${C_BOLD}${C_AZUL}[$1/$TOTAL_PASOS] $2${C_RESET}"; }
info()  { echo "    $*"; }
ok()    { echo "  ${C_VERDE}✔ OK${C_RESET} $*"; }
aviso() { echo "  ${C_AMAR}⚠ AVISO${C_RESET} $*"; }
error() { echo "  ${C_ROJO}✖ ERROR${C_RESET} $*" >&2; }
fallo() { error "$*"; exit 1; }
hecho() { HECHO+=("$*"); }
omitido() { OMITIDO+=("$*"); }

limpiar_tmp() { if [[ -n "$TMP" && -d "$TMP" ]]; then rm -rf "$TMP"; fi; return 0; }

ayuda() {
    cat <<EOF
Uso: sudo bash setup-servidor.sh [opciones]

Prepara nginx, ffmpeg, carpetas, servicios systemd y un permiso sudo limitado
para desplegar Insta Manager en https://$DOMINIO/insta
(la app escuchará en 127.0.0.1:3002 y vivirá en $APP_DIR).

Opciones:
  --simular        Muestra lo que haría (incluido el diff del vhost) sin cambiar nada.
  --si             No pide confirmación antes de cada cambio.
  --usuario NOMBRE Usuario propietario de la app y de las copias (por defecto, el de sudo).
  --desinstalar    Quita include y snippet de nginx, servicio y timer de systemd y el
                   permiso sudo. NO borra $APP_DIR, ni ~usuario/backup, ni ffmpeg.
  --ayuda          Muestra este mensaje.

Es idempotente: ejecutarlo dos veces no duplica nada.
Recomendado: primero con --simular, luego sin él.
EOF
}

# Pregunta s/N antes de un cambio. Con --si o --simular no pregunta.
confirmar() {
    if (( SI || SIMULAR )); then return 0; fi
    [[ -t 0 ]] || fallo "No hay terminal interactiva para confirmar. Usa --si para no preguntar."
    local r=""
    read -r -p "    ¿$1? [s/N] " r || r=""
    [[ "$r" =~ ^[sSyY]$ ]]
}

# Valida el usuario y calcula las rutas que dependen de él.
definir_usuario() {
    if [[ -z "$USUARIO" || "$USUARIO" == "root" ]]; then
        fallo "No sé qué usuario usar (SUDO_USER='${SUDO_USER:-}'). Ejecuta con sudo desde tu usuario o añade --usuario NOMBRE."
    fi
    id "$USUARIO" >/dev/null 2>&1 || fallo "El usuario '$USUARIO' no existe."
    GRUPO="$(id -gn "$USUARIO")"
    BACKUP_ROOT="$HOME_BASE/$USUARIO/backup"
    BACKUP_DIR="$BACKUP_ROOT/nginx"
}

# Crea/ajusta un directorio con propietario y modo. Devuelve 0 si ya estaba bien.
# Uso: asegurar_dir <ruta> <modo> <propietario:grupo>
asegurar_dir() {
    local d="$1" modo="$2" dueno="$3"
    if [[ -d "$d" && "$(stat -c '%U:%G %a' "$d")" == "$dueno $modo" ]]; then return 0; fi
    mkdir -p "$d"
    chown "$dueno" "$d"
    chmod "$modo" "$d"
    return 1
}

# ------------------------------------------------- lógica de edición del vhost
# Inserta la línea de include antes de la primera "location" (nivel 1) del
# server block que tenga "listen ...443" y "server_name" con el dominio exacto.
# Uso: insertar_include <dominio> <archivo_entrada>   (resultado por stdout)
# Códigos: 0 ok; 3 ningún bloque coincide; 4 llaves sin cerrar;
#          5 más de un bloque coincide; 6 el bloque no tiene ninguna location.
insertar_include() {
    local dominio="$1" entrada="$2"
    awk -v dominio="$dominio" -v linea="$LINEA_INCLUDE" '
    function limpia(s) { sub(/#.*/, "", s); return s }
    function cuenta(s, c,   t) { t = s; return gsub(c, "", t) }
    function evalua(   i, l, es443, nombre, primera, k, partes, np, ind) {
        es443 = 0; nombre = 0; primera = 0
        for (i = 2; i <= n; i++) {
            if (nivel[i] != 1) continue
            l = limpia(buf[i])
            if (l ~ /^[ \t]*listen[ \t]/ && l ~ /(^|[^0-9])443([^0-9]|$)/) es443 = 1
            if (l ~ /^[ \t]*server_name[ \t]/) {
                gsub(/;/, " ", l)
                np = split(l, partes, /[ \t]+/)
                for (k = 2; k <= np; k++) if (partes[k] == dominio) nombre = 1
            }
            if (l ~ /^[ \t]*location[ \t]/ && primera == 0) primera = i
        }
        if (es443 && nombre) {
            coinc++
            if (primera == 0) { sin_loc = 1 }
            else {
                match(buf[primera], /^[ \t]*/)
                ind = substr(buf[primera], 1, RLENGTH)
                for (i = 1; i <= n; i++) {
                    if (i == primera) out[no++] = ind linea
                    out[no++] = buf[i]
                }
                return
            }
        }
        for (i = 1; i <= n; i++) out[no++] = buf[i]
    }
    BEGIN { en = 0; no = 0; coinc = 0; sin_loc = 0 }
    {
        l = limpia($0)
        if (!en) {
            if (l ~ /^[ \t]*server[ \t]*\{/) { en = 1; n = 0; d = 0 }
            else { out[no++] = $0; next }
        }
        n++; buf[n] = $0; nivel[n] = d
        d += cuenta(l, "[{]") - cuenta(l, "[}]")
        if (d <= 0) { en = 0; evalua() }
    }
    END {
        if (en) exit 4
        if (coinc == 0) exit 3
        if (coinc > 1) exit 5
        if (sin_loc) exit 6
        for (i = 0; i < no; i++) print out[i]
    }' "$entrada"
}

# Quita la línea del include (identificada por el marcador).
quitar_include() {
    grep -vF -e "include $INCLUDE_REL; $MARCADOR" "$1" || true
}

vhost_tiene_include() { grep -qF -e "include $INCLUDE_REL;" "$1"; }

contenido_snippet() {
    cat <<'EOF'
# ---------------------------------------------------------------------------
# Insta Manager - snippet de nginx
# Gestionado por setup-servidor.sh. Se incluye desde el server block HTTPS de
# vls18743.dinaserver.com con:  include snippets/insta-manager.conf;
# Para quitarlo: sudo bash setup-servidor.sh --desinstalar
# ---------------------------------------------------------------------------

# /insta (sin barra final) -> /insta/ para que las rutas relativas funcionen.
location = /insta {
    return 301 /insta/;
}

# La app Node escucha solo en local (127.0.0.1:3002) y vive bajo BASE_PATH=/insta.
# proxy_pass SIN URI al final: nginx conserva el prefijo /insta/ en la petición.
location /insta/ {
    proxy_pass http://127.0.0.1:3002;
    proxy_http_version 1.1;

    proxy_set_header Host              $host;
    proxy_set_header X-Real-IP         $remote_addr;
    proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host  $host;

    # Subida de vídeos/imágenes grandes: hasta 300 MB y sin buffer en disco
    # para que la subida llegue directa a la app.
    client_max_body_size 300m;
    proxy_request_buffering off;

    # Procesados largos (ffmpeg, publicación en Instagram).
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
}
EOF
}

# ----------------------------------------------------------- units de systemd
contenido_unit_app() {
    cat <<EOF
# Insta Manager - servicio de la app (gestionado por setup-servidor.sh)
# El archivo $APP_DIR/.env debe definir HOST=127.0.0.1, PORT=3002 y BASE_PATH=/insta.
[Unit]
Description=Insta Manager
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USUARIO
Group=$GRUPO
WorkingDirectory=$APP_DIR
EnvironmentFile=$APP_DIR/.env
ExecStart=/usr/bin/node --max-old-space-size=256 server/dist/index.js
Restart=on-failure
RestartSec=5
MemoryMax=400M
NoNewPrivileges=yes
ProtectSystem=full
PrivateTmp=yes
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF
}

contenido_unit_backup() {
    cat <<EOF
# Insta Manager - copia diaria de la base de datos (la lanza el timer)
[Unit]
Description=Insta Manager - copia de seguridad de la base de datos
After=network-online.target

[Service]
Type=oneshot
User=$USUARIO
Group=$GRUPO
WorkingDirectory=$APP_DIR
EnvironmentFile=$APP_DIR/.env
Environment=BACKUP_DIR=$BACKUP_ROOT/insta-manager BACKUP_KEEP=7
ExecStart=/usr/bin/node server/dist/scripts/backup.js
EOF
}

contenido_timer_backup() {
    cat <<'EOF'
# Insta Manager - temporizador de la copia diaria (sustituye al crontab)
[Unit]
Description=Insta Manager - copia diaria de la base de datos

[Timer]
OnCalendar=*-*-* 03:30
Persistent=true

[Install]
WantedBy=timers.target
EOF
}

contenido_sudoers() {
    local sc="$1"
    cat <<EOF
# Insta Manager: permite a $USUARIO reiniciar/consultar SOLO este servicio sin contraseña.
# 'status' se excluye a propósito: abre un paginador (less) desde el que se podría obtener una shell de root.
# Gestionado por setup-servidor.sh. Quitar con --desinstalar.
$USUARIO ALL=(root) NOPASSWD: $sc restart insta-manager, $sc is-active insta-manager
EOF
}

# ----------------------------------------------------------------- utilidades
codigo_http() {
    curl -sk -o /dev/null -w '%{http_code}' --max-time 20 "$1" 2>/dev/null || true
}

recargar_nginx_o_restaurar() {
    # Valida y recarga. Si nginx -t falla, restaura $BACKUP y sale con error.
    if nginx -t >"$TMP/nginx-t.log" 2>&1; then
        ok "nginx -t correcto."
        systemctl reload nginx
        ok "nginx recargado."
        return 0
    fi
    error "nginx -t ha fallado con esta configuración:"
    sed 's/^/      /' "$TMP/nginx-t.log" >&2
    if [[ -n "$BACKUP" && -f "$BACKUP" ]]; then
        aviso "Restaurando la copia de seguridad: $BACKUP -> $VHOST"
        cp -p "$BACKUP" "$VHOST"
        if nginx -t >"$TMP/nginx-t2.log" 2>&1; then
            ok "Copia restaurada; nginx -t vuelve a pasar. NO se ha recargado nginx."
        else
            error "Incluso con la copia restaurada nginx -t falla (el problema ya existía antes):"
            sed 's/^/      /' "$TMP/nginx-t2.log" >&2
        fi
    fi
    exit 1
}

localizar_vhost() {
    # Archivos reales (sin duplicados) que mencionan el dominio en un server_name.
    local f real
    local -A vistos=()
    local candidatos=()
    for f in "$NGINX_DIR"/sites-enabled/* "$NGINX_DIR"/conf.d/*.conf; do
        [[ -e "$f" ]] || continue
        if grep -Eq "^[[:space:]]*server_name[^;#]*[[:space:]]${DOMINIO//./\\.}([[:space:];]|$)" "$f"; then
            real="$(readlink -f "$f")"
            if [[ -z "${vistos[$real]:-}" ]]; then
                vistos[$real]=1
                candidatos+=("$real")
            fi
        fi
    done
    if (( ${#candidatos[@]} != 1 )); then
        error "Esperaba exactamente 1 archivo de vhost con server_name $DOMINIO y he encontrado ${#candidatos[@]}."
        for f in "${candidatos[@]}"; do info "  - $f"; done
        return 1
    fi
    VHOST="${candidatos[0]}"
}

# Hace la copia del vhost en ~usuario/backup/nginx. Deja la ruta en $BACKUP.
copiar_vhost() {
    asegurar_dir "$BACKUP_ROOT" 700 "$USUARIO:$GRUPO" || true
    asegurar_dir "$BACKUP_DIR" 700 "$USUARIO:$GRUPO" || true
    BACKUP="$BACKUP_DIR/$(basename "$VHOST").$(date +%Y%m%d-%H%M%S)"
    cp -p "$VHOST" "$BACKUP"
    ok "Copia guardada en: $BACKUP"
}

# Escribe un archivo si no existe o es distinto (con diff y confirmación).
# Uso: escribir_archivo <destino> <nuevo> <modo> <descripción>   -> 0 si cambió algo
escribir_archivo() {
    local destino="$1" nuevo="$2" modo="$3" desc="$4"
    if [[ -f "$destino" ]] && cmp -s "$destino" "$nuevo"; then
        ok "$desc ya existe con el mismo contenido: ya estaba hecho."
        omitido "$desc ya correcto"
        return 1
    fi
    if [[ -f "$destino" ]]; then
        aviso "$desc existe pero es distinto. Diferencias (actual -> nuevo):"
        diff -u "$destino" "$nuevo" | sed 's/^/      /' || true
    else
        info "Se creará $destino ($desc)."
    fi
    if (( SIMULAR )); then
        aviso "Simulación: no se escribe $destino."
        omitido "Escribir $desc (simulación)"
        return 1
    fi
    if confirmar "Escribir $destino"; then
        mkdir -p "$(dirname "$destino")"
        install -m "$modo" "$nuevo" "$destino"
        ok "$desc escrito."
        hecho "$desc ($destino)"
        return 0
    fi
    omitido "Escribir $desc (rechazado)"
    return 1
}

resumen() {
    echo
    echo "${C_BOLD}================ RESUMEN ================${C_RESET}"
    if (( SIMULAR )); then echo "${C_AMAR}(Modo simulación: no se ha cambiado nada)${C_RESET}"; fi
    echo "Hecho:"
    if (( ${#HECHO[@]} )); then printf '  ✔ %s\n' "${HECHO[@]}"; else echo "  (nada)"; fi
    echo "Omitido / ya estaba hecho:"
    if (( ${#OMITIDO[@]} )); then printf '  - %s\n' "${OMITIDO[@]}"; else echo "  (nada)"; fi
    if [[ -n "$BACKUP" ]]; then echo "Copia de seguridad del vhost: $BACKUP"; fi
    echo
}

# ------------------------------------------------------------------ desinstalar
desinstalar() {
    TOTAL_PASOS=5
    paso 1 "Localizando el vhost de $DOMINIO…"
    localizar_vhost || fallo "No se puede localizar el vhost de forma inequívoca. No se toca nada."
    ok "Vhost: $VHOST"

    paso 2 "Quitando el include del vhost…"
    if vhost_tiene_include "$VHOST"; then
        quitar_include "$VHOST" >"$TMP/vhost.sin"
        info "Se va a quitar esta línea de $VHOST:"
        diff -u "$VHOST" "$TMP/vhost.sin" | sed 's/^/      /' || true
        if (( SIMULAR )); then
            aviso "Simulación: no se cambia nada."
            omitido "Quitar el include (simulación)"
        elif confirmar "Quitar el include del vhost"; then
            copiar_vhost
            cat "$TMP/vhost.sin" >"$VHOST"
            hecho "Include quitado de $VHOST"
        else
            omitido "Quitar el include (rechazado)"
        fi
    else
        ok "El vhost no tenía el include: ya estaba hecho."
        omitido "Include ya ausente"
    fi

    paso 3 "Quitando el snippet y recargando nginx…"
    if [[ -f "$SNIPPET" ]]; then
        if (( SIMULAR )); then
            aviso "Simulación: se borraría $SNIPPET"
        elif confirmar "Borrar $SNIPPET"; then
            rm -f "$SNIPPET"; hecho "Snippet borrado"
        else
            omitido "Borrar snippet (rechazado)"
        fi
    else
        ok "El snippet no existía: ya estaba hecho."
        omitido "Snippet ya ausente"
    fi
    if (( SIMULAR )); then
        aviso "Simulación: se ejecutaría nginx -t y systemctl reload nginx."
    elif (( ${#HECHO[@]} )); then
        recargar_nginx_o_restaurar
        hecho "nginx validado y recargado"
    else
        omitido "nginx no recargado (sin cambios)"
    fi

    paso 4 "Quitando servicio y timer de systemd…"
    local u hay=0
    for u in "$UNIT_TMR" "$UNIT_BKP" "$UNIT_APP"; do if [[ -f "$u" ]]; then hay=1; fi; done
    if (( ! hay )); then
        ok "No hay units de Insta Manager: ya estaba hecho."
        omitido "Units ya ausentes"
    elif (( SIMULAR )); then
        aviso "Simulación: se pararían/deshabilitarían el timer y el servicio y se borrarían sus units."
    elif confirmar "Parar, deshabilitar y borrar insta-manager (servicio y timer de copias)"; then
        systemctl disable --now insta-manager-backup.timer >/dev/null 2>&1 || true
        systemctl disable --now insta-manager.service >/dev/null 2>&1 || true
        systemctl stop insta-manager-backup.service >/dev/null 2>&1 || true
        rm -f "$UNIT_TMR" "$UNIT_BKP" "$UNIT_APP"
        systemctl daemon-reload
        ok "Units eliminadas y daemon-reload hecho."
        hecho "Servicio y timer de systemd eliminados"
    else
        omitido "Borrar units (rechazado)"
    fi

    paso 5 "Quitando el permiso sudo…"
    if [[ ! -f "$SUDOERS_FILE" ]]; then
        ok "No existe $SUDOERS_FILE: ya estaba hecho."
        omitido "Sudoers ya ausente"
    elif (( SIMULAR )); then
        aviso "Simulación: se borraría $SUDOERS_FILE"
    elif confirmar "Borrar $SUDOERS_FILE"; then
        rm -f "$SUDOERS_FILE"
        ok "Permiso sudo eliminado."
        hecho "Sudoers eliminado"
    else
        omitido "Borrar sudoers (rechazado)"
    fi
    info "NO se borran: $APP_DIR (app y datos), $BACKUP_ROOT (copias) ni ffmpeg."
    resumen
}

# ----------------------------------------------------------------- instalación
instalar() {
    # ---- 1
    paso 1 "Comprobando el sistema…"
    [[ -r /etc/os-release ]] || fallo "No existe /etc/os-release; no puedo identificar el sistema."
    # shellcheck disable=SC1091
    . /etc/os-release
    if [[ "${ID:-}" != "debian" && "${ID:-}" != "ubuntu" && "${ID_LIKE:-}" != *debian* ]]; then
        fallo "Sistema no soportado (${PRETTY_NAME:-desconocido}). Solo Debian/Ubuntu."
    fi
    ok "Sistema: ${PRETTY_NAME:-$ID}"
    ok "Usuario de la app: $USUARIO:$GRUPO"
    command -v nginx >/dev/null || fallo "nginx no está instalado."
    ok "nginx instalado: $(nginx -v 2>&1)"
    if [[ -x /usr/bin/node ]]; then ok "Node: $(/usr/bin/node --version)"
    else aviso "No existe /usr/bin/node: el servicio no arrancará hasta instalarlo."; fi
    localizar_vhost || fallo "No se encuentra el vhost de forma inequívoca. No he tocado nada."
    ok "Vhost real: $VHOST"

    # Se comprueba que hay un único server block 443 válido (sin escribir nada).
    local rc=0
    insertar_include "$DOMINIO" "$VHOST" >"$TMP/vhost.nuevo" 2>/dev/null || rc=$?
    if vhost_tiene_include "$VHOST"; then
        ok "El vhost ya contiene el include de Insta Manager."
    else
        case $rc in
            0) ok "Server block HTTPS (listen 443 + server_name $DOMINIO) localizado de forma inequívoca." ;;
            3) fallo "No hay ningún server block con 'listen 443' y 'server_name $DOMINIO' en $VHOST. No toco nada." ;;
            4) fallo "Llaves sin cerrar en $VHOST. No toco nada." ;;
            5) fallo "Hay más de un server block 443 con server_name $DOMINIO en $VHOST: ambiguo. No toco nada." ;;
            6) fallo "El server block 443 no tiene ninguna 'location' donde anclar el include. No toco nada." ;;
            *) fallo "Error inesperado analizando $VHOST (código $rc)." ;;
        esac
    fi

    # ¿Existe ya una location /insta ajena a este script?
    local ajenas
    ajenas="$(grep -RnE "location[[:space:]]+(=|\^~|~\*?)?[[:space:]]*/insta" "$NGINX_DIR" 2>/dev/null \
              | grep -vF "$SNIPPET" || true)"
    if [[ -n "$ajenas" ]]; then
        error "Ya existe una 'location /insta' que no es la de este script:"
        echo "      ${ajenas//$'\n'/$'\n      '}" >&2
        fallo "Me detengo para no entrar en conflicto. Revísala a mano."
    fi
    ok "No hay ninguna otra 'location /insta' en nginx."

    if command -v curl >/dev/null; then
        CODIGO_RAIZ_ANTES="$(codigo_http "https://$DOMINIO/")"
        ok "Código HTTP de la raíz ANTES de cambiar nada: ${CODIGO_RAIZ_ANTES:-sin respuesta} (referencia para el final)."
    else
        aviso "curl no está instalado: no podré comparar la raíz al final."
    fi

    # ---- 2
    paso 2 "Comprobando ffmpeg…"
    if dpkg -s ffmpeg >/dev/null 2>&1; then
        ok "ffmpeg ya estaba instalado: ya estaba hecho."
        omitido "ffmpeg ya instalado"
    else
        info "Falta ffmpeg. Lo necesita la app para procesar vídeo (ffprobe/ffmpeg)."
        info "Se ejecutará: apt-get update && apt-get install -y ffmpeg"
        if (( SIMULAR )); then
            aviso "Simulación: no se instala nada."
            omitido "Instalar ffmpeg (simulación)"
        elif confirmar "Instalar ffmpeg"; then
            apt-get update
            DEBIAN_FRONTEND=noninteractive apt-get install -y ffmpeg
            hecho "ffmpeg instalado"
        else
            omitido "Instalar ffmpeg (rechazado)"
        fi
    fi
    if command -v ffprobe >/dev/null; then ok "$(ffprobe -version | head -1)"; fi

    # ---- 3
    paso 3 "Snippet de nginx ($SNIPPET)…"
    contenido_snippet >"$TMP/snippet.nuevo"
    info "Contiene las locations /insta y /insta/ (proxy a 127.0.0.1:3002, subidas de hasta 300 MB)."
    escribir_archivo "$SNIPPET" "$TMP/snippet.nuevo" 644 "Snippet de nginx" || true

    # ---- 4
    paso 4 "Copia de seguridad del vhost…"
    local necesita_insercion=1
    if vhost_tiene_include "$VHOST"; then necesita_insercion=0; fi
    if (( ! necesita_insercion )); then
        ok "El vhost ya tenía el include: no hace falta copia ni cambios."
        omitido "Copia de seguridad (sin cambios)"
    elif (( SIMULAR )); then
        info "Se copiaría $VHOST a $BACKUP_DIR/$(basename "$VHOST").<fecha> (fuera de sites-enabled y de /etc/nginx)."
        omitido "Copia de seguridad (simulación)"
    else
        info "Se copiará $VHOST a $BACKUP_DIR/ (fuera de sites-enabled, porque nginx cargaría las copias)."
        if confirmar "Hacer la copia de seguridad"; then
            copiar_vhost
            hecho "Copia de seguridad: $BACKUP"
        else
            omitido "Copia de seguridad (rechazada); tampoco se modifica el vhost"
            necesita_insercion=0
        fi
    fi

    # ---- 5
    paso 5 "Insertando el include en el server block HTTPS…"
    if vhost_tiene_include "$VHOST"; then
        ok "El include ya estaba en el vhost: ya estaba hecho."
        omitido "Include ya presente"
    elif (( ! necesita_insercion )); then
        omitido "Insertar include (sin copia de seguridad)"
    else
        info "Se añadirá UNA línea justo antes de la primera 'location' del server block 443."
        info "Las demás locations, el bloque del puerto 80 y otros vhosts no se tocan."
        diff -u "$VHOST" "$TMP/vhost.nuevo" | sed 's/^/      /' || true
        if (( SIMULAR )); then
            aviso "Simulación: no se modifica el vhost."
            omitido "Insertar include (simulación)"
        elif confirmar "Aplicar este cambio al vhost"; then
            cat "$TMP/vhost.nuevo" >"$VHOST"   # conserva permisos y enlaces
            ok "Include insertado en $VHOST"
            hecho "Include insertado en $VHOST"
        else
            omitido "Insertar include (rechazado)"
        fi
    fi

    # ---- 6
    paso 6 "Validando y recargando nginx…"
    if (( SIMULAR )); then
        aviso "Simulación: se ejecutaría nginx -t y, si pasa, systemctl reload nginx."
    elif [[ -n "$BACKUP" || " ${HECHO[*]:-} " == *"Snippet"* ]]; then
        recargar_nginx_o_restaurar
        hecho "nginx validado y recargado"
    else
        ok "Sin cambios en nginx: no hace falta recargar."
        omitido "Recarga de nginx"
    fi

    # ---- 7
    paso 7 "Carpetas de la app y de las copias…"
    info "Se necesitan (propietario $USUARIO:$GRUPO):"
    info "  $APP_DIR (750)  - código de la app, como /var/www/hsj"
    info "  $APP_DIR/data (700)  - base de datos y archivos subidos"
    info "  $BACKUP_ROOT (700), $BACKUP_ROOT/insta-manager (700, copias diarias de la BD),"
    info "  $BACKUP_ROOT/nginx (700, copias del vhost)"
    local d m
    local pendientes=()
    for par in "$APP_DIR:750" "$APP_DIR/data:700" "$BACKUP_ROOT:700" "$BACKUP_ROOT/insta-manager:700" "$BACKUP_DIR:700"; do
        d="${par%:*}"; m="${par##*:}"
        if [[ -d "$d" && "$(stat -c '%U:%G %a' "$d")" == "$USUARIO:$GRUPO $m" ]]; then
            ok "$d ya estaba bien: ya estaba hecho."
        else
            pendientes+=("$d:$m")
        fi
    done
    if (( ${#pendientes[@]} == 0 )); then
        omitido "Carpetas ya correctas"
    elif (( SIMULAR )); then
        aviso "Simulación: se crearían/ajustarían ${#pendientes[@]} carpeta(s)."
        omitido "Carpetas (simulación)"
    elif confirmar "Crear/ajustar ${#pendientes[@]} carpeta(s)"; then
        for par in "${pendientes[@]}"; do
            d="${par%:*}"; m="${par##*:}"
            asegurar_dir "$d" "$m" "$USUARIO:$GRUPO" || true
            ok "$d ($m, $USUARIO:$GRUPO)"
        done
        hecho "Carpetas creadas/ajustadas (${#pendientes[@]})"
    else
        omitido "Carpetas (rechazado)"
    fi

    # ---- 8
    paso 8 "Servicio systemd de la app y copia diaria de la BD…"
    info "Servicio insta-manager: arranca la app como $USUARIO con límite de memoria (400M)."
    info "Timer insta-manager-backup: copia diaria de la BD a las 03:30 en $BACKUP_ROOT/insta-manager"
    info "(se conservan 7 copias). Sustituye a un crontab."
    contenido_unit_app >"$TMP/app.service"
    contenido_unit_backup >"$TMP/backup.service"
    contenido_timer_backup >"$TMP/backup.timer"
    local cambio=0
    escribir_archivo "$UNIT_APP" "$TMP/app.service" 644 "Unit insta-manager.service" && cambio=1
    escribir_archivo "$UNIT_BKP" "$TMP/backup.service" 644 "Unit insta-manager-backup.service" && cambio=1
    escribir_archivo "$UNIT_TMR" "$TMP/backup.timer" 644 "Unit insta-manager-backup.timer" && cambio=1
    if (( ! SIMULAR )); then
        if (( cambio )); then systemctl daemon-reload; ok "systemctl daemon-reload hecho."; fi
        if [[ -f "$UNIT_APP" ]]; then
            if systemctl is-enabled insta-manager >/dev/null 2>&1; then
                ok "insta-manager ya estaba habilitado (arranque al iniciar): ya estaba hecho."
                omitido "Servicio ya habilitado"
            elif confirmar "Habilitar insta-manager para que arranque con el sistema (sin arrancarlo)"; then
                systemctl enable insta-manager
                hecho "Servicio insta-manager habilitado"
            fi
            if [[ -f "$APP_DIR/server/dist/index.js" && -f "$APP_DIR/.env" ]]; then
                if systemctl is-active insta-manager >/dev/null 2>&1; then
                    ok "El servicio ya está en marcha."
                elif confirmar "La app ya está desplegada: arrancar insta-manager ahora"; then
                    systemctl start insta-manager
                    hecho "Servicio insta-manager arrancado"
                fi
            else
                info "El servicio NO se arranca: aún no existe $APP_DIR/server/dist/index.js (o falta .env)."
                info "Se arrancará en el primer despliegue (el despliegue lo reinicia)."
            fi
        fi
        if [[ -f "$UNIT_TMR" ]]; then
            if systemctl is-enabled insta-manager-backup.timer >/dev/null 2>&1 \
               && systemctl is-active insta-manager-backup.timer >/dev/null 2>&1; then
                ok "El timer de copias ya estaba activo: ya estaba hecho."
                omitido "Timer ya activo"
            elif confirmar "Activar el timer de copias diarias (enable --now)"; then
                systemctl enable --now insta-manager-backup.timer
                hecho "Timer insta-manager-backup activado"
            fi
        fi
    else
        aviso "Simulación: se haría daemon-reload, enable insta-manager (sin arrancar si falta server/dist/index.js) y enable --now del timer."
    fi

    # ---- 9
    paso 9 "Permiso sudo limitado para reiniciar la app…"
    info "Para que el despliegue (desde tu máquina, como $USUARIO) reinicie la app sin contraseña,"
    info "se crea $SUDOERS_FILE (0440) que permite a $USUARIO, SIN contraseña y SOLO, estos 2 comandos:"
    local sc
    sc="$(command -v systemctl || echo /usr/bin/systemctl)"
    info "  $sc restart insta-manager"
    info "  $sc is-active insta-manager"
    info "(Para ver el estado usa: systemctl status insta-manager, sin sudo.)"
    info "No da acceso root general ni permite tocar otros servicios. Se valida con visudo -cf antes de instalarlo."
    contenido_sudoers "$sc" >"$TMP/sudoers.nuevo"
    if [[ -f "$SUDOERS_FILE" ]] && cmp -s "$SUDOERS_FILE" "$TMP/sudoers.nuevo"; then
        ok "El permiso sudo ya estaba instalado: ya estaba hecho."
        omitido "Sudoers ya correcto"
    elif (( SIMULAR )); then
        aviso "Simulación: se validaría con visudo -cf y se instalaría $SUDOERS_FILE."
        sed 's/^/      /' "$TMP/sudoers.nuevo"
        omitido "Sudoers (simulación)"
    else
        sed 's/^/      /' "$TMP/sudoers.nuevo"
        if ! confirmar "Instalar el permiso sudo limitado (confirmación aparte)"; then
            omitido "Sudoers (rechazado)"
        elif visudo -cf "$TMP/sudoers.nuevo" >"$TMP/visudo.log" 2>&1; then
            install -m 0440 -o root -g root "$TMP/sudoers.nuevo" "$SUDOERS_FILE"
            ok "visudo -cf correcto; instalado $SUDOERS_FILE"
            hecho "Sudoers $SUDOERS_FILE"
        else
            error "visudo -cf ha rechazado el archivo; NO se instala:"
            sed 's/^/      /' "$TMP/visudo.log" >&2
            omitido "Sudoers (visudo lo rechazó)"
        fi
    fi

    # ---- 10
    paso 10 "Comprobación final…"
    if (( SIMULAR )); then
        aviso "Simulación: se comprobaría https://$DOMINIO/insta/ y https://$DOMINIO/ con curl."
    elif command -v curl >/dev/null; then
        local c_insta c_raiz
        c_insta="$(codigo_http "https://$DOMINIO/insta/")"
        c_raiz="$(codigo_http "https://$DOMINIO/")"
        info "https://$DOMINIO/insta/ -> ${c_insta:-sin respuesta}"
        info "https://$DOMINIO/       -> ${c_raiz:-sin respuesta} (antes: ${CODIGO_RAIZ_ANTES:-?})"
        if [[ "$c_insta" == "502" ]]; then
            ok "502 en /insta/ es NORMAL hasta que se despliegue la app (nada escucha aún en :3002)."
        elif [[ "$c_insta" == "404" ]]; then
            aviso "404 en /insta/: o la app ya responde 404, o el include no está activo. Revisa nginx."
        fi
        if [[ -n "$CODIGO_RAIZ_ANTES" && "$c_raiz" != "$CODIGO_RAIZ_ANTES" ]]; then
            aviso "La raíz respondía $CODIGO_RAIZ_ANTES y ahora responde ${c_raiz:-nada}."
            if [[ -n "$BACKUP" && -f "$BACKUP" ]] && confirmar "Restaurar la copia $BACKUP y recargar nginx"; then
                cp -p "$BACKUP" "$VHOST"
                nginx -t && systemctl reload nginx
                ok "Copia restaurada y nginx recargado."
                hecho "Vhost restaurado desde la copia (la raíz había cambiado)"
            else
                omitido "Restauración de la copia (no aplicada)"
            fi
        elif [[ -n "$CODIGO_RAIZ_ANTES" ]]; then
            ok "La raíz responde igual que antes ($c_raiz)."
        fi
    else
        aviso "curl no disponible: comprobación omitida."
    fi
    resumen
}

# ----------------------------------------------------------------------- main
main() {
    while (( $# )); do
        case "$1" in
            --simular) SIMULAR=1 ;;
            --si) SI=1 ;;
            --desinstalar) DESINSTALAR=1 ;;
            --usuario) shift; [[ $# -gt 0 ]] || fallo "--usuario necesita un nombre."; USUARIO="$1" ;;
            --ayuda|-h|--help) ayuda; exit 0 ;;
            *) error "Opción desconocida: $1"; ayuda; exit 2 ;;
        esac
        shift
    done

    if [[ $EUID -ne 0 ]]; then
        error "Este script necesita permisos de administrador."
        info "Ejecútalo así:  sudo bash setup-servidor.sh   (añade --simular para probar sin cambiar nada)"
        exit 1
    fi

    definir_usuario
    TMP="$(mktemp -d)"
    trap limpiar_tmp EXIT
    if (( SIMULAR )); then aviso "MODO SIMULACIÓN: no se cambiará nada."; fi

    if (( DESINSTALAR )); then desinstalar; else instalar; fi
}

# Solo ejecuta main si se lanza directamente (permite "source" desde los tests).
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
