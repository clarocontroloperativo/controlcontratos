'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { ALLOWED_ORIGINS, FIRESTORE_DATABASE_ID } = require('./config');
const { getJwtSecret } = require('./db');
const { ensureInitialSeed } = require('./seedData');
const { getClientStats } = require('./sse');

const authRoutes = require('./routes/auth');
const contractsRoutes = require('./routes/contracts');
const advisorsRoutes = require('./routes/advisors');
const auditRoutes = require('./routes/audit');
const eventsRoutes = require('./routes/events');

const app = express();
app.set('trust proxy', 1);

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  })
);

app.use(
  cors({
    origin(origin, callback) {
      // Permite solicitudes sin Origin (curl, health checks, apps nativas) o desde orígenes autorizados
      if (!origin || ALLOWED_ORIGINS.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`Origen CORS no permitido: ${origin}`));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: false
  })
);

app.use(express.json({ limit: '1mb' }));

// Asegura inicialización única de clave JWT y datos semilla en la primera solicitud
let bootstrapPromise = null;
function ensureBootstrapped() {
  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      await getJwtSecret();
      const res = await ensureInitialSeed();
      if (res.seeded) {
        console.log(`[bootstrap] Base inicializada: ${res.usersCount} usuarios, ${res.contractsCount} contratos.`);
      }
    })().catch((err) => {
      bootstrapPromise = null;
      throw err;
    });
  }
  return bootstrapPromise;
}

app.get('/health', (req, res) => {
  res.json({
    ok: true,
    service: 'controlcontratos-api',
    database: FIRESTORE_DATABASE_ID,
    sse: getClientStats(),
    ts: Date.now()
  });
});

app.use(async (req, res, next) => {
  try {
    await ensureBootstrapped();
    next();
  } catch (err) {
    console.error('[bootstrap] error:', err);
    res.status(503).json({ error: 'Servicio inicializando conexión con Firestore. Intenta nuevamente.' });
  }
});

app.use('/auth', authRoutes);
app.use('/contracts', contractsRoutes);
app.use('/advisors', advisorsRoutes);
app.use('/audit', auditRoutes);
app.use('/events', eventsRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada.' });
});

app.use((err, req, res, _next) => {
  if (err && /CORS/i.test(err.message || '')) {
    return res.status(403).json({ error: err.message });
  }
  console.error('[unhandled error]:', err);
  return res.status(500).json({ error: 'Error interno del servidor.' });
});

const PORT = Number(process.env.PORT) || 8080;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`[controlcontratos-api] Escuchando en puerto ${PORT} (DB: ${FIRESTORE_DATABASE_ID})`);
  ensureBootstrapped().catch((err) => {
    console.error('[startup bootstrap warning]:', err.message || err);
  });
});
