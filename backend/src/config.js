'use strict';

const MAX_EXTENSIONS = 2;

const NOT_DELIVERED_REASONS = [
  'Falta firma / huella',
  'Falta copia DNI',
  'Cliente ausente',
  'Pendiente de recojo'
];

const DELIVERY_CHANNELS = [
  'Mesa de Partes / Oficina',
  'Entregado al Supervisor'
];

const ZONES = [
  'Lima Norte',
  'Lima Centro',
  'Lima Sur',
  'Callao',
  'Provincias'
];

const ALLOWED_EXTEND_DAYS = [1, 2, 3, 4];

const DEFAULT_TEMP_PASSWORD = process.env.DEFAULT_ADVISOR_TEMP_PASSWORD || 'Claro2026*';

const FIRESTORE_DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || 'controlcontratos-db';
const GCP_PROJECT_ID = process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || undefined;

const ALLOWED_ORIGINS = (
  process.env.CORS_ORIGINS ||
  'https://clarocontroloperativo.github.io,http://localhost:3000,http://localhost:5173,http://localhost:8080,http://127.0.0.1:8080'
)
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const TIMEZONE = 'America/Lima';

function getTodayIso() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year').value;
  const m = parts.find((p) => p.type === 'month').value;
  const d = parts.find((p) => p.type === 'day').value;
  return `${y}-${m}-${d}`;
}

function getNowTimeStr() {
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(new Date());
}

function isValidIsoDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function addDaysIso(iso, days) {
  const base = isValidIsoDate(iso) ? iso : getTodayIso();
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Number(days));
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

function formatShortDate(iso) {
  if (!isValidIsoDate(iso)) return '—';
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const days = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  return `${days[dt.getUTCDay()]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

function sanitizeUser(user) {
  if (!user) return null;
  const { passwordHash, ...safe } = user;
  return safe;
}

module.exports = {
  MAX_EXTENSIONS,
  NOT_DELIVERED_REASONS,
  DELIVERY_CHANNELS,
  ZONES,
  ALLOWED_EXTEND_DAYS,
  DEFAULT_TEMP_PASSWORD,
  FIRESTORE_DATABASE_ID,
  GCP_PROJECT_ID,
  ALLOWED_ORIGINS,
  TIMEZONE,
  getTodayIso,
  getNowTimeStr,
  isValidIsoDate,
  addDaysIso,
  formatShortDate,
  sanitizeUser
};
