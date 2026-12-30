'use strict';

const crypto = require('node:crypto');

const clients = new Map();

function writeSse(res, event, data) {
  try {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  } catch (_) {
    // El cliente se desconectó; el evento 'close' limpiará el registro
  }
}

function addClient(res, user) {
  const id = crypto.randomBytes(8).toString('hex');
  const client = {
    id,
    res,
    userId: user.id,
    username: user.username,
    role: user.role,
    connectedAt: Date.now()
  };
  clients.set(id, client);

  writeSse(res, 'connected', {
    clientId: id,
    role: user.role,
    ts: Date.now()
  });

  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat ${Date.now()}\n\n`);
    } catch (_) {
      cleanup();
    }
  }, 25_000);

  // Reciclamos antes del timeout de 300s de Cloud Run para evitar "Truncated response body" y 401 por ticket vencido
  const recycleTimer = setTimeout(() => {
    writeSse(res, 'reconnect', { ts: Date.now() });
    cleanup();
    try { res.end(); } catch (_) {}
  }, 240_000);

  let cleaned = false;
  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    clearTimeout(recycleTimer);
    clients.delete(id);
  }

  return cleanup;
}

/**
 * Envía un evento en vivo a los clientes autorizados:
 * - Super usuarios reciben todos los eventos.
 * - Asesores reciben solo eventos que afecten sus propios contratos o su propia cuenta.
 */
function broadcast(type, payload = {}, targetAdvisorIds = null) {
  const targets = Array.isArray(targetAdvisorIds)
    ? new Set(targetAdvisorIds.filter(Boolean))
    : targetAdvisorIds
      ? new Set([targetAdvisorIds])
      : null;

  const eventBody = {
    type,
    ...payload,
    ts: Date.now()
  };

  for (const client of clients.values()) {
    if (client.role === 'super') {
      writeSse(client.res, 'sync', eventBody);
    } else if (targets && targets.has(client.userId)) {
      writeSse(client.res, 'sync', eventBody);
    }
  }
}

function forceLogoutUser(userId, reason = 'Tu acceso fue suspendido por el Super Usuario.') {
  for (const client of clients.values()) {
    if (client.userId === userId) {
      writeSse(client.res, 'force_logout', { reason, ts: Date.now() });
    }
  }
}

function getClientStats() {
  let superCount = 0;
  let advisorCount = 0;
  for (const c of clients.values()) {
    if (c.role === 'super') superCount += 1;
    else advisorCount += 1;
  }
  return { total: clients.size, super: superCount, advisors: advisorCount };
}

module.exports = {
  addClient,
  broadcast,
  forceLogoutUser,
  getClientStats
};
