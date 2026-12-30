'use strict';

const express = require('express');
const db = require('../db');
const { requireAuth, requireRole } = require('../auth');
const { broadcast } = require('../sse');
const { sendPushWakeup } = require('../push');
const {
  MAX_EXTENSIONS,
  NOT_DELIVERED_REASONS,
  DELIVERY_CHANNELS,
  ALLOWED_EXTEND_DAYS,
  getTodayIso,
  getNowTimeStr,
  isValidIsoDate,
  addDaysIso,
  formatShortDate
} = require('../config');

const router = express.Router();

function makeSnapshot(c) {
  return {
    status: c.status,
    channel: c.channel || '',
    reason: c.reason || '',
    nextDate: c.nextDate || '',
    extensions: Number(c.extensions) || 0,
    updatedAt: c.updatedAt || ''
  };
}

function sortContracts(list) {
  return [...list].sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0));
}

// GET /contracts
router.get('/', requireAuth, async (req, res) => {
  try {
    if (req.query?.refresh === '1') {
      await db.ensureLoaded(true);
    }
    const all = db.getContracts();
    const list = req.user.role === 'advisor'
      ? all.filter((c) => c.advisorId === req.user.id)
      : all;
    return res.json({ contracts: sortContracts(list), todayIso: getTodayIso() });
  } catch (err) {
    console.error('[GET /contracts] error:', err);
    return res.status(500).json({ error: 'No se pudieron obtener los contratos.' });
  }
});

// =========================================================================
// ACCIONES EXCLUSIVAS DEL ASESOR (SOLO CLIC, SIN EDICIÓN DE DATOS)
// =========================================================================

router.post('/:id/deliver', requireAuth, requireRole('advisor'), async (req, res) => {
  try {
    const channel = String(req.body?.channel || '').trim();
    if (!DELIVERY_CHANNELS.includes(channel)) {
      return res.status(400).json({ error: 'Canal de entrega no permitido.' });
    }

    const current = db.getContractById(req.params.id);
    if (!current) return res.status(404).json({ error: 'Contrato no encontrado.' });
    if (current.advisorId !== req.user.id) {
      return res.status(403).json({ error: 'Este contrato no está asignado a tu usuario.' });
    }
    if (current.status === 'delivered') {
      return res.status(409).json({ error: 'Este contrato ya figura como Entregado.' });
    }

    const { updated, audit } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const idx = store.contracts.findIndex((c) => c.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const c = store.contracts[idx];
      const wasReg = c.status === 'not_delivered';
      const next = {
        ...c,
        prevSnapshot: makeSnapshot(c),
        status: 'delivered',
        channel,
        reason: '',
        updatedAt: getNowTimeStr(),
        updatedAtMs: Date.now()
      };
      store.contracts[idx] = next;
      const aud = pushAudit({
        contractId: c.clientName,
        actor: `@${req.user.username}`,
        role: 'advisor',
        detail: wasReg
          ? `Regularizó y marcó como Entregado (${channel}).`
          : `Marcó como Entregado (${channel}).`
      });
      return { updated: next, audit: aud };
    });

    broadcast('contract_updated', { contract: updated, audit, actorRole: 'advisor', action: 'advisor_delivered' }, [req.user.id]);
    return res.json({ contract: updated });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Contrato no encontrado.' });
    console.error('[POST /contracts/:id/deliver] error:', err);
    return res.status(500).json({ error: 'No se pudo registrar la entrega.' });
  }
});

