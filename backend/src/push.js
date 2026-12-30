'use strict';

const crypto = require('node:crypto');
const db = require('./db');

const PUSH_BROKER_URL = String(process.env.PUSH_BROKER_URL || 'https://ntfy.sh').replace(/\/+$/, '');
const PUSH_TIMEOUT_MS = 3500;

/**
 * Deriva un tópico push único e impredecible por usuario (128 bits HMAC-SHA256)
 * usando el secreto JWT persistido en _system.
 */
async function getPushTopicForUser(userId) {
  const secret = await db.getJwtSecret();
  const digest = crypto
    .createHmac('sha256', String(secret))
    .update(`cc-push-v1:${String(userId || '')}`)
    .digest('hex')
    .slice(0, 32);
  return `cc_${digest}`;
}

async function getPushConfigForUser(user) {
  if (!user || !user.id) return null;
  const topic = await getPushTopicForUser(user.id);
  return {
    broker: PUSH_BROKER_URL,
    topic
  };
}

/**
 * Envía una señal liviana (sin datos personales del cliente) al canal push
 * gratuito ntfy.sh para despertar instantáneamente la app Android en segundo plano.
 */
async function sendPushWakeup(userIds, kind = 'pending') {
  const list = Array.isArray(userIds) ? userIds : [userIds];
  const uniqueIds = Array.from(new Set(list.filter(Boolean)));
  if (!uniqueIds.length) return;

  const safeKind = kind === 'regularization' ? 'regularization' : 'pending';
  const payload = `sync:${safeKind}:${Date.now()}`;

  await Promise.allSettled(
    uniqueIds.map(async (uid) => {
      const user = db.getUserById(uid);
      if (!user || user.role !== 'advisor' || user.active === false) {
        return;
      }
      const topic = await getPushTopicForUser(uid);
      const res = await fetch(`${PUSH_BROKER_URL}/${encodeURIComponent(topic)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          Priority: 'high',
          Title: 'sync'
        },
        body: payload,
        signal: AbortSignal.timeout(PUSH_TIMEOUT_MS)
      });
      if (!res.ok) {
        console.warn(`[push] ntfy respondió ${res.status} para ${uid}`);
      }
    })
  );
}

module.exports = {
  PUSH_BROKER_URL,
  getPushTopicForUser,
  getPushConfigForUser,
  sendPushWakeup
};
