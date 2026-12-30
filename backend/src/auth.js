'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./db');
const { sanitizeUser } = require('./config');

const BCRYPT_ROUNDS = 10;
const ACCESS_TOKEN_TTL = '30d';
const SSE_TICKET_TTL = '60s';
const REFRESH_THRESHOLD_SEC = 15 * 24 * 60 * 60;

function computePasswordVersion(passwordHash) {
  if (!passwordHash) return '';
  return crypto.createHash('sha256').update(String(passwordHash)).digest('hex').slice(0, 12);
}

async function getRawUserById(userId) {
  await db.ensureLoaded();
  return db.getUserById(userId);
}

async function getActiveUserById(userId) {
  const user = await getRawUserById(userId);
  return user ? sanitizeUser(user) : null;
}

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), BCRYPT_ROUNDS);
}

async function verifyPassword(plain, hash) {
  if (!plain || !hash) return false;
  return bcrypt.compare(String(plain), String(hash));
}

async function signAccessToken(user) {
  const secret = await db.getJwtSecret();
  const raw = user?.passwordHash ? user : db.getUserById(user?.id);
  const pv = computePasswordVersion(raw?.passwordHash || '');
  return jwt.sign(
    {
      sub: user.id,
      username: user.username,
      role: user.role,
      purpose: 'access',
      ...(pv ? { pv } : {})
    },
    secret,
    { expiresIn: ACCESS_TOKEN_TTL }
  );
}

async function signSseTicket(user) {
  const secret = await db.getJwtSecret();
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
  const secret = await db.getJwtSecret();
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
    const rawUser = await getRawUserById(payload.sub);
    if (!rawUser) {
      return res.status(401).json({ error: 'Usuario no encontrado.' });
    }
    if (rawUser.active === false) {
      return res.status(403).json({ error: 'Tu acceso se encuentra suspendido. Contacta al administrador.' });
    }
    if (payload.pv) {
      const currentPv = computePasswordVersion(rawUser.passwordHash);
      if (currentPv && payload.pv !== currentPv) {
        return res.status(401).json({ error: 'Tu contraseña cambió. Vuelve a iniciar sesión.' });
      }
    }
    req.user = sanitizeUser(rawUser);
    req.tokenPayload = payload;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Sesión expirada o inválida. Vuelve a iniciar sesión.' });
  }
}

function shouldRefreshToken(payload) {
  if (!payload) return false;
  if (!payload.pv) return true;
  const nowSec = Math.floor(Date.now() / 1000);
  return typeof payload.exp === 'number' && payload.exp - nowSec < REFRESH_THRESHOLD_SEC;
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user || req.user.role !== role) {
      return res.status(403).json({ error: 'No tienes permisos para realizar esta acción.' });
    }
    next();
  };
}

// Limitador de intentos de login por IP (máx. 25 intentos / 15 min)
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
  requireAuth,
  shouldRefreshToken,
  requireRole,
  loginRateLimit
};
