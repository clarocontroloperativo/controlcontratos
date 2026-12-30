'use strict';

const express = require('express');
const db = require('../db');
const { hashPassword, requireAuth, requireRole } = require('../auth');
const { broadcast, forceLogoutUser } = require('../sse');
const { ZONES, DEFAULT_TEMP_PASSWORD, sanitizeUser } = require('../config');

const router = express.Router();
router.use(requireAuth, requireRole('super'));

router.get('/', (req, res) => {
  const advisors = db
    .getUsers()
    .filter((u) => u.role === 'advisor')
    .map(sanitizeUser)
    .sort((a, b) => (Number(a.createdAtMs) || 0) - (Number(b.createdAtMs) || 0));
  return res.json({ advisors });
});

router.post('/', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const username = String(req.body?.username || '').trim().toLowerCase().replace(/\s+/g, '');
    const dni = String(req.body?.dni || '').trim();
    const zone = ZONES.includes(req.body?.zone) ? req.body.zone : ZONES[0];
    const phone = String(req.body?.phone || '').trim();
    const supervisor = String(req.body?.supervisor || '').trim();

    if (!name || !username || !dni) {
      return res.status(400).json({ error: 'Nombre, usuario y DNI son obligatorios.' });
    }
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) {
      return res.status(400).json({ error: 'El usuario debe tener 3 a 30 caracteres (letras, números, . _ -).' });
    }
    if (db.getUsers().some((u) => u.username === username)) {
      return res.status(409).json({ error: `El usuario @${username} ya está registrado.` });
    }

    const rawPassword = req.body?.password !== undefined ? String(req.body.password) : '';
    const customPassword = rawPassword.trim() !== '';
    if (customPassword && rawPassword.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
    }
    const initialPassword = customPassword ? rawPassword : DEFAULT_TEMP_PASSWORD;

    const passwordHash = await hashPassword(initialPassword);
    const { advisor, audit } = await db.mutate(['users', 'audit', '_system'], ({ store, nextId, pushAudit }) => {
      const id = nextId('advisor');
      const newUser = {
        id,
        username,
        name: name.slice(0, 120),
        dni: dni.slice(0, 20),
        role: 'advisor',
        zone,
        supervisor: supervisor.slice(0, 120),
        phone: phone.slice(0, 30),
        active: true,
        passwordHash,
        createdAtMs: Date.now()
      };
      store.users.push(newUser);
      const aud = pushAudit({
        contractId: `@${username}`,
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: `Creó nuevo usuario @${username} (${zone}).`
      });
      return { advisor: sanitizeUser(newUser), audit: aud };
    });

    broadcast('advisor_updated', { advisor, audit }, [advisor.id]);
    return res.status(201).json({
      advisor,
      customPassword,
      ...(customPassword ? {} : { tempPassword: DEFAULT_TEMP_PASSWORD })
    });
  } catch (err) {
    console.error('[POST /advisors] error:', err);
    return res.status(500).json({ error: 'No se pudo crear el asesor.' });
  }
});