router.post('/:id/not-delivered', requireAuth, requireRole('advisor'), async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    if (!NOT_DELIVERED_REASONS.includes(reason)) {
      return res.status(400).json({ error: 'Motivo de no entrega no permitido.' });
    }

    const current = db.getContractById(req.params.id);
    if (!current) return res.status(404).json({ error: 'Contrato no encontrado.' });
    if (current.advisorId !== req.user.id) {
      return res.status(403).json({ error: 'Este contrato no está asignado a tu usuario.' });
    }
    if (current.status !== 'pending') {
      return res.status(409).json({ error: 'Solo contratos pendientes pueden enviarse a Regularización.' });
    }

    const { updated, audit } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const idx = store.contracts.findIndex((c) => c.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const c = store.contracts[idx];
      const nextDate = addDaysIso(getTodayIso(), 1);
      const next = {
        ...c,
        prevSnapshot: makeSnapshot(c),
        status: 'not_delivered',
        channel: '',
        reason,
        nextDate,
        extensions: 0,
        updatedAt: getNowTimeStr(),
        updatedAtMs: Date.now()
      };
      store.contracts[idx] = next;
      const aud = pushAudit({
        contractId: c.clientName,
        actor: `@${req.user.username}`,
        role: 'advisor',
        detail: `Reportó No entregó (${reason}). Compromiso: ${formatShortDate(nextDate)}.`
      });
      return { updated: next, audit: aud };
    });

    broadcast('contract_updated', { contract: updated, audit, actorRole: 'advisor', action: 'advisor_not_delivered' }, [req.user.id]);
    return res.json({ contract: updated });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Contrato no encontrado.' });
    console.error('[POST /contracts/:id/not-delivered] error:', err);
    return res.status(500).json({ error: 'No se pudo enviar a Regularización.' });
  }
});

router.post('/:id/extend', requireAuth, requireRole('advisor'), async (req, res) => {
  try {
    const days = Number(req.body?.days);
    if (!Number.isInteger(days) || !ALLOWED_EXTEND_DAYS.includes(days)) {
      return res.status(400).json({ error: 'Solo se permite alargar entre +1 y +4 días.' });
    }

    const current = db.getContractById(req.params.id);
    if (!current) return res.status(404).json({ error: 'Contrato no encontrado.' });
    if (current.advisorId !== req.user.id) {
      return res.status(403).json({ error: 'Este contrato no está asignado a tu usuario.' });
    }
    if (current.status !== 'not_delivered') {
      return res.status(409).json({ error: 'Solo se puede alargar fecha en contratos en Regularización.' });
    }
    const used = Number(current.extensions) || 0;
    if (used >= MAX_EXTENSIONS) {
      return res.status(409).json({ error: 'Límite de ampliaciones alcanzado (2/2). Coordina con el administrador.' });
    }

    const { updated, audit } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const idx = store.contracts.findIndex((c) => c.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const c = store.contracts[idx];
      const baseIso = isValidIsoDate(c.nextDate) ? c.nextDate : getTodayIso();
      const nextDate = addDaysIso(baseIso, days);
      const newExtensions = (Number(c.extensions) || 0) + 1;
      const next = {
        ...c,
        prevSnapshot: makeSnapshot(c),
        nextDate,
        extensions: newExtensions,
        updatedAt: getNowTimeStr(),
        updatedAtMs: Date.now()
      };
      store.contracts[idx] = next;
      const aud = pushAudit({
        contractId: c.clientName,
        actor: `@${req.user.username}`,
        role: 'advisor',
        detail: `Alargó fecha +${days}d hasta ${formatShortDate(nextDate)} (${newExtensions}/${MAX_EXTENSIONS}).`
      });
      return { updated: next, audit: aud };
    });

    broadcast('contract_updated', { contract: updated, audit, actorRole: 'advisor', action: 'advisor_extended' }, [req.user.id]);
    return res.json({ contract: updated });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Contrato no encontrado.' });
    console.error('[POST /contracts/:id/extend] error:', err);
    return res.status(500).json({ error: 'No se pudo ampliar la fecha.' });
  }
});

