'use strict';

const express = require('express');
const { collections, nextSequenceId, addAuditEntry } = require('../db');
const { hashPassword, requireAuth, requireRole, invalidateUserCache } = require('../auth');
const { broadcast, forceLogoutUser } = require('../sse');
const { ZONES, DEFAULT_TEMP_PASSWORD, sanitizeUser } = require('../config');

const router = express.Router();

router.use(requireAuth, requireRole('super'));

// GET /advisors
router.get('/', async (req, res) => {
  try {
    const snap = await collections.users.where('role', '==', 'advisor').get();
    const advisors = snap.docs
      .map((d) => sanitizeUser(d.data()))
      .sort((a, b) => (Number(a.createdAtMs) || 0) - (Number(b.createdAtMs) || 0));
    return res.json({ advisors });
  } catch (err) {
    console.error('[GET /advisors] error:', err);
    return res.status(500).json({ error: 'No se pudo obtener la lista de asesores.' });
  }
});

// POST /advisors — crear nuevo asesor
router.post('/', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const username = String(req.body?.username || '').trim().toLowerCase().replace(/\s+/g, '');
    const dni = String(req.body?.dni || '').trim();
    const zone = ZONES.includes(req.body?.zone) ? req.body.zone : ZONES[0];
    const phone = String(req.body?.phone || '').trim();
    const supervisor = String(req.body?.supervisor || req.user.name || 'Ana Rojas').trim();

    if (!name || !username || !dni) {
      return res.status(400).json({ error: 'Nombre, usuario y DNI son obligatorios.' });
    }
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) {
      return res.status(400).json({ error: 'El usuario debe tener 3 a 30 caracteres (letras, números, . _ -).' });
    }

    const dup = await collections.users.where('username', '==', username).limit(1).get();
    if (!dup.empty) {
      return res.status(409).json({ error: `El usuario @${username} ya está registrado.` });
    }

    const id = await nextSequenceId('advisor');
    const passwordHash = await hashPassword(DEFAULT_TEMP_PASSWORD);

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

    await collections.users.doc(id).set(newUser);
    const audit = await addAuditEntry({
      contractId: id,
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: `Creó nuevo asesor @${username} (${zone}).`
    });

    const advisor = sanitizeUser(newUser);
    broadcast('advisor_updated', { advisor, audit }, [id]);
    return res.status(201).json({ advisor, tempPassword: DEFAULT_TEMP_PASSWORD });
  } catch (err) {
    console.error('[POST /advisors] error:', err);
    return res.status(500).json({ error: 'No se pudo crear el asesor.' });
  }
});

// PUT /advisors/:id — editar asesor
router.put('/:id', async (req, res) => {
  try {
    const ref = collections.users.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists || snap.data().role !== 'advisor') {
      return res.status(404).json({ error: 'Asesor no encontrado.' });
    }

    const current = snap.data();
    const name = String(req.body?.name || current.name).trim();
    const username = String(req.body?.username || current.username).trim().toLowerCase().replace(/\s+/g, '');
    const dni = String(req.body?.dni || current.dni).trim();
    const zone = ZONES.includes(req.body?.zone) ? req.body.zone : current.zone;
    const phone = req.body?.phone !== undefined ? String(req.body.phone).trim() : (current.phone || '');
    const active = req.body?.active !== undefined ? Boolean(req.body.active) : current.active;

    if (!name || !username || !dni) {
      return res.status(400).json({ error: 'Nombre, usuario y DNI son obligatorios.' });
    }
    if (username !== current.username) {
      const dup = await collections.users.where('username', '==', username).limit(1).get();
      if (!dup.empty) {
        return res.status(409).json({ error: `El usuario @${username} ya existe.` });
      }
    }

    const updated = {
      ...current,
      name: name.slice(0, 120),
      username,
      dni: dni.slice(0, 20),
      zone,
      phone: phone.slice(0, 30),
      active,
      updatedAtMs: Date.now()
    };

    await ref.set(updated);
    invalidateUserCache(current.id);
    if (!active) {
      forceLogoutUser(current.id);
    }

    const audit = await addAuditEntry({
      contractId: current.id,
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: req.body?.isUndo
        ? `Deshizo edición del asesor @${username}.`
        : `Editó datos del asesor @${username} (${zone}).`
    });

    const advisor = sanitizeUser(updated);
    broadcast('advisor_updated', { advisor, audit }, [current.id]);
    return res.json({ advisor, previous: sanitizeUser(current) });
  } catch (err) {
    console.error('[PUT /advisors/:id] error:', err);
    return res.status(500).json({ error: 'No se pudo actualizar el asesor.' });
  }
});

// POST /advisors/:id/reset-password
router.post('/:id/reset-password', async (req, res) => {
  try {
    const ref = collections.users.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists || snap.data().role !== 'advisor') {
      return res.status(404).json({ error: 'Asesor no encontrado.' });
    }

    const current = snap.data();
    const newPass = req.body?.password && String(req.body.password).length >= 6
      ? String(req.body.password)
      : DEFAULT_TEMP_PASSWORD;
    const passwordHash = await hashPassword(newPass);

    await ref.update({ passwordHash, updatedAtMs: Date.now() });
    invalidateUserCache(current.id);

    const audit = await addAuditEntry({
      contractId: current.id,
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: `Reseteó contraseña del asesor @${current.username} (temporal: ${DEFAULT_TEMP_PASSWORD}).`
    });

    broadcast('audit_updated', { audit }, null);
    return res.json({ ok: true, tempPassword: newPass });
  } catch (err) {
    console.error('[POST /advisors/:id/reset-password] error:', err);
    return res.status(500).json({ error: 'No se pudo resetear la contraseña.' });
  }
});

// POST /advisors/:id/toggle-active
router.post('/:id/toggle-active', async (req, res) => {
  try {
    const ref = collections.users.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists || snap.data().role !== 'advisor') {
      return res.status(404).json({ error: 'Asesor no encontrado.' });
    }

    const current = snap.data();
    const nextActive = !current.active;
    await ref.update({ active: nextActive, updatedAtMs: Date.now() });
    invalidateUserCache(current.id);

    if (!nextActive) {
      forceLogoutUser(current.id);
    }

    const audit = await addAuditEntry({
      contractId: current.id,
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: `${nextActive ? 'Reactivó' : 'Suspendió'} acceso a la app para @${current.username}.`
    });

    const advisor = sanitizeUser({ ...current, active: nextActive });
    broadcast('advisor_updated', { advisor, audit }, [current.id]);
    return res.json({ advisor, previousActive: current.active });
  } catch (err) {
    console.error('[POST /advisors/:id/toggle-active] error:', err);
    return res.status(500).json({ error: 'No se pudo cambiar el estado del asesor.' });
  }
});

module.exports = router;
