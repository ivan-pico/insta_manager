#!/usr/bin/env bash
# Pruebas locales de la inserción del include en configuraciones nginx de ejemplo.
# No toca nada fuera de un directorio temporal. Uso: bash deploy/server-setup/test-insercion.sh
set -euo pipefail

AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=../setup-servidor.sh
source "$AQUI/../setup-servidor.sh"

T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
FALLOS=0
pasa() { echo "  OK   $1"; }
falla() { echo "  FALLO $1"; FALLOS=$((FALLOS + 1)); }

# --- 1. Imita la estructura real de /etc/nginx/sites-available/hsj (sin secretos)
cat >"$T/real.conf" <<'EOF'
server {
    server_name vls18743.dinaserver.com;
    root /var/www/hsj/app;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    include /etc/nginx/snippets/hsj-admin-guard.conf;
    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_set_header Host $host;
    }

    location /media/ {
        alias /var/www/hsj/data/media/;
    }

    listen [::]:443 ssl; # managed by Certbot
    listen 443 ssl; # managed by Certbot
    ssl_certificate /etc/letsencrypt/live/vls18743.dinaserver.com/fullchain.pem; # managed by Certbot
    include /etc/letsencrypt/options-ssl-nginx.conf; # managed by Certbot
}
server {
    if ($host = vls18743.dinaserver.com) {
        return 301 https://$host$request_uri;
    } # managed by Certbot

    listen 80;
    listen [::]:80;
    server_name vls18743.dinaserver.com;
    return 404; # managed by Certbot
}
EOF

# --- 2. Otro vhost antes (mismo archivo), listen primero, tabuladores, comentarios con llaves/location
cat >"$T/otro.conf" <<'EOF'
# location { comentario con llaves } que no debe contar
server {
	listen 443 ssl;
	server_name viajarconcamper.com;
	location / { try_files $uri /index.html; }
}
server {
	listen 443 ssl http2;
	# location /falsa {
	server_name otra.com vls18743.dinaserver.com;
	location /a/ { return 200; }
	location /b/ { return 200; }
}
EOF

# --- 3. Solo puerto 80 con ese nombre: debe fallar (código 3)
cat >"$T/solo80.conf" <<'EOF'
server {
    listen 80;
    server_name vls18743.dinaserver.com;
    location / { return 404; }
}
EOF

# --- 4. Dos bloques 443 con el mismo nombre: ambiguo (código 5)
cat >"$T/doble.conf" <<'EOF'
server {
    listen 443 ssl;
    server_name vls18743.dinaserver.com;
    location / { return 200; }
}
server {
    listen 443 ssl;
    server_name vls18743.dinaserver.com;
    location / { return 200; }
}
EOF

# --- 5. Nombre parecido (no exacto): no debe coincidir (código 3)
cat >"$T/parecido.conf" <<'EOF'
server {
    listen 443 ssl;
    server_name xvls18743.dinaserver.com.evil.net;
    location / { return 200; }
}
EOF

# --- 6. Sin location en el bloque (código 6)
cat >"$T/sinloc.conf" <<'EOF'
server {
    listen 443 ssl;
    server_name vls18743.dinaserver.com;
    return 200;
}
EOF

esperar_ok() { # nombre archivo
    local f="$T/$2" out="$T/$2.out" rc=0
    insertar_include "$DOMINIO" "$f" >"$out" || rc=$?
    if (( rc != 0 )); then falla "$1: código $rc (esperaba 0)"; return; fi
    local anadidas quitadas
    anadidas="$(diff "$f" "$out" | grep -c '^>' || true)"
    quitadas="$(diff "$f" "$out" | grep -c '^<' || true)"
    if [[ "$anadidas" == 1 && "$quitadas" == 0 ]]; then pasa "$1: una sola línea añadida, nada quitado"
    else falla "$1: anadidas=$anadidas quitadas=$quitadas"; fi
    # La línea insertada debe ir justo antes de una location y dentro del bloque correcto
    local n sig
    n="$(grep -nF "$MARCADOR" "$out" | cut -d: -f1)"
    sig="$(sed -n "$((n + 1))p" "$out")"
    if [[ "$sig" =~ ^[[:space:]]*location ]]; then pasa "$1: el include precede a una location"
    else falla "$1: la línea siguiente no es una location: $sig"; fi
    # Idempotencia del desinstalado: quitar_include devuelve el original
    quitar_include "$out" >"$T/$2.rev"
    if cmp -s "$f" "$T/$2.rev"; then pasa "$1: quitar_include restaura el original exacto"
    else falla "$1: quitar_include no restaura el original"; fi
}

esperar_rc() { # nombre archivo código
    local rc=0
    insertar_include "$DOMINIO" "$T/$2" >/dev/null || rc=$?
    if [[ "$rc" == "$3" ]]; then pasa "$1: código $rc como se esperaba"
    else falla "$1: código $rc (esperaba $3)"; fi
}

echo "== Casos que deben insertar =="
esperar_ok "real (estructura hsj)" real.conf
esperar_ok "otro (tabs, comentarios, 2 vhosts)" otro.conf