router.post('/:id/undo', requireAuth, requireRole('advisor'), async (req, res) => {
  try {
    const mode = String(req.body?.mode || 'auto');
    const current = db.getContractById(req.params.id);
    if (!current) return res.status(404).json({ error: 'Contrato no encontrado.' });
    if (current.advisorId !== req.user.id) {
      return res.status(403).json({ error: 'Este contrato no está asignado a tu usuario.' });
    }

    const { updated, audit, label } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const idx = store.contracts.findIndex((c) => c.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const c = store.contracts[idx];
      const prev = c.prevSnapshot;
      const hasDateUndo = c.status === 'not_delivered' && prev && prev.status === 'not_delivered';
      const deliveredFromReg = c.status === 'delivered' && prev && prev.status === 'not_delivered';

      let target;
      let lbl;
      if (mode === 'prev' && prev) {
        target = prev;
        lbl = 'acción deshecha';
      } else if (mode === 'date' && hasDateUndo) {
        target = prev;
        lbl = 'ampliación de fecha deshecha';
      } else if (mode === 'auto' && deliveredFromReg) {
        target = prev;
        lbl = 'devuelto a Regularización';
      } else if (mode === 'auto' && hasDateUndo) {
        target = prev;
        lbl = 'ampliación de fecha deshecha';
      } else {
        target = { status: 'pending', channel: '', reason: '', nextDate: '', extensions: 0, updatedAt: '' };
        lbl = 'devuelto a Pendientes';
      }

      const next = {
        ...c,
        status: target.status || 'pending',
        channel: target.channel || '',
        reason: target.reason || '',
        nextDate: target.nextDate || '',
        extensions: Number(target.extensions) || 0,
        updatedAt: target.updatedAt || getNowTimeStr(),
        prevSnapshot: null,
        updatedAtMs: Date.now()
      };
      store.contracts[idx] = next;
      const aud = pushAudit({
        contractId: c.clientName,
        actor: `@${req.user.username}`,
        role: 'advisor',
        detail: `Deshizo acción: ${lbl}.`
      });
      return { updated: next, audit: aud, label: lbl };
    });

    broadcast('contract_updated', { contract: updated, audit, actorRole: 'advisor', action: 'advisor_undo' }, [req.user.id]);
    return res.json({ contract: updated, label });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Contrato no encontrado.' });
    console.error('[POST /contracts/:id/undo] error:', err);
    return res.status(500).json({ error: 'No se pudo deshacer la acción.' });
  }
});

// =========================================================================
// OPERACIONES EXCLUSIVAS DEL SUPER USUARIO (EDICIÓN COMPLETA)
// =========================================================================

function validateSuperContractPayload(body) {
  const clientName = String(body?.clientName || '').trim();
  const dni = String(body?.dni || '').trim();
  const plan = String(body?.plan || '').trim();
  const advisorId = String(body?.advisorId || '').trim();
  const status = String(body?.status || 'pending');
  const dueDate = isValidIsoDate(body?.dueDate) ? body.dueDate : getTodayIso();
  const urgent = Boolean(body?.urgent);

  if (!clientName || !dni || !plan || !advisorId) {
    return { error: 'Cliente, DNI/RUC, Plan y Asesor son obligatorios.' };
  }
  if (!['pending', 'delivered', 'not_delivered'].includes(status)) {
    return { error: 'Estado de contrato inválido.' };
  }

  let channel = '';
  let reason = '';
  let nextDate = '';
  let extensions = 0;

  if (status === 'delivered') {
    channel = String(body?.channel || DELIVERY_CHANNELS[0]).trim();
    if (!DELIVERY_CHANNELS.includes(channel)) return { error: 'Canal de entrega no permitido.' };
  } else if (status === 'not_delivered') {
    reason = String(body?.reason || NOT_DELIVERED_REASONS[0]).trim();
    if (!NOT_DELIVERED_REASONS.includes(reason)) return { error: 'Motivo de no entrega no permitido.' };
    nextDate = isValidIsoDate(body?.nextDate) ? body.nextDate : addDaysIso(getTodayIso(), 1);
    extensions = Math.max(0, Math.min(MAX_EXTENSIONS, Number(body?.extensions) || 0));
  }

  return {
    data: {
      advisorId,
      clientName: clientName.slice(0, 140),
      dni: dni.slice(0, 20),
      plan: plan.slice(0, 100),
      dueDate,
      urgent,
      status,
      channel,
      reason,
      nextDate,
      extensions
    }
  };
}

