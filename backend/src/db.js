'use strict';

const crypto = require('node:crypto');
const { SPREADSHEET_ID, getNowTimeStr } = require('./config');
const { buildSeedDocuments } = require('./seedData');

const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const METADATA_TOKEN_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token?scopes=https://www.googleapis.com/auth/spreadsheets';

const HEADERS = {
  contracts: [
    'id', 'advisorId', 'clientName', 'dni', 'plan', 'dueDate', 'urgent',
    'status', 'channel', 'reason', 'nextDate', 'extensions', 'updatedAt',
    'prevSnapshot', 'createdAtMs', 'updatedAtMs'
  ],
  users: [
    'id', 'username', 'name', 'dni', 'role', 'zone', 'supervisor',
    'phone', 'active', 'passwordHash', 'createdAtMs'
  ],
  audit: ['id', 'time', 'createdAtMs', 'actor', 'role', 'contractId', 'detail'],
  _system: ['key', 'value', 'updatedAtMs']
};

// =========================================================================
// AUTENTICACIÓN OAUTH DEL BACKEND (CUENTA DE SERVICIO DE CLOUD RUN)
// =========================================================================
let cachedToken = null;
let cachedTokenExpMs = 0;

async function getAccessToken() {
  if (process.env.GOOGLE_SHEETS_ACCESS_TOKEN) {
    return process.env.GOOGLE_SHEETS_ACCESS_TOKEN;
  }
  const now = Date.now();
  if (cachedToken && now < cachedTokenExpMs - 60_000) {
    return cachedToken;
  }
  const res = await fetch(METADATA_TOKEN_URL, {
    headers: { 'Metadata-Flavor': 'Google' },
    signal: AbortSignal.timeout(10_000)
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`No se pudo obtener token OAuth de Cloud Run (${res.status}): ${body}`);
  }
  const data = await res.json();
  cachedToken = data.access_token;
  cachedTokenExpMs = now + (Number(data.expires_in) || 3000) * 1000;
  return cachedToken;
}