router.put('/:id', async (req, res) => {
  try {
    const current = db.getUserById(req.params.id);
    if (!current || current.role !== 'advisor') {
      return res.status(404).json({ error: 'Asesor no encontrado.' });
    }

    const name = String(req.body?.name || current.name).trim();
    const username = String(req.body?.username || current.username).trim().toLowerCase().replace(/\s+/g, '');
    const dni = String(req.body?.dni || current.dni).trim();
    const zone = ZONES.includes(req.body?.zone) ? req.body.zone : current.zone;
    const phone = req.body?.phone !== undefined ? String(req.body.phone).trim() : (current.phone || '');
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : current.active;

    if (!name || !username || !dni) {
      return res.status(400).json({ error: 'Nombre, usuario y DNI son obligatorios.' });
    }
    if (username !== current.username && db.getUsers().some((u) => u.username === username)) {
      return res.status(409).json({ error: `El usuario @${username} ya existe.` });
    }

    const { advisor, previous, audit } = await db.mutate(['users', 'audit'], ({ store, pushAudit }) => {
      const idx = store.users.findIndex((u) => u.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const prev = { ...store.users[idx] };
      const next = {
        ...prev,
        name: name.slice(0, 120),
        username,
        dni: dni.slice(0, 20),
        zone,
        phone: phone.slice(0, 30),
        active
      };
      store.users[idx] = next;
      const aud = pushAudit({
        contractId: `@${username}`,
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: req.body?.isUndo
          ? `Deshizo edición del usuario @${username}.`
          : `Editó datos del usuario @${username} (${zone}).`
      });
      return { advisor: sanitizeUser(next), previous: sanitizeUser(prev), audit: aud };
    });

    if (!advisor.active) forceLogoutUser(advisor.id);
    broadcast('advisor_updated', { advisor, audit }, [advisor.id]);
    return res.json({ advisor, previous });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Asesor no encontrado.' });
    console.error('[PUT /advisors/:id] error:', err);
    return res.status(500).json({ error: 'No se pudo actualizar el asesor.' });
  }
});

router.post('/:id/reset-password', async (req, res) => {
  try {
    const current = db.getUserById(req.params.id);
    if (!current || current.role !== 'advisor') {
      return res.status(404).json({ error: 'Asesor no encontrado.' });
    }

    const provided = req.body?.password !== undefined && String(req.body.password) !== '';
    if (provided && String(req.body.password).length < 6) {
      return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' });
    }

    const newPass = provided ? String(req.body.password) : DEFAULT_TEMP_PASSWORD;
    const passwordHash = await hashPassword(newPass);

    const { audit } = await db.mutate(['users', 'audit'], ({ store, pushAudit }) => {
      const target = store.users.find((u) => u.id === req.params.id);
      if (!target) throw new Error('NOT_FOUND');
      target.passwordHash = passwordHash;
      const aud = pushAudit({
        contractId: `@${current.username}`,
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: provided
          ? `Actualizó la contraseña del usuario @${current.username}.`
          : `Restableció la contraseña temporal del usuario @${current.username}.`
      });
      return { audit: aud };
    });

    forceLogoutUser(
      current.id,
      'Tu contraseña fue actualizada por el Super Usuario. Inicia sesión con tu nueva clave.'
    );
    broadcast('audit_updated', { audit }, null);
    return res.json({
      ok: true,
      custom: provided,
      ...(provided ? {} : { tempPassword: DEFAULT_TEMP_PASSWORD })
    });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Asesor no encontrado.' });
    console.error('[POST /advisors/:id/reset-password] error:', err);
    return res.status(500).json({ error: 'No se pudo actualizar la contraseña.' });
  }
});

router.post('/:id/toggle-active', async (req, res) => {
  try {
    const current = db.getUserById(req.params.id);
    if (!current || current.role !== 'advisor') {
      return res.status(404).json({ error: 'Asesor no encontrado.' });
    }

    const { advisor, previousActive, audit } = await db.mutate(['users', 'audit'], ({ store, pushAudit }) => {
      const idx = store.users.findIndex((u) => u.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const prev = store.users[idx].active;
      store.users[idx].active = !prev;
      const next = store.users[idx];
      const aud = pushAudit({
        contractId: `@${next.username}`,
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: `${next.active ? 'Reactivó' : 'Suspendió'} acceso a la app para @${next.username}.`
      });
      return { advisor: sanitizeUser(next), previousActive: prev, audit: aud };
    });

    if (!advisor.active) forceLogoutUser(advisor.id);
    broadcast('advisor_updated', { advisor, audit }, [advisor.id]);
    return res.json({ advisor, previousActive });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Asesor no encontrado.' });
    console.error('[POST /advisors/:id/toggle-active] error:', err);
    return res.status(500).json({ error: 'No se pudo cambiar el estado del asesor.' });
  }
});

module.exports = router;
