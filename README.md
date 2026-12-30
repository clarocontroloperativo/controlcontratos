# Contratos Claro

Sistema gratuito y en tiempo real para control de entrega y regularización de contratos con **App PWA / Android para Asesores** y **Panel de Super Usuario**.

## Arquitectura 100% gratuita

- **Frontend (GitHub Pages)**: carpeta [`frontend/`](frontend/) publicada en `https://clarocontroloperativo.github.io/controlcontratos/`
  - App del Asesor (PWA instalable, solo clic, sin edición, con Deshacer y Alargar fecha +1 a +4 días máx. 2): `index.html`
  - Panel del Super Usuario (CRUD completo, importar/exportar CSV, regularizaciones, asesores y auditoría): `admin.html`
  - App Android nativa (`Contratos Claro v1.4.0`, carpeta [`android/`](android/)): descarga directa en `https://clarocontroloperativo.github.io/controlcontratos/downloads/ContratosClaro-v1.4.0.apk`
- **Backend API 24/7 (Google Cloud Run)**: carpeta [`backend/`](backend/) — Node.js 22 + Express
- **Base de datos persistente (Google Sheets privado en Google Drive)**: hoja `ControlContratos — Base de Datos` con pestañas `contracts`, `users`, `audit` y `_system`, compartida exclusivamente con la cuenta de servicio del backend (sin acceso público).
- **Sincronización y alertas en vivo (100% gratis)**:
  - Server-Sent Events (`GET /events`) con tickets de corta duración (`POST /auth/sse-token`) cuando la app está abierta.
  - Canal push gratuito vía `ntfy.sh` con tópicos privados HMAC-SHA256 por usuario + servicio nativo Android (`BackgroundPushService` + `BootReceiver` + `JobScheduler`) para entregar alertas al instante incluso con la app cerrada.
- **Seguridad y Login**: autenticación propia con contraseñas cifradas con `bcryptjs` y sesiones `JWT` por rol (`advisor` / `super`)