async function sheetsFetch(path, options = {}, attempt = 0) {
  if (!SPREADSHEET_ID) {
    throw new Error('SPREADSHEET_ID no configurado en el servidor.');
  }
  const token = await getAccessToken();
  const res = await fetch(`${SHEETS_API}/${encodeURIComponent(SPREADSHEET_ID)}${path}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(15_000)
  });
  const text = await res.text();
  let json = {};
  try { json = text ? JSON.parse(text) : {}; } catch (_) {}

  if (res.status === 401 && attempt === 0 && !process.env.GOOGLE_SHEETS_ACCESS_TOKEN) {
    cachedToken = null;
    cachedTokenExpMs = 0;
    return sheetsFetch(path, options, 1);
  }

  if ((res.status === 429 || res.status >= 500) && attempt < 2) {
    await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    return sheetsFetch(path, options, attempt + 1);
  }

  if (!res.ok) {
    const msg = json?.error?.message || text || `HTTP ${res.status}`;
    throw new Error(`Google Sheets API error (${res.status}): ${msg}`);
  }
  return json;
}

async function expandSheetsGrid(sheetNames, extraRows = 500) {
  const meta = await sheetsFetch('?fields=sheets.properties(sheetId,title)');
  const byTitle = new Map(
    (meta.sheets || []).map((s) => [s?.properties?.title, s?.properties?.sheetId])
  );
  const requests = [];
  for (const name of sheetNames) {
    const sheetId = byTitle.get(name);
    if (sheetId !== undefined) {
      requests.push({
        appendDimension: {
          sheetId,
          dimension: 'ROWS',
          length: extraRows
        }
      });
    }
  }
  if (requests.length) {
    await sheetsFetch(':batchUpdate', { method: 'POST', body: { requests } });
  }
}

// =========================================================================
// SERIALIZADORES DE FILAS <-> OBJETOS
// =========================================================================
function parseBool(v) {
  return v === true || String(v).toLowerCase() === 'true' || String(v) === '1';
}

function parseJsonSafe(str) {
  if (!str) return null;
  try { return JSON.parse(str); } catch (_) { return null; }
}

function rowToContract(row) {
  if (!row || !row[0]) return null;
  return {
    id: String(row[0]),
    advisorId: String(row[1] || ''),
    clientName: String(row[2] || ''),
    dni: String(row[3] || ''),
    plan: String(row[4] || ''),
    dueDate: String(row[5] || ''),
    urgent: parseBool(row[6]),
    status: String(row[7] || 'pending'),
    channel: String(row[8] || ''),
    reason: String(row[9] || ''),
    nextDate: String(row[10] || ''),
    extensions: Number(row[11]) || 0,
    updatedAt: String(row[12] || ''),
    prevSnapshot: parseJsonSafe(row[13]),
    createdAtMs: Number(row[14]) || 0,
    updatedAtMs: Number(row[15]) || 0
  };
}

function contractToRow(c) {
  return [
    String(c.id || ''),
    String(c.advisorId || ''),
    String(c.clientName || ''),
    String(c.dni || ''),
    String(c.plan || ''),
    String(c.dueDate || ''),
    c.urgent ? 'true' : 'false',
    String(c.status || 'pending'),
    String(c.channel || ''),
    String(c.reason || ''),
    String(c.nextDate || ''),
    String(Number(c.extensions) || 0),
    String(c.updatedAt || ''),
    c.prevSnapshot ? JSON.stringify(c.prevSnapshot) : '',
    String(Number(c.createdAtMs) || 0),
    String(Number(c.updatedAtMs) || 0)
  ];
}

function rowToUser(row) {
  if (!row || !row[0]) return null;
  return {
    id: String(row[0]),
    username: String(row[1] || '').toLowerCase(),
    name: String(row[2] || ''),
    dni: String(row[3] || ''),
    role: String(row[4] || 'advisor'),
    zone: String(row[5] || ''),
    supervisor: String(row[6] || ''),
    phone: String(row[7] || ''),
    active: row[8] === undefined || row[8] === '' ? true : parseBool(row[8]),
    passwordHash: String(row[9] || ''),
    createdAtMs: Number(row[10]) || 0
  };
}

function userToRow(u) {
  return [
    String(u.id || ''),
    String(u.username || '').toLowerCase(),
    String(u.name || ''),
    String(u.dni || ''),
    String(u.role || 'advisor'),
    String(u.zone || ''),
    String(u.supervisor || ''),
    String(u.phone || ''),
    u.active === false ? 'false' : 'true',
    String(u.passwordHash || ''),
    String(Number(u.createdAtMs) || 0)
  ];
}

function rowToAudit(row) {
  if (!row || !row[0]) return null;
  return {
    id: String(row[0]),
    time: String(row[1] || ''),
    createdAtMs: Number(row[2]) || 0,
    actor: String(row[3] || ''),
    role: String(row[4] || 'super'),
    contractId: String(row[5] || 'SISTEMA'),
    detail: String(row[6] || '')
  };
}

function auditToRow(a) {
  return [
    String(a.id || ''),
    String(a.time || ''),
    String(Number(a.createdAtMs) || 0),
    String(a.actor || ''),
    String(a.role || 'super'),
    String(a.contractId || 'SISTEMA'),
    String(a.detail || '')
  ];
}

// =========================================================================
// MOTOR WRITE-THROUGH EN MEMORIA + MUTEX SERIALIZADO CONTRA GOOGLE SHEETS
// =========================================================================
const store = {
  loaded: false,
  users: [],
  contracts: [],
  audit: [],
  system: {},
  lastRowCount: { contracts: 0, users: 0, audit: 0, _system: 0 }
};

let loadPromise = null;
let writeQueue = Promise.resolve();

function withWriteLock(fn) {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.catch(() => {});
  return next;
}

function buildSheetMatrix(name) {
  const header = HEADERS[name];
  let dataRows = [];
  if (name === 'contracts') {
    dataRows = store.contracts.map(contractToRow);
  } else if (name === 'users') {
    dataRows = store.users.map(userToRow);
  } else if (name === 'audit') {
    dataRows = store.audit.slice(0, 200).map(auditToRow);
  } else if (name === '_system') {
    const now = String(Date.now());
    dataRows = Object.entries(store.system).map(([k, v]) => [k, String(v), now]);
  }

  const totalRows = 1 + dataRows.length;
  const prevCount = store.lastRowCount[name] || 0;
  const matrix = [header, ...dataRows];

  // Si hay menos filas que antes (ej. al eliminar un contrato), rellenamos con filas vacías
  // dentro del mismo batchUpdate atómico para evitar dejar registros huérfanos.
  if (prevCount > totalRows) {
    const emptyRow = header.map(() => '');
    for (let i = totalRows; i < prevCount; i++) {
      matrix.push(emptyRow);
    }
  }
  return { matrix, effectiveRows: totalRows };
}

async function persistSheets(sheetNames) {
  const unique = Array.from(new Set(sheetNames));
  const data = [];
  const nextCounts = {};

  for (const name of unique) {
    const { matrix, effectiveRows } = buildSheetMatrix(name);
    data.push({
      range: `${name}!A1`,
      majorDimension: 'ROWS',
      values: matrix
    });
    nextCounts[name] = effectiveRows;
  }

  try {
    await sheetsFetch('/values:batchUpdate', {
      method: 'POST',
      body: {
        valueInputOption: 'RAW',
        data
      }
    });
  } catch (err) {
    if (/exceeds grid limits/i.test(err?.message || '')) {
      await expandSheetsGrid(unique, 500);
      await sheetsFetch('/values:batchUpdate', {
        method: 'POST',
        body: {
          valueInputOption: 'RAW',
          data
        }
      });
    } else {
      throw err;
    }
  }

  for (const [name, cnt] of Object.entries(nextCounts)) {
    store.lastRowCount[name] = cnt;
  }
}

async function loadFromSheets() {
  const ranges = [
    'contracts!A1:P',
    'users!A1:K',
    'audit!A1:G',
    '_system!A1:C'
  ].map((r) => `ranges=${encodeURIComponent(r)}`).join('&');

  const res = await sheetsFetch(`/values:batchGet?${ranges}`);
  const valueRanges = Array.isArray(res.valueRanges) ? res.valueRanges : [];

  const rawContracts = valueRanges[0]?.values || [];
  const rawUsers = valueRanges[1]?.values || [];
  const rawAudit = valueRanges[2]?.values || [];
  const rawSystem = valueRanges[3]?.values || [];

  store.lastRowCount.contracts = rawContracts.length;
  store.lastRowCount.users = rawUsers.length;
  store.lastRowCount.audit = rawAudit.length;
  store.lastRowCount._system = rawSystem.length;

  store.system = {};
  for (let i = 1; i < rawSystem.length; i++) {
    const [k, v] = rawSystem[i] || [];
    if (k) store.system[String(k)] = String(v ?? '');
  }

  store.users = rawUsers.slice(1).map(rowToUser).filter(Boolean);
  store.contracts = rawContracts.slice(1).map(rowToContract).filter(Boolean);
  store.audit = rawAudit.slice(1).map(rowToAudit).filter(Boolean);
  store.audit.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

  // Inicialización única si la hoja está vacía
  if (store.system.seeded !== 'true' || store.users.length === 0) {
    console.log('[sheets-db] Inicializando base de datos y datos semilla por primera vez...');
    const seed = await buildSeedDocuments();
    store.users = seed.users;
    store.contracts = seed.contracts;
    store.audit = seed.audit;
    store.system.jwt_secret = store.system.jwt_secret || crypto.randomBytes(48).toString('base64url');
    store.system.nextContractSeq = store.system.nextContractSeq || '8880';
    store.system.nextAdvisorSeq = store.system.nextAdvisorSeq || '1130';
    store.system.seeded = 'true';
    await persistSheets(['contracts', 'users', 'audit', '_system']);
    console.log(`[sheets-db] Semilla lista: ${store.users.length} usuarios, ${store.contracts.length} contratos.`);
  } else if (!store.system.jwt_secret) {
    store.system.jwt_secret = crypto.randomBytes(48).toString('base64url');
    await persistSheets(['_system']);
  }

  store.loaded = true;
}

async function ensureLoaded(forceReload = false) {
  if (store.loaded && !forceReload) return;
  if (!loadPromise || forceReload) {
    loadPromise = withWriteLock(async () => {
      await loadFromSheets();
    }).finally(() => {
      loadPromise = null;
    });
  }
  return loadPromise;
}

// =========================================================================
// OPERACIONES PÚBLICAS DEL REPOSITORIO
// =========================================================================
async function getJwtSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 24) {
    return process.env.JWT_SECRET;
  }
  await ensureLoaded();
  return store.system.jwt_secret;
}

function nextIdInMemory(kind) {
  const isContract = kind === 'contract';
  const field = isContract ? 'nextContractSeq' : 'nextAdvisorSeq';
  const fallback = isContract ? 8880 : 1130;
  const seq = Number(store.system[field]) || fallback;
  store.system[field] = String(seq + 1);
  return `${isContract ? 'CTR' : 'ADV'}-${seq}`;
}

function pushAuditInMemory({ contractId, detail, actor, role }) {
  const entry = {
    id: `AUD-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    time: getNowTimeStr(),
    createdAtMs: Date.now(),
    actor: actor || 'SISTEMA',
    role: role || 'super',
    contractId: contractId || 'SISTEMA',
    detail: String(detail || '').slice(0, 500)
  };
  store.audit.unshift(entry);
  if (store.audit.length > 200) store.audit.length = 200;
  return entry;
}

function getUsers() {
  return store.users;
}

function getUserById(id) {
  return store.users.find((u) => u.id === id) || null;
}

function findUserByLogin(loginStr) {
  const key = String(loginStr || '').trim().toLowerCase();
  return store.users.find((u) => u.username === key || String(u.dni).toLowerCase() === key) || null;
}

function getContracts() {
  return store.contracts;
}

function getContractById(id) {
  return store.contracts.find((c) => c.id === id) || null;
}

function getAudit() {
  return store.audit.slice(0, 100);
}

async function mutate(sheetNames, mutatorFn) {
  await ensureLoaded();
  return withWriteLock(async () => {
    const result = await mutatorFn({
      store,
      nextId: nextIdInMemory,
      pushAudit: pushAuditInMemory
    });
    try {
      await persistSheets(sheetNames);
    } catch (err) {
      store.loaded = false;
      throw err;
    }
    return result;
  });
}

function isLoaded() {
  return store.loaded;
}

module.exports = {
  ensureLoaded,
  isLoaded,
  getJwtSecret,
  getUsers,
  getUserById,
  findUserByLogin,
  getContracts,
  getContractById,
  getAudit,
  mutate
};
