'use strict';

const express = require('express');
const db = require('../db');
const {
  verifyPassword,
  hashPassword,
  signAccessToken,
  signSseTicket,
  requireAuth,
  shouldRefreshToken,
  loginRateLimit
} = require('../auth');
const { sanitizeUser } = require('../config');
const { getPushConfigForUser } = require('../push');

const router = express.Router();

let lastLoginRefreshMs = 0;

// POST /auth/login
router.post('/login', loginRateLimit, async (req, res) => {
  try {
    const rawUser = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const expectedRole = req.body?.expectedRole ? String(req.body.expectedRole) : null;

    if (!rawUser || !password) {
      return res.status(400).json({ error: 'Ingresa tu usuario y contraseña.' });
    }

    let userDoc = db.findUserByLogin(rawUser);
    let valid = userDoc ? await verifyPassword(password, userDoc.passwordHash) : false;

    // Si no coincide en caché, recargamos una vez desde Google Sheets (máx. cada 10 s)
    if ((!userDoc || !valid) && Date.now() - lastLoginRefreshMs > 10_000) {
      lastLoginRefreshMs = Date.now();
      await db.ensureLoaded(true);
      userDoc = db.findUserByLogin(rawUser);
      valid = userDoc ? await verifyPassword(password, userDoc.passwordHash) : false;
    }

    if (!userDoc || !valid) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }

    if (userDoc.active === false) {
      return res.status(403).json({ error: 'Tu usuario está suspendido. Coordina con el administrador.' });
    }

    if (expectedRole === 'super' && userDoc.role !== 'super') {
      return res.status(403).json({ error: 'Solo cuentas de Super Usuario pueden acceder a este panel.' });
    }
    if (expectedRole === 'advisor' && userDoc.role !== 'advisor') {
      return res.status(403).json({ error: 'Esta cuenta es de Super Usuario. Ingresa por el Panel Admin.' });
    }

    const safeUser = sanitizeUser(userDoc);
    const token = await signAccessToken(userDoc);
    const push = safeUser.role === 'advisor' ? await getPushConfigForUser(safeUser) : null;
    return res.json({ token, user: safeUser, ...(push ? { push } : {}) });
  } catch (err) {
    console.error('[auth/login] error:', err);
    return res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

// GET /auth/me (incluye renovación silenciosa de token para mantener alertas 2º plano activas)
router.get('/me', requireAuth, async (req, res) => {
  try {
    const push = req.user.role === 'advisor' ? await getPushConfigForUser(req.user) : null;
    const token = shouldRefreshToken(req.tokenPayload) ? await signAccessToken(req.user) : null;
    return res.json({
      user: req.user,
      ...(token ? { token } : {}),
      ...(push ? { push } : {})
    });
  } catch (err) {
    console.error('[auth/me] error:', err);
    return res.json({ user: req.user });
  }
});

// GET /auth/push-config
router.get('/push-config', requireAuth, async (req, res) => {
  try {
    const push = await getPushConfigForUser(req.user);
    return res.json({ push });
  } catch (err) {
    console.error('[auth/push-config] error:', err);
    return res.status(500).json({ error: 'No se pudo obtener la configuración de alertas.' });
  }
});

// POST /auth/sse-token
router.post('/sse-token', requireAuth, async (req, res) => {
  try {
    const sseToken = await signSseTicket(req.user);
    return res.json({ sseToken });
  } catch (err) {
    console.error('[auth/sse-token] error:', err);
    return res.status(500).json({ error: 'No se pudo generar el token de sincronización.' });
  }
});

// POST /auth/change-password
router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');

    if (!currentPassword || newPassword.length < 6) {
      return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' });
    }

    const currentUser = db.getUserById(req.user.id);
    if (!currentUser) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    const ok = await verifyPassword(currentPassword, currentUser.passwordHash);
    if (!ok) {
      return res.status(401).json({ error: 'La contraseña actual no es correcta.' });
    }

    const passwordHash = await hashPassword(newPassword);
    await db.mutate(['users', 'audit'], ({ store, pushAudit }) => {
      const target = store.users.find((u) => u.id === req.user.id);
      if (target) target.passwordHash = passwordHash;
      pushAudit({
        contractId: `@${req.user.username}`,
        actor: req.user.role === 'super' ? 'SUPER ADMIN' : `@${req.user.username}`,
        role: req.user.role,
        detail: `Actualizó su contraseña de acceso (@${req.user.username}).`
      });
    });

    // Emitimos nuevo token con la nueva versión de contraseña para que esta sesión siga válida
    const token = await signAccessToken(db.getUserById(req.user.id) || req.user);
    return res.json({ ok: true, token, message: 'Contraseña actualizada correctamente.' });
  } catch (err) {
    console.error('[auth/change-password] error:', err);
    return res.status(500).json({ error: 'No se pudo cambiar la contraseña.' });
  }
});

module.exports = router;
