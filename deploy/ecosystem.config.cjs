// Configuración de pm2 para Insta Manager (VPS pequeño, sin Docker).
//
// Uso (desde el directorio de la aplicación en el servidor):
//   pm2 startOrReload deploy/ecosystem.config.cjs --update-env
//   pm2 save
//
// La aplicación lee sus ajustes de `.env` (en el directorio de la aplicación). Aquí solo se fija
// lo imprescindible. Rutas relativas a la raíz de la aplicación (un nivel por encima de deploy/).
const path = require('node:path');

const root = path.resolve(__dirname, '..');

module.exports = {
  apps: [
    {
      name: 'insta-manager',
      cwd: root,
      script: 'server/dist/index.js',
      // Equivale a: node --max-old-space-size=256 server/dist/index.js
      node_args: '--max-old-space-size=256',
      exec_mode: 'fork', // una sola instancia: el programador de publicaciones debe ser único
      instances: 1,
      autorestart: true,
      // Reinicia si el proceso supera ~350 MB (el servidor tiene ~620 MB libres compartidos con otras webs).
      max_memory_restart: '350M',
      // Espera a que cierre bien (el servidor cierra el programador con SIGTERM).
      kill_timeout: 10000,
      min_uptime: '15s',
      max_restarts: 10,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
      },
      // Logs en <app>/logs. Rotación: instala una vez `pm2 install pm2-logrotate`
      // (ver docs/DESPLIEGUE.md) o usa la que ya tengas para otras apps.
      out_file: path.join(root, 'logs', 'out.log'),
      error_file: path.join(root, 'logs', 'error.log'),
      merge_logs: true,
      time: true,
    },
  ],
};
