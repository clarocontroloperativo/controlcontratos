'use strict';

const crypto = require('node:crypto');
const { Firestore } = require('@google-cloud/firestore');
const { FIRESTORE_DATABASE_ID, GCP_PROJECT_ID, getNowTimeStr } = require('./config');

const db = new Firestore({
  ...(GCP_PROJECT_ID ? { projectId: GCP_PROJECT_ID } : {}),
  databaseId: FIRESTORE_DATABASE_ID,
  preferRest: true
});

const collections = {
  users: db.collection('users'),
  contracts: db.collection('contracts'),
  audit: db.collection('audit'),
  system: db.collection('_system')
};

let cachedJwtSecret = null;

/**
 * Obtiene la clave de firma JWT.
 * - Si existe process.env.JWT_SECRET (por ejemplo desde Secret Manager en proyectos con facturación), la usa.
 * - De lo contrario, genera atómicamente una clave aleatoria de 384 bits en Firestore (_system/jwt_config)
 *   para persistir sesiones entre reinicios de Cloud Run sin exponer secretos en código ni variables planas.
 */
async function getJwtSecret() {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length >= 24) {
    return process.env.JWT_SECRET;
  }
  if (cachedJwtSecret) return cachedJwtSecret;

  const ref = collections.system.doc('jwt_config');
  const snap = await ref.get();
  if (snap.exists && snap.data().secret) {
    cachedJwtSecret = snap.data().secret;
    return cachedJwtSecret;
  }

  const generated = crypto.randomBytes(48).toString('base64url');
  try {
    await ref.create({
      secret: generated,
      createdAtMs: Date.now()
    });
    cachedJwtSecret = generated;
    return cachedJwtSecret;
  } catch (err) {
    // Si otro arranque concurrente creó el documento primero (ALREADY_EXISTS = 6), leemos el existente
    if (err && (err.code === 6 || /already exists/i.test(err.message || ''))) {
      const retry = await ref.get();
      if (retry.exists && retry.data().secret) {
        cachedJwtSecret = retry.data().secret;
        return cachedJwtSecret;
      }
    }
    throw err;
  }
}

/**
 * Genera IDs secuenciales seguros mediante transacción en Firestore (ej. CTR-8880, ADV-1130).
 */
async function nextSequenceId(kind) {
  const isContract = kind === 'contract';
  const prefix = isContract ? 'CTR' : 'ADV';
  const field = isContract ? 'nextContractSeq' : 'nextAdvisorSeq';
  const fallbackStart = isContract ? 8880 : 1130;
  const ref = collections.system.doc('counters');

  const seq = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const data = snap.exists ? snap.data() : {};
    const current = Number(data[field]) || fallbackStart;
    tx.set(ref, { [field]: current + 1 }, { merge: true });
    return current;
  });

  return `${prefix}-${seq}`;
}

async function addAuditEntry({ contractId, detail, actor, role }) {
  const id = `AUD-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const entry = {
    id,
    time: getNowTimeStr(),
    createdAtMs: Date.now(),
    actor: actor || 'SISTEMA',
    role: role || 'super',
    contractId: contractId || 'SISTEMA',
    detail: String(detail || '').slice(0, 500)
  };
  await collections.audit.doc(id).set(entry);
  return entry;
}

module.exports = {
  db,
  collections,
  getJwtSecret,
  nextSequenceId,
  addAuditEntry
};