router.post('/', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const parsed = validateSuperContractPayload(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    const adv = db.getUserById(parsed.data.advisorId);
    if (!adv) return res.status(400).json({ error: 'El asesor seleccionado no existe.' });

    const customId = req.body?.restoreId && /^CTR-\d+$/.test(String(req.body.restoreId))
      ? String(req.body.restoreId)
      : null;

    const { contract, audit } = await db.mutate(['contracts', 'audit', '_system'], ({ store, nextId, pushAudit }) => {
      const id = customId || nextId('contract');
      const doc = {
        id,
        ...parsed.data,
        updatedAt: getNowTimeStr(),
        prevSnapshot: null,
        createdAtMs: Number(req.body?.createdAtMs) || Date.now(),
        updatedAtMs: Date.now()
      };
      store.contracts.unshift(doc);
      const aud = pushAudit({
        contractId: doc.clientName,
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: customId
          ? `Restauró contrato de ${doc.clientName} (Deshacer).`
          : `Creó contrato para ${doc.clientName} asignado a @${adv.username}.`
      });
      return { contract: doc, audit: aud };
    });

    broadcast('contract_created', {
      contract,
      audit,
      actorRole: 'super',
      action: customId ? 'super_restored' : 'super_created'
    }, [contract.advisorId]);

    if (contract.status === 'pending' || contract.status === 'not_delivered') {
      await sendPushWakeup(
        contract.advisorId,
        contract.status === 'not_delivered' ? 'regularization' : 'pending'
      ).catch(() => {});
    }
    return res.status(201).json({ contract });
  } catch (err) {
    console.error('[POST /contracts] error:', err);
    return res.status(500).json({ error: 'No se pudo crear el contrato.' });
  }
});

router.post('/bulk', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length || items.length > 200) {
      return res.status(400).json({ error: 'Envía entre 1 y 200 filas para importar.' });
    }
    const dueDate = isValidIsoDate(req.body?.dueDate) ? req.body.dueDate : getTodayIso();
    const urgent = Boolean(req.body?.urgent);

    const advisors = db.getUsers().filter((u) => u.role === 'advisor');
    if (!advisors.length) return res.status(400).json({ error: 'No hay asesores registrados.' });

    const defaultAdv = advisors.find((a) => a.active !== false) || advisors[0];
    const byUsername = new Map(advisors.map((a) => [String(a.username).toLowerCase(), a]));

    const { created, affectedAdvisors, audit } = await db.mutate(['contracts', 'audit', '_system'], ({ store, nextId, pushAudit }) => {
      const added = [];
      const affected = new Set();
      const nowTime = getNowTimeStr();
      const baseMs = Date.now();

      for (let i = 0; i < items.length; i++) {
        const row = items[i] || {};
        const clientName = String(row.clientName || '').trim();
        const dni = String(row.dni || '').trim();
        if (!clientName || !dni) continue;
        const plan = String(row.plan || 'Plan Claro').trim();
        const uname = String(row.advisorUsername || '').trim().toLowerCase().replace(/^@/, '');
        const adv = byUsername.get(uname) || defaultAdv;

        const doc = {
          id: nextId('contract'),
          advisorId: adv.id,
          clientName: clientName.slice(0, 140),
          dni: dni.slice(0, 20),
          plan: plan.slice(0, 100),
          dueDate,
          urgent,
          status: 'pending',
          channel: '',
          reason: '',
          nextDate: '',
          extensions: 0,
          updatedAt: nowTime,
          prevSnapshot: null,
          createdAtMs: baseMs + i,
          updatedAtMs: baseMs + i
        };
        store.contracts.unshift(doc);
        added.push(doc);
        affected.add(adv.id);
      }

      if (!added.length) throw new Error('EMPTY_BULK');
      const aud = pushAudit({
        contractId: 'LOTE',
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: `Importó ${added.length} contratos masivamente (vence ${formatShortDate(dueDate)}).`
      });
      return { created: added, affectedAdvisors: Array.from(affected), audit: aud };
    });

    broadcast('contracts_bulk', { count: created.length, audit, actorRole: 'super', action: 'super_bulk_created' }, affectedAdvisors);
    await sendPushWakeup(affectedAdvisors, 'pending').catch(() => {});
    return res.status(201).json({ contracts: created, createdIds: created.map((c) => c.id) });
  } catch (err) {
    if (err.message === 'EMPTY_BULK') {
      return res.status(400).json({ error: 'No se reconocieron filas válidas (requiere Cliente y DNI/RUC).' });
    }
    console.error('[POST /contracts/bulk] error:', err);
    return res.status(500).json({ error: 'Error al importar lote de contratos.' });
  }
});

