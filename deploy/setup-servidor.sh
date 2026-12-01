#!/usr/bin/env bash
# ============================================================================
# setup-servidor.sh - Prepara el servidor para desplegar "Insta Manager"
#
# Uso:   sudo bash setup-servidor.sh [--simular] [--si] [--usuario NOMBRE]
#        sudo bash setup-servidor.sh --desinstalar
#        bash setup-servidor.sh --ayuda
#
# Qué hace (resumen; el script lo va explicando mientras se ejecuta):
#   1. Comprueba el sistema, nginx y localiza el vhost de vls18743.dinaserver.com
#   2. Instala ffmpeg si falta
#   3. Crea /etc/nginx/snippets/insta-manager.conf (location /insta/ -> 127.0.0.1:3002)
#   4. Hace copia de seguridad del vhost
#   5. Inserta UNA línea "include" en el server block HTTPS correcto
#   6. Valida con nginx -t (si falla, restaura la copia) y recarga nginx
#   7. Activa "linger" para el usuario de la app (pm2 sobrevive al cierre de sesión)
#   8. Crea /home/<usuario>/apps/insta-manager
#   9. Comprobación final con curl
# ============================================================================
set -euo pipefail

# ---------------------------------------------------------------- constantes
DOMINIO="vls18743.dinaserver.com"
NGINX_DIR="${NGINX_DIR:-/etc/nginx}"
SNIPPET="$NGINX_DIR/snippets/insta-manager.conf"
INCLUDE_REL="snippets/insta-manager.conf"
MARCADOR="# insta-manager"
LINEA_INCLUDE="include $INCLUDE_REL; $MARCADOR (no editar a mano; quitar con --desinstalar)"
BACKUP_DIR="$NGINX_DIR/insta-manager-backups"
TOTAL_PASOS=9

SIMULAR=0
SI=0
DESINSTALAR=0
USUARIO="${SUDO_USER:-}"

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

Prepara nginx, ffmpeg y las carpetas necesarias para desplegar Insta Manager
en https://$DOMINIO/insta/ (la app escuchará en 127.0.0.1:3002).

