'use strict';

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { ALLOWED_ORIGINS, SPREADSHEET_ID } = require('./config');
const db = require('./db');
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

app.get('/health', (req, res) => {
  res.json({
    ok: true,
    service: 'controlcontratos-api',
    storage: 'google-sheets',
    configured: Boolean(SPREADSHEET_ID),
    loaded: db.isLoaded(),
    sse: getClientStats(),
    ts: Date.now()
  });
});

app.use(async (req, res, next) => {
  try {
    await db.ensureLoaded();
    next();
  } catch (err) {
    console.error('[sheets-db bootstrap error]:', err && err.stack ? err.stack : err);
    res.status(503).json({ error: 'Error conectando con la base de datos. Intenta nuevamente.' });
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
  console.log(`[controlcontratos-api] Escuchando en puerto ${PORT} (Google Sheets DB)`);
});
