'use strict';

const express = require('express');
const { verifyToken, getActiveUserById } = require('../auth');
const { addClient } = require('../sse');

const router = express.Router();

// GET /events — flujo SSE autenticado mediante ticket de corta duración (?ticket=...) o Bearer token
router.get('/', async (req, res) => {
  try {
    const ticket = String(req.query?.ticket || '').trim();
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    let payload;
    if (ticket) {
      payload = await verifyToken(ticket, 'sse');
    } else if (bearer) {
      payload = await verifyToken(bearer, 'access');
    } else {
      return res.status(401).json({ error: 'Ticket de sincronización requerido.' });
    }

    const user = await getActiveUserById(payload.sub);
    if (!user || user.active === false) {
      return res.status(403).json({ error: 'Acceso no autorizado.' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const cleanup = addClient(res, user);
    req.on('close', () => {
      cleanup();
    });
  } catch (err) {
    return res.status(401).json({ error: 'Ticket SSE expirado o inválido.' });
  }
});

module.exports = router;