# En 'real' la línea debe ir en el bloque 443 (antes de 'location / {'), no en el de 80
n_inc="$(grep -nF "$MARCADOR" "$T/real.conf.out" | cut -d: -f1)"
n_loc="$(grep -n 'location / {' "$T/real.conf.out" | head -1 | cut -d: -f1)"
n_80="$(grep -n 'listen 80;' "$T/real.conf.out" | cut -d: -f1)"
if (( n_inc == n_loc - 1 && n_inc < n_80 )); then pasa "real: include en el bloque 443, justo antes de 'location /'"
else falla "real: posición incorrecta (inc=$n_inc loc=$n_loc l80=$n_80)"; fi
if [[ "$(grep -c "$MARCADOR" "$T/real.conf.out")" == 1 ]]; then pasa "real: exactamente un include"; else falla "real: include duplicado"; fi

# En 'otro' debe ir en el segundo bloque (el de otra.com + dominio), no en el de viajarconcamper
n_inc="$(grep -nF "$MARCADOR" "$T/otro.conf.out" | cut -d: -f1)"
n_via="$(grep -n 'viajarconcamper' "$T/otro.conf.out" | cut -d: -f1)"
if (( n_inc > n_via + 2 )); then pasa "otro: no toca el vhost de viajarconcamper"; else falla "otro: lugar incorrecto"; fi

echo "== Casos que deben detenerse sin tocar nada =="
esperar_rc "solo puerto 80" solo80.conf 3
esperar_rc "dos bloques 443" doble.conf 5
esperar_rc "nombre parecido" parecido.conf 3
esperar_rc "sin location" sinloc.conf 6

echo "== Idempotencia: la detección del include =="
if vhost_tiene_include "$T/real.conf.out" && ! vhost_tiene_include "$T/real.conf"; then pasa "vhost_tiene_include distingue antes/después"
else falla "vhost_tiene_include"; fi

echo "== Snippet =="
contenido_snippet >"$T/snip"
for pat in 'location = /insta {' 'return 301 /insta/;' 'location /insta/ {' 'proxy_pass http://127.0.0.1:3002;' \
           'client_max_body_size 300m;' 'proxy_request_buffering off;' 'proxy_read_timeout 300s;' 'X-Forwarded-Host'; do
    if grep -qF "$pat" "$T/snip"; then pasa "snippet contiene: $pat"; else falla "snippet sin: $pat"; fi
done
if grep -E 'proxy_pass[^;]*3002/' "$T/snip" >/dev/null; then falla "proxy_pass lleva URI (perdería /insta)"; else pasa "proxy_pass sin URI"; fi

# Si hay nginx local, valida la sintaxis del snippet dentro de un server de prueba
if command -v nginx >/dev/null 2>&1; then
    {
        echo "events {} http { server { listen 127.0.0.1:18080; include $T/snip; } }"
    } >"$T/nginx.conf"
    if nginx -t -c "$T/nginx.conf" -p "$T" >/dev/null 2>&1; then pasa "nginx -t acepta el snippet"
    else falla "nginx -t rechaza el snippet"; fi
else
    echo "  (nginx no está instalado localmente: sin prueba nginx -t del snippet)"
fi

echo "== Units de systemd y sudoers =="
USUARIO=ivan; GRUPO=ivan; APP_DIR=/var/www/insta-manager; BACKUP_ROOT=/home/ivan/backup
contenido_unit_app >"$T/app.service"
for pat in 'User=ivan' 'WorkingDirectory=/var/www/insta-manager' 'EnvironmentFile=/var/www/insta-manager/.env' \
           'ExecStart=/usr/bin/node --max-old-space-size=256 server/dist/index.js' 'Restart=on-failure' \
           'RestartSec=5' 'MemoryMax=400M' 'NoNewPrivileges=yes' 'ProtectSystem=full' 'PrivateTmp=yes' \
           'After=network-online.target' 'Description=Insta Manager'; do
    if grep -qxF "$pat" "$T/app.service"; then pasa "service contiene: $pat"; else falla "service sin: $pat"; fi
done
contenido_unit_backup >"$T/b.service"; contenido_timer_backup >"$T/b.timer"
grep -qF 'BACKUP_DIR=/home/ivan/backup/insta-manager BACKUP_KEEP=7' "$T/b.service" && pasa "backup.service: variables" || falla "backup.service: variables"
grep -qx 'Type=oneshot' "$T/b.service" && pasa "backup.service: oneshot" || falla "backup.service: oneshot"
grep -qxF 'OnCalendar=*-*-* 03:30' "$T/b.timer" && grep -qx 'Persistent=true' "$T/b.timer" && pasa "timer: 03:30 persistente" || falla "timer"
contenido_sudoers /usr/bin/systemctl >"$T/sudoers"
if [[ "$(grep -c NOPASSWD "$T/sudoers")" == 1 ]] && ! grep -q 'NOPASSWD: ALL' "$T/sudoers"; then pasa "sudoers: una sola regla, sin ALL"; else falla "sudoers: regla"; fi
VISUDO="$(command -v visudo || ls /usr/sbin/visudo 2>/dev/null || true)"
if [[ -n "$VISUDO" ]]; then
    if "$VISUDO" -cf "$T/sudoers" >/dev/null 2>&1; then pasa "visudo -cf acepta el sudoers"; else falla "visudo -cf rechaza el sudoers"; fi
else echo "  (visudo no disponible)"; fi

echo
if (( FALLOS )); then echo "RESULTADO: $FALLOS fallo(s)"; exit 1; fi
echo "RESULTADO: todo correcto"
