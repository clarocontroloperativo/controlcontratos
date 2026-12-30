'use strict';

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { collections, getJwtSecret } = require('./db');
const { sanitizeUser } = require('./config');

const BCRYPT_ROUNDS = 10;
const ACCESS_TOKEN_TTL = '12h';
const SSE_TICKET_TTL = '60s';

// Caché corta (10 s) del estado activo del usuario para reducir lecturas repetitivas en Firestore
// sin dejar de expulsar casi de inmediato a un asesor suspendido.
const userStatusCache = new Map();
const USER_CACHE_TTL_MS = 10_000;

function invalidateUserCache(userId) {
  if (userId) userStatusCache.delete(userId);
}

async function getActiveUserById(userId) {
  const now = Date.now();
  const cached = userStatusCache.get(userId);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }
  const snap = await collections.users.doc(userId).get();
  if (!snap.exists) {
    userStatusCache.delete(userId);
    return null;
  }
  const user = sanitizeUser(snap.data());
  userStatusCache.set(userId, { user, expiresAt: now + USER_CACHE_TTL_MS });
  return user;
}

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), BCRYPT_ROUNDS);
}

async function verifyPassword(plain, hash) {
  if (!plain || !hash) return false;
  return bcrypt.compare(String(plain), String(hash));
}

async function signAccessToken(user) {
  const secret = await getJwtSecret();
  return jwt.sign(
    {
      sub: user.id,
      username: user.username,
      role: user.role,
      purpose: 'access'
    },
    secret,
    { expiresIn: ACCESS_TOKEN_TTL }
  );
}

async function signSseTicket(user) {
  const secret = await getJwtSecret();
  return jwt.sign(
    {
      sub: user.id,
      username: user.username,
      role: user.role,
      purpose: 'sse'
    },
    secret,
    { expiresIn: SSE_TICKET_TTL }
  );
}

async function verifyToken(token, expectedPurpose = 'access') {
  const secret = await getJwtSecret();
  const payload = jwt.verify(token, secret);
  if (payload.purpose !== expectedPurpose) {
    throw new Error('Tipo de token inválido');
  }
  return payload;
}

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      return res.status(401).json({ error: 'Sesión requerida. Inicia sesión para continuar.' });
    }
    const payload = await verifyToken(token, 'access');
    const user = await getActiveUserById(payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'Usuario no encontrado.' });
    }
    if (user.active === false) {
      return res.status(403).json({ error: 'Tu acceso se encuentra suspendido. Contacta al supervisor.' });
    }
    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Sesión expirada o inválida. Vuelve a iniciar sesión.' });
  }
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user || req.user.role !== role) {
      return res.status(403).json({ error: 'No tienes permisos para realizar esta acción.' });
    }
    next();
  };
}

// Limitador sencillo de intentos de login por IP (máx. 25 intentos / 15 min)
const loginAttempts = new Map();
function loginRateLimit(req, res, next) {
  const ip = (req.headers['x-forwarded-for'] || req.ip || 'unknown').toString().split(',')[0].trim();
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxAttempts = 25;

  const entry = loginAttempts.get(ip) || { count: 0, resetAt: now + windowMs };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + windowMs;
  }
  entry.count += 1;
  loginAttempts.set(ip, entry);

  if (loginAttempts.size > 1000) {
    for (const [k, v] of loginAttempts.entries()) {
      if (now > v.resetAt) loginAttempts.delete(k);
    }
  }

  if (entry.count > maxAttempts) {
    return res.status(429).json({ error: 'Demasiados intentos de inicio de sesión. Intenta en unos minutos.' });
  }
  next();
}

module.exports = {
  hashPassword,
  verifyPassword,
  signAccessToken,
  signSseTicket,
  verifyToken,
  getActiveUserById,
  invalidateUserCache,
  requireAuth,
  requireRole,
  loginRateLimit
};
