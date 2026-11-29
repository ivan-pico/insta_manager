# Changelog

## v0.1.0 — 2026-11-29

Primera versión: publicar y programar contenido en Instagram.

### Añadido
- Login de administrador con sesión por cookie, CSRF y límite de intentos.
- Cuentas de Instagram (varias) con secretos cifrados (AES-256-GCM), modos *Instagram Login* y *Facebook / Unified Login*, verificación de conexión, cuota de publicación y renovación automática del token.
- Publicación de imagen, carrusel, reel y story mediante la Graph API (v27.0), con texto alternativo y colaboradores.
- Subida de medios con validación, conversión a JPEG y URL pública para Instagram.
- Programador con bloqueo contra doble publicación, reintentos y recuperación tras reinicio.
- Interfaz en español: panel, editor con vista previa, calendario (arrastrar para reprogramar), lista de publicaciones, cuentas y ajustes.
- Docker, CI en GitHub Actions y documentación: configuración de Instagram, despliegue, API y QA.
- Pruebas: 103 de servidor, 53 de web y 56 E2E con Playwright contra un simulador de la Graph API.

### Limitaciones conocidas
- No probado aún contra la API real de Instagram (ver plan manual en docs/QA.md).
- El límite de login cuenta también los accesos correctos (5 cada 15 min por IP).
- El límite diario de Instagram (código 9 / 2207042) deja la publicación en error sin reintento automático.
- Tras un error transitorio en «Publicar ahora» la publicación aparece como «Programada» sin fecha hasta el reintento.
