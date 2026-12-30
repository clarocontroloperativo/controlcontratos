'use strict';

const express = require('express');
const db = require('../db');
const { requireAuth, requireRole } = require('../auth');

const router = express.Router();

router.get('/', requireAuth, requireRole('super'), (req, res) => {
  return res.json({ audit: db.getAudit() });
});

module.exports = router;
