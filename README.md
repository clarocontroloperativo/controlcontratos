# ControlContratos

Sistema en tiempo real para control de entrega y regularización de contratos con **App PWA para Asesores** y **Panel de Super Usuario**.

## Arquitectura

- **Frontend (GitHub Pages)**: carpeta [`frontend/`](frontend/) publicada en `https://clarocontroloperativo.github.io/controlcontratos/`
  - App del Asesor (PWA instalable, solo clic, sin edición, con Deshacer y Alargar fecha +1 a +4 días máx. 2): `index.html`
  - Panel del Super Usuario (CRUD completo, importar/exportar CSV, regularizaciones, asesores y auditoría): `admin.html`
- **Backend API 24/7 (Google Cloud Run)**: carpeta [`backend/`](backend/) — Node.js 22 + Express
- **Base de datos (Google Cloud Firestore)**: base nombrada `controlcontratos-db` con reglas de acceso directo cerradas (`firestore.rules`)
- **Sincronización en vivo**: Server-Sent Events (`GET /events`) con tickets de corta duración (`POST /auth/sse-token`)
- **Seguridad y Login**: autenticación propia con contraseñas cifradas con `bcryptjs` y sesiones `JWT` por rol (`advisor` / `super`)

## Despliegue del backend (Cloud Run)

```bash
cd backend
npm install
CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF gcloud alpha run deploy controlcontratos-api \
  --project="effortless-tape-ltpdm" \
  --source . --no-build --base-image=nodejs22 --run-upload \
  --region=us-west2 --allow-unauthenticated \
  --max=1 --no-cpu-boost \
  --set-env-vars="FIRESTORE_DATABASE_ID=controlcontratos-db,GCP_PROJECT_ID=effortless-tape-ltpdm,CORS_ORIGINS=https://clarocontroloperativo.github.io" \
  --labels=managed-by=antigravity --quiet
```
