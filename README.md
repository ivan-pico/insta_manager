# Insta Manager

Aplicación web para gestionar cuentas de Instagram. Primera fase: **publicar y programar contenido** (imágenes, carruseles, reels y stories) a través de la API oficial de Instagram.

## Estructura
- `server/` — API (Node 22, TypeScript, Fastify, SQLite) y programador de publicaciones.
- `web/` — interfaz (React + Vite + TypeScript).
- `e2e/` — pruebas end-to-end (Playwright) contra el servidor real y un simulador de la Graph API (`npm run build && npm run e2e`).
- `deploy/` — scripts y plantillas de despliegue (servicio systemd, nginx, `deploy.sh`).
- `docs/` — documentación: contrato de API, guía de configuración de la cuenta de Instagram, plan de QA y despliegue.

## Documentación
- [Contrato de la API interna](docs/API.md)
- [Configurar la cuenta de Instagram](docs/CONFIGURACION_INSTAGRAM.md)
- [Despliegue](docs/DESPLIEGUE.md) (VPS sin Docker con systemd + nginx, bajo subruta; o Docker)
- [Agente IA: diseño propuesto](docs/AGENTE_IA.md) (solo interfaz por ahora)
- [QA: estrategia de pruebas y plan manual](docs/QA.md)

## Estado
En desarrollo (v0.3.0). Seguimiento de tareas en ClickUp → carpeta *Insta Manager*.