router.post('/bulk-delete', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? new Set(req.body.ids.map(String).slice(0, 200)) : new Set();
    if (!ids.size) return res.status(400).json({ error: 'Debes indicar los IDs a eliminar.' });

    const { count, affectedAdvisors, audit } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const affected = new Set();
      let removed = 0;
      store.contracts = store.contracts.filter((c) => {
        if (ids.has(c.id)) {
          affected.add(c.advisorId);
          removed += 1;
          return false;
        }
        return true;
      });
      const aud = pushAudit({
        contractId: 'LOTE',
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: `Deshizo importación masiva (${removed} contrato(s) removidos).`
      });
      return { count: removed, affectedAdvisors: Array.from(affected), audit: aud };
    });

    broadcast('contracts_bulk', { count, audit, actorRole: 'super', action: 'super_bulk_deleted' }, affectedAdvisors);
    return res.json({ deletedCount: count });
  } catch (err) {
    console.error('[POST /contracts/bulk-delete] error:', err);
    return res.status(500).json({ error: 'No se pudo revertir el lote.' });
  }
});

router.post('/reassign', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? new Set(req.body.ids.map(String).slice(0, 200)) : new Set();
    const advisorId = String(req.body?.advisorId || '').trim();
    if (!ids.size || !advisorId) {
      return res.status(400).json({ error: 'Debes seleccionar contratos y un asesor destino.' });
    }

    const adv = db.getUserById(advisorId);
    if (!adv || adv.role !== 'advisor') {
      return res.status(400).json({ error: 'Asesor destino no válido.' });
    }

    const { previousAssignments, affectedAdvisors, audit, hasReg } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const affected = new Set([advisorId]);
      const prevList = [];
      let anyReg = false;
      let firstClient = '';
      const nowTime = getNowTimeStr();
      const nowMs = Date.now();

      for (const c of store.contracts) {
        if (ids.has(c.id)) {
          affected.add(c.advisorId);
          if (!firstClient) firstClient = c.clientName;
          if (c.status === 'not_delivered') anyReg = true;
          prevList.push({ id: c.id, advisorId: c.advisorId });
          c.advisorId = advisorId;
          c.updatedAt = nowTime;
          c.updatedAtMs = nowMs;
        }
      }
      if (!prevList.length) throw new Error('NONE_FOUND');
      const aud = pushAudit({
        contractId: prevList.length === 1 ? firstClient : 'LOTE',
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: `Reasignó ${prevList.length} contrato(s) a @${adv.username}.`
      });
      return { previousAssignments: prevList, affectedAdvisors: Array.from(affected), audit: aud, hasReg: anyReg };
    });

    broadcast('contracts_reassigned', {
      count: previousAssignments.length,
      targetAdvisorId: advisorId,
      audit,
      actorRole: 'super',
      action: 'super_reassigned'
    }, affectedAdvisors);
    await sendPushWakeup(advisorId, hasReg ? 'regularization' : 'pending').catch(() => {});
    return res.json({ updatedCount: previousAssignments.length, previousAssignments });
  } catch (err) {
    if (err.message === 'NONE_FOUND') return res.status(404).json({ error: 'No se encontraron contratos válidos.' });
    console.error('[POST /contracts/reassign] error:', err);
    return res.status(500).json({ error: 'No se pudo reasignar los contratos.' });
  }
});

