'use strict';

const express = require('express');
const { collections } = require('../db');
const { requireAuth, requireRole } = require('../auth');

const router = express.Router();

// GET /audit — últimos 100 eventos de auditoría (solo Super Usuario)
router.get('/', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const snap = await collections.audit.orderBy('createdAtMs', 'desc').limit(100).get();
    const audit = snap.docs.map((d) => d.data());
    return res.json({ audit });
  } catch (err) {
    console.error('[GET /audit] error:', err);
    return res.status(500).json({ error: 'No se pudo obtener la auditoría.' });
  }
});

module.exports = router;