Opciones:
  --simular        Muestra lo que haría (incluido el diff del vhost) sin cambiar nada.
  --si             No pide confirmación antes de cada cambio.
  --usuario NOMBRE Usuario propietario de la app (por defecto, el de sudo).
  --desinstalar    Quita el include y el snippet de nginx (nginx -t + reload).
                   No desinstala ffmpeg ni borra la carpeta de la app.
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
    TOTAL_PASOS=3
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
            mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
            BACKUP="$BACKUP_DIR/$(basename "$VHOST").$(date +%Y%m%d-%H%M%S)"
            cp -p "$VHOST" "$BACKUP"
            ok "Copia de seguridad: $BACKUP"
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
    info "ffmpeg y /home/<usuario>/apps/insta-manager NO se tocan."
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
    command -v nginx >/dev/null || fallo "nginx no está instalado."
    ok "nginx instalado: $(nginx -v 2>&1)"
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
    ajenas="$(grep -RnE "location[[:space:]]+(=|\^~|~\*?)?[[:space:]]*/insta" "$NGINX_DIR" \
              --exclude-dir="$(basename "$BACKUP_DIR")" 2>/dev/null | grep -vF "$SNIPPET" || true)"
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
    if [[ -f "$SNIPPET" ]] && cmp -s "$SNIPPET" "$TMP/snippet.nuevo"; then
        ok "El snippet ya existe con el mismo contenido: ya estaba hecho."
        omitido "Snippet ya correcto"
    else
        if [[ -f "$SNIPPET" ]]; then
            aviso "El snippet existe pero es distinto. Diferencias (actual -> nuevo):"
            diff -u "$SNIPPET" "$TMP/snippet.nuevo" | sed 's/^/      /' || true
        else
            info "Se creará $SNIPPET con las locations /insta y /insta/ (proxy a 127.0.0.1:3002)."
        fi
        if (( SIMULAR )); then
            aviso "Simulación: no se escribe el snippet."
            omitido "Escribir snippet (simulación)"
        elif confirmar "Escribir el snippet"; then
            mkdir -p "$NGINX_DIR/snippets"
            install -m 644 "$TMP/snippet.nuevo" "$SNIPPET"
            ok "Snippet escrito."
            hecho "Snippet $SNIPPET"
        else
            omitido "Escribir snippet (rechazado)"
        fi
    fi

    # ---- 4
    paso 4 "Copia de seguridad del vhost…"
    local necesita_insercion=1
    if vhost_tiene_include "$VHOST"; then necesita_insercion=0; fi
    if (( ! necesita_insercion )); then
        ok "El vhost ya tenía el include: no hace falta copia ni cambios."
        omitido "Copia de seguridad (sin cambios)"
    elif (( SIMULAR )); then
        info "Se copiaría $VHOST a $BACKUP_DIR/$(basename "$VHOST").<fecha> (fuera de sites-enabled)."
        omitido "Copia de seguridad (simulación)"
    else
        info "Se copiará $VHOST a $BACKUP_DIR/ (fuera de sites-enabled, porque nginx cargaría las copias)."
        if confirmar "Hacer la copia de seguridad"; then
            mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
            BACKUP="$BACKUP_DIR/$(basename "$VHOST").$(date +%Y%m%d-%H%M%S)"
            cp -p "$VHOST" "$BACKUP"
            ok "Copia guardada en: $BACKUP"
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
    paso 7 "Linger del usuario de la app…"
    if [[ -z "$USUARIO" || "$USUARIO" == "root" ]] || ! id "$USUARIO" >/dev/null 2>&1; then
        aviso "No he podido determinar un usuario válido (SUDO_USER='${SUDO_USER:-}'). Usa --usuario NOMBRE."
        omitido "Linger y carpeta de la app (sin usuario)"
        USUARIO=""
    else
        info "Usuario de la app: $USUARIO"
        info "loginctl enable-linger permite que los procesos del usuario (pm2) sigan"
        info "vivos al cerrar la sesión SSH y arranquen al reiniciar el servidor."
        if loginctl show-user "$USUARIO" -p Linger 2>/dev/null | grep -q 'Linger=yes' \
           || [[ -f "/var/lib/systemd/linger/$USUARIO" ]]; then
            ok "Linger ya estaba activado: ya estaba hecho."
            omitido "Linger ya activo"
        elif (( SIMULAR )); then
            aviso "Simulación: se ejecutaría loginctl enable-linger $USUARIO"
            omitido "Linger (simulación)"
        elif confirmar "Activar linger para $USUARIO"; then
            loginctl enable-linger "$USUARIO"
            ok "Linger activado."
            hecho "Linger activado para $USUARIO"
        else
            omitido "Linger (rechazado)"
        fi
    fi

    # ---- 8
    paso 8 "Carpeta de la app…"
    if [[ -z "$USUARIO" ]]; then
        aviso "Omitido: sin usuario válido."
        omitido "Carpeta de la app (sin usuario)"
    else
        local carpeta="/home/$USUARIO/apps/insta-manager"
        if [[ -d "$carpeta" ]]; then
            ok "$carpeta ya existe: ya estaba hecho."
            omitido "Carpeta de la app ya existente"
        elif (( SIMULAR )); then
            aviso "Simulación: se crearía $carpeta con propietario $USUARIO."
            omitido "Carpeta de la app (simulación)"
        else
            info "Se creará $carpeta (destino del rsync) con propietario $USUARIO."
            if confirmar "Crear la carpeta"; then
                install -d -o "$USUARIO" -g "$(id -gn "$USUARIO")" "/home/$USUARIO/apps" "$carpeta"
                ok "Carpeta creada."
                hecho "Carpeta $carpeta"
            else
                omitido "Carpeta de la app (rechazada)"
            fi
        fi
    fi

    # ---- 9
    paso 9 "Comprobación final…"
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

    TMP="$(mktemp -d)"
    trap limpiar_tmp EXIT
    if (( SIMULAR )); then aviso "MODO SIMULACIÓN: no se cambiará nada."; fi

    if (( DESINSTALAR )); then desinstalar; else instalar; fi
}

# Solo ejecuta main si se lanza directamente (permite "source" desde los tests).
if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    main "$@"
fi