router.post('/restore-assignments', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const assignments = Array.isArray(req.body?.assignments) ? req.body.assignments.slice(0, 200) : [];
    if (!assignments.length) return res.status(400).json({ error: 'Sin asignaciones para restaurar.' });

    const { affectedAdvisors, audit } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const affected = new Set();
      const map = new Map(assignments.map((a) => [String(a.id), String(a.advisorId)]));
      const nowTime = getNowTimeStr();
      const nowMs = Date.now();

      for (const c of store.contracts) {
        if (map.has(c.id)) {
          affected.add(c.advisorId);
          c.advisorId = map.get(c.id);
          affected.add(c.advisorId);
          c.updatedAt = nowTime;
          c.updatedAtMs = nowMs;
        }
      }
      const aud = pushAudit({
        contractId: 'LOTE',
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: `Deshizo reasignación de ${assignments.length} contrato(s).`
      });
      return { affectedAdvisors: Array.from(affected), audit: aud };
    });

    broadcast('contracts_reassigned', {
      count: assignments.length,
      audit,
      actorRole: 'super',
      action: 'super_restored_assignments'
    }, affectedAdvisors);
    await sendPushWakeup(affectedAdvisors, 'pending').catch(() => {});
    return res.json({ ok: true });
  } catch (err) {
    console.error('[POST /contracts/restore-assignments] error:', err);
    return res.status(500).json({ error: 'No se pudo restaurar la asignación anterior.' });
  }
});

router.put('/:id', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const current = db.getContractById(req.params.id);
    if (!current) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const parsed = validateSuperContractPayload(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    const adv = db.getUserById(parsed.data.advisorId);
    if (!adv) return res.status(400).json({ error: 'El asesor seleccionado no existe.' });

    const { updated, previous, audit } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const idx = store.contracts.findIndex((c) => c.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const prev = { ...store.contracts[idx] };
      const next = {
        ...prev,
        ...parsed.data,
        updatedAt: req.body?.isUndo && req.body?.updatedAt ? String(req.body.updatedAt) : getNowTimeStr(),
        updatedAtMs: Date.now()
      };
      store.contracts[idx] = next;
      const aud = pushAudit({
        contractId: next.clientName,
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: req.body?.isUndo
          ? `Deshizo cambios en contrato de ${next.clientName}.`
          : `Editó contrato (Estado: ${next.status}, Asesor: @${adv.username}).`
      });
      return { updated: next, previous: prev, audit: aud };
    });

    broadcast('contract_updated', {
      contract: updated,
      audit,
      previousStatus: previous.status,
      previousAdvisorId: previous.advisorId,
      actorRole: 'super',
      action: req.body?.isUndo ? 'super_undo' : 'super_updated'
    }, [previous.advisorId, updated.advisorId]);

    const changedAdvisor = previous.advisorId !== updated.advisorId;
    const changedStatus = previous.status !== updated.status;
    const changedNextDate = updated.status === 'not_delivered' && previous.nextDate !== updated.nextDate;
    if ((updated.status === 'pending' || updated.status === 'not_delivered') && (changedAdvisor || changedStatus || changedNextDate)) {
      await sendPushWakeup(
        updated.advisorId,
        updated.status === 'not_delivered' ? 'regularization' : 'pending'
      ).catch(() => {});
    }
    return res.json({ contract: updated, previous });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Contrato no encontrado.' });
    console.error('[PUT /contracts/:id] error:', err);
    return res.status(500).json({ error: 'No se pudo actualizar el contrato.' });
  }
});

router.delete('/:id', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const current = db.getContractById(req.params.id);
    if (!current) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const { deleted, audit } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const idx = store.contracts.findIndex((c) => c.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const del = store.contracts[idx];
      store.contracts.splice(idx, 1);
      const aud = pushAudit({
        contractId: del.clientName,
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: `Eliminó contrato de ${del.clientName}.`
      });
      return { deleted: del, audit: aud };
    });

    broadcast('contract_deleted', { contractId: deleted.id, audit, actorRole: 'super', action: 'super_deleted' }, [deleted.advisorId]);
    return res.json({ deleted });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Contrato no encontrado.' });
    console.error('[DELETE /contracts/:id] error:', err);
    return res.status(500).json({ error: 'No se pudo eliminar el contrato.' });
  }
});

router.post('/:id/authorize-date', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const nextDate = String(req.body?.nextDate || '').trim();
    const resetCounter = Boolean(req.body?.resetCounter);
    if (!isValidIsoDate(nextDate)) {
      return res.status(400).json({ error: 'Fecha compromiso inválida (formato YYYY-MM-DD).' });
    }

    const current = db.getContractById(req.params.id);
    if (!current) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const { updated, previous, audit } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const idx = store.contracts.findIndex((c) => c.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const prev = { ...store.contracts[idx] };
      const next = {
        ...prev,
        status: 'not_delivered',
        nextDate,
        extensions: resetCounter ? 0 : Number(prev.extensions) || 0,
        updatedAt: getNowTimeStr(),
        updatedAtMs: Date.now()
      };
      store.contracts[idx] = next;
      const aud = pushAudit({
        contractId: prev.clientName,
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: `Autorizó nueva fecha ${formatShortDate(nextDate)}${resetCounter ? ' y desbloqueó contador (0/2)' : ''}.`
      });
      return { updated: next, previous: prev, audit: aud };
    });

    broadcast('contract_updated', {
      contract: updated,
      audit,
      previousStatus: previous.status,
      actorRole: 'super',
      action: 'super_authorized_date'
    }, [previous.advisorId]);
    await sendPushWakeup(previous.advisorId, 'regularization').catch(() => {});
    return res.json({ contract: updated, previous });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Contrato no encontrado.' });
    console.error('[POST /contracts/:id/authorize-date] error:', err);
    return res.status(500).json({ error: 'No se pudo autorizar la nueva fecha.' });
  }
});

router.post('/:id/force-deliver', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const channel = String(req.body?.channel || '').trim();
    if (!DELIVERY_CHANNELS.includes(channel)) {
      return res.status(400).json({ error: 'Canal de entrega no permitido.' });
    }

    const current = db.getContractById(req.params.id);
    if (!current) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const { updated, previous, audit } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const idx = store.contracts.findIndex((c) => c.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const prev = { ...store.contracts[idx] };
      const next = {
        ...prev,
        status: 'delivered',
        channel,
        reason: '',
        nextDate: '',
        extensions: 0,
        prevSnapshot: null,
        updatedAt: getNowTimeStr(),
        updatedAtMs: Date.now()
      };
      store.contracts[idx] = next;
      const aud = pushAudit({
        contractId: prev.clientName,
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: `Regularizó y cerró como Entregado (${channel}).`
      });
      return { updated: next, previous: prev, audit: aud };
    });

    broadcast('contract_updated', {
      contract: updated,
      audit,
      previousStatus: previous.status,
      actorRole: 'super',
      action: 'super_force_delivered'
    }, [previous.advisorId]);
    return res.json({ contract: updated, previous });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Contrato no encontrado.' });
    console.error('[POST /contracts/:id/force-deliver] error:', err);
    return res.status(500).json({ error: 'No se pudo cerrar el contrato.' });
  }
});

router.post('/:id/return-pending', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const current = db.getContractById(req.params.id);
    if (!current) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const { updated, previous, audit } = await db.mutate(['contracts', 'audit'], ({ store, pushAudit }) => {
      const idx = store.contracts.findIndex((c) => c.id === req.params.id);
      if (idx === -1) throw new Error('NOT_FOUND');
      const prev = { ...store.contracts[idx] };
      const next = {
        ...prev,
        status: 'pending',
        channel: '',
        reason: '',
        nextDate: '',
        extensions: 0,
        prevSnapshot: null,
        updatedAt: getNowTimeStr(),
        updatedAtMs: Date.now()
      };
      store.contracts[idx] = next;
      const aud = pushAudit({
        contractId: prev.clientName,
        actor: 'SUPER ADMIN',
        role: 'super',
        detail: 'Devolvió contrato desde Regularización a Pendientes.'
      });
      return { updated: next, previous: prev, audit: aud };
    });

    broadcast('contract_updated', {
      contract: updated,
      audit,
      previousStatus: previous.status,
      actorRole: 'super',
      action: 'super_returned_pending'
    }, [previous.advisorId]);
    await sendPushWakeup(previous.advisorId, 'pending').catch(() => {});
    return res.json({ contract: updated, previous });
  } catch (err) {
    if (err.message === 'NOT_FOUND') return res.status(404).json({ error: 'Contrato no encontrado.' });
    console.error('[POST /contracts/:id/return-pending] error:', err);
    return res.status(500).json({ error: 'No se pudo devolver a Pendientes.' });
  }
});

module.exports = router;
