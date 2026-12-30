'use strict';

const express = require('express');
const { db, collections, nextSequenceId, addAuditEntry } = require('../db');
const { requireAuth, requireRole } = require('../auth');
const { broadcast } = require('../sse');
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
  return list.sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0));
}

// GET /contracts — asesor ve solo los suyos; super usuario ve todos
router.get('/', requireAuth, async (req, res) => {
  try {
    let snap;
    if (req.user.role === 'advisor') {
      snap = await collections.contracts.where('advisorId', '==', req.user.id).get();
    } else {
      snap = await collections.contracts.get();
    }
    const contracts = sortContracts(snap.docs.map((d) => d.data()));
    return res.json({ contracts, todayIso: getTodayIso() });
  } catch (err) {
    console.error('[GET /contracts] error:', err);
    return res.status(500).json({ error: 'No se pudieron obtener los contratos.' });
  }
});

// =========================================================================
// ACCIONES EXCLUSIVAS DEL ASESOR (SOLO CLIC, SIN EDICIÓN DE DATOS)
// =========================================================================

// POST /contracts/:id/deliver
router.post('/:id/deliver', requireAuth, requireRole('advisor'), async (req, res) => {
  try {
    const channel = String(req.body?.channel || '').trim();
    if (!DELIVERY_CHANNELS.includes(channel)) {
      return res.status(400).json({ error: 'Canal de entrega no permitido.' });
    }

    const ref = collections.contracts.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const current = snap.data();
    if (current.advisorId !== req.user.id) {
      return res.status(403).json({ error: 'Este contrato no está asignado a tu usuario.' });
    }
    if (current.status === 'delivered') {
      return res.status(409).json({ error: 'Este contrato ya figura como Entregado.' });
    }

    const wasReg = current.status === 'not_delivered';
    const updated = {
      ...current,
      prevSnapshot: makeSnapshot(current),
      status: 'delivered',
      channel,
      reason: '',
      updatedAt: getNowTimeStr(),
      updatedAtMs: Date.now()
    };

    await ref.set(updated);
    const audit = await addAuditEntry({
      contractId: current.id,
      actor: `@${req.user.username}`,
      role: 'advisor',
      detail: wasReg
        ? `Regularizó y marcó como Entregado (${channel}).`
        : `Marcó como Entregado (${channel}).`
    });

    broadcast('contract_updated', { contract: updated, audit }, [req.user.id]);
    return res.json({ contract: updated });
  } catch (err) {
    console.error('[POST /contracts/:id/deliver] error:', err);
    return res.status(500).json({ error: 'No se pudo registrar la entrega.' });
  }
});

// POST /contracts/:id/not-delivered
router.post('/:id/not-delivered', requireAuth, requireRole('advisor'), async (req, res) => {
  try {
    const reason = String(req.body?.reason || '').trim();
    if (!NOT_DELIVERED_REASONS.includes(reason)) {
      return res.status(400).json({ error: 'Motivo de no entrega no permitido.' });
    }

    const ref = collections.contracts.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const current = snap.data();
    if (current.advisorId !== req.user.id) {
      return res.status(403).json({ error: 'Este contrato no está asignado a tu usuario.' });
    }
    if (current.status !== 'pending') {
      return res.status(409).json({ error: 'Solo contratos pendientes pueden enviarse a Regularización.' });
    }

    const nextDate = addDaysIso(getTodayIso(), 1);
    const updated = {
      ...current,
      prevSnapshot: makeSnapshot(current),
      status: 'not_delivered',
      channel: '',
      reason,
      nextDate,
      extensions: 0,
      updatedAt: getNowTimeStr(),
      updatedAtMs: Date.now()
    };

    await ref.set(updated);
    const audit = await addAuditEntry({
      contractId: current.id,
      actor: `@${req.user.username}`,
      role: 'advisor',
      detail: `Reportó No entregó (${reason}). Compromiso: ${formatShortDate(nextDate)}.`
    });

    broadcast('contract_updated', { contract: updated, audit }, [req.user.id]);
    return res.json({ contract: updated });
  } catch (err) {
    console.error('[POST /contracts/:id/not-delivered] error:', err);
    return res.status(500).json({ error: 'No se pudo enviar a Regularización.' });
  }
});

// POST /contracts/:id/extend — Alargar fecha (+1, +2, +3 o +4 días, máx. 2 veces)
router.post('/:id/extend', requireAuth, requireRole('advisor'), async (req, res) => {
  try {
    const days = Number(req.body?.days);
    if (!Number.isInteger(days) || !ALLOWED_EXTEND_DAYS.includes(days)) {
      return res.status(400).json({ error: 'Solo se permite alargar entre +1 y +4 días.' });
    }

    const ref = collections.contracts.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const current = snap.data();
    if (current.advisorId !== req.user.id) {
      return res.status(403).json({ error: 'Este contrato no está asignado a tu usuario.' });
    }
    if (current.status !== 'not_delivered') {
      return res.status(409).json({ error: 'Solo se puede alargar fecha en contratos en Regularización.' });
    }

    const used = Number(current.extensions) || 0;
    if (used >= MAX_EXTENSIONS) {
      return res.status(409).json({ error: 'Límite de ampliaciones alcanzado (2/2). Coordina con tu supervisor.' });
    }

    const baseIso = isValidIsoDate(current.nextDate) ? current.nextDate : getTodayIso();
    const nextDate = addDaysIso(baseIso, days);
    const newExtensions = used + 1;

    const updated = {
      ...current,
      prevSnapshot: makeSnapshot(current),
      nextDate,
      extensions: newExtensions,
      updatedAt: getNowTimeStr(),
      updatedAtMs: Date.now()
    };

    await ref.set(updated);
    const audit = await addAuditEntry({
      contractId: current.id,
      actor: `@${req.user.username}`,
      role: 'advisor',
      detail: `Alargó fecha +${days}d hasta ${formatShortDate(nextDate)} (${newExtensions}/${MAX_EXTENSIONS}).`
    });

    broadcast('contract_updated', { contract: updated, audit }, [req.user.id]);
    return res.json({ contract: updated });
  } catch (err) {
    console.error('[POST /contracts/:id/extend] error:', err);
    return res.status(500).json({ error: 'No se pudo ampliar la fecha.' });
  }
});

// POST /contracts/:id/undo — Deshacer última acción del asesor
router.post('/:id/undo', requireAuth, requireRole('advisor'), async (req, res) => {
  try {
    const mode = String(req.body?.mode || 'auto'); // 'prev' | 'date' | 'pending' | 'auto'
    const ref = collections.contracts.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const current = snap.data();
    if (current.advisorId !== req.user.id) {
      return res.status(403).json({ error: 'Este contrato no está asignado a tu usuario.' });
    }

    const prev = current.prevSnapshot;
    const hasDateUndo = current.status === 'not_delivered' && prev && prev.status === 'not_delivered';
    const deliveredFromReg = current.status === 'delivered' && prev && prev.status === 'not_delivered';

    let target;
    let label;

    if (mode === 'prev' && prev) {
      target = prev;
      label = 'acción deshecha';
    } else if (mode === 'date' && hasDateUndo) {
      target = prev;
      label = 'ampliación de fecha deshecha';
    } else if (mode === 'auto' && deliveredFromReg) {
      target = prev;
      label = 'devuelto a Regularización';
    } else if (mode === 'auto' && hasDateUndo) {
      target = prev;
      label = 'ampliación de fecha deshecha';
    } else {
      target = { status: 'pending', channel: '', reason: '', nextDate: '', extensions: 0, updatedAt: '' };
      label = 'devuelto a Pendientes';
    }

    const updated = {
      ...current,
      status: target.status || 'pending',
      channel: target.channel || '',
      reason: target.reason || '',
      nextDate: target.nextDate || '',
      extensions: Number(target.extensions) || 0,
      updatedAt: target.updatedAt || getNowTimeStr(),
      prevSnapshot: null,
      updatedAtMs: Date.now()
    };

    await ref.set(updated);
    const audit = await addAuditEntry({
      contractId: current.id,
      actor: `@${req.user.username}`,
      role: 'advisor',
      detail: `Deshizo acción: ${label}.`
    });

    broadcast('contract_updated', { contract: updated, audit }, [req.user.id]);
    return res.json({ contract: updated, label });
  } catch (err) {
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
    if (!DELIVERY_CHANNELS.includes(channel)) {
      return { error: 'Canal de entrega no permitido.' };
    }
  } else if (status === 'not_delivered') {
    reason = String(body?.reason || NOT_DELIVERED_REASONS[0]).trim();
    if (!NOT_DELIVERED_REASONS.includes(reason)) {
      return { error: 'Motivo de no entrega no permitido.' };
    }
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

// POST /contracts — crear contrato (o restaurar uno eliminado al deshacer)
router.post('/', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const parsed = validateSuperContractPayload(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    const advSnap = await collections.users.doc(parsed.data.advisorId).get();
    if (!advSnap.exists) return res.status(400).json({ error: 'El asesor seleccionado no existe.' });
    const adv = advSnap.data();

    const customId = req.body?.restoreId && /^CTR-\d+$/.test(String(req.body.restoreId))
      ? String(req.body.restoreId)
      : null;
    const id = customId || (await nextSequenceId('contract'));

    const contract = {
      id,
      ...parsed.data,
      updatedAt: getNowTimeStr(),
      prevSnapshot: null,
      createdAtMs: Number(req.body?.createdAtMs) || Date.now(),
      updatedAtMs: Date.now()
    };

    await collections.contracts.doc(id).set(contract);
    const audit = await addAuditEntry({
      contractId: id,
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: customId
        ? `Restauró contrato ${id} de ${contract.clientName} (Deshacer).`
        : `Creó contrato para ${contract.clientName} asignado a @${adv.username}.`
    });

    broadcast('contract_created', { contract, audit }, [contract.advisorId]);
    return res.status(201).json({ contract });
  } catch (err) {
    console.error('[POST /contracts] error:', err);
    return res.status(500).json({ error: 'No se pudo crear el contrato.' });
  }
});

// POST /contracts/bulk — importación masiva CSV
router.post('/bulk', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length || items.length > 200) {
      return res.status(400).json({ error: 'Envía entre 1 y 200 filas para importar.' });
    }
    const dueDate = isValidIsoDate(req.body?.dueDate) ? req.body.dueDate : getTodayIso();
    const urgent = Boolean(req.body?.urgent);

    const advisorsSnap = await collections.users.where('role', '==', 'advisor').get();
    const advisors = advisorsSnap.docs.map((d) => d.data());
    if (!advisors.length) {
      return res.status(400).json({ error: 'No hay asesores registrados para asignar el lote.' });
    }

    const defaultAdv = advisors.find((a) => a.active !== false) || advisors[0];
    const byUsername = new Map(advisors.map((a) => [String(a.username).toLowerCase(), a]));

    const created = [];
    const affectedAdvisors = new Set();
    const batch = db.batch();
    const nowTime = getNowTimeStr();
    const baseMs = Date.now();

    for (let i = 0; i < items.length; i++) {
      const row = items[i] || {};
      const clientName = String(row.clientName || '').trim();
      const dni = String(row.dni || '').trim();
      if (!clientName || !dni) continue;

      const plan = String(row.plan || 'Postpago Max 69.90').trim();
      const uname = String(row.advisorUsername || '').trim().toLowerCase().replace(/^@/, '');
      const adv = byUsername.get(uname) || defaultAdv;

      const id = await nextSequenceId('contract');
      const doc = {
        id,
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
      batch.set(collections.contracts.doc(id), doc);
      created.push(doc);
      affectedAdvisors.add(adv.id);
    }

    if (!created.length) {
      return res.status(400).json({ error: 'No se reconocieron filas válidas (requiere Cliente y DNI/RUC).' });
    }

    await batch.commit();
    const audit = await addAuditEntry({
      contractId: 'LOTE',
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: `Importó ${created.length} contratos masivamente (vence ${formatShortDate(dueDate)}).`
    });

    broadcast('contracts_bulk', { count: created.length, audit }, Array.from(affectedAdvisors));
    return res.status(201).json({
      contracts: created,
      createdIds: created.map((c) => c.id)
    });
  } catch (err) {
    console.error('[POST /contracts/bulk] error:', err);
    return res.status(500).json({ error: 'Error al importar lote de contratos.' });
  }
});

// POST /contracts/bulk-delete — usado para deshacer una importación masiva
router.post('/bulk-delete', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 200) : [];
    if (!ids.length) return res.status(400).json({ error: 'Debes indicar los IDs a eliminar.' });

    const affectedAdvisors = new Set();
    const batch = db.batch();
    let count = 0;

    for (const id of ids) {
      const ref = collections.contracts.doc(id);
      const snap = await ref.get();
      if (snap.exists) {
        affectedAdvisors.add(snap.data().advisorId);
        batch.delete(ref);
        count += 1;
      }
    }

    if (count > 0) await batch.commit();
    const audit = await addAuditEntry({
      contractId: 'LOTE',
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: `Deshizo importación masiva (${count} contrato(s) removidos).`
    });

    broadcast('contracts_bulk', { count, audit }, Array.from(affectedAdvisors));
    return res.json({ deletedCount: count });
  } catch (err) {
    console.error('[POST /contracts/bulk-delete] error:', err);
    return res.status(500).json({ error: 'No se pudo revertir el lote.' });
  }
});

// POST /contracts/reassign — reasignación individual o masiva
router.post('/reassign', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 200) : [];
    const advisorId = String(req.body?.advisorId || '').trim();
    if (!ids.length || !advisorId) {
      return res.status(400).json({ error: 'Debes seleccionar contratos y un asesor destino.' });
    }

    const advSnap = await collections.users.doc(advisorId).get();
    if (!advSnap.exists || advSnap.data().role !== 'advisor') {
      return res.status(400).json({ error: 'Asesor destino no válido.' });
    }
    const adv = advSnap.data();

    const affectedAdvisors = new Set([advisorId]);
    const previousAssignments = [];
    const batch = db.batch();
    const nowTime = getNowTimeStr();
    const nowMs = Date.now();

    for (const id of ids) {
      const ref = collections.contracts.doc(id);
      const snap = await ref.get();
      if (!snap.exists) continue;
      const prevAdvId = snap.data().advisorId;
      affectedAdvisors.add(prevAdvId);
      previousAssignments.push({ id, advisorId: prevAdvId });
      batch.update(ref, { advisorId, updatedAt: nowTime, updatedAtMs: nowMs });
    }

    if (!previousAssignments.length) {
      return res.status(404).json({ error: 'No se encontraron contratos válidos para reasignar.' });
    }

    await batch.commit();
    const audit = await addAuditEntry({
      contractId: previousAssignments.length === 1 ? previousAssignments[0].id : 'LOTE',
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: `Reasignó ${previousAssignments.length} contrato(s) a @${adv.username}.`
    });

    broadcast('contracts_reassigned', { count: previousAssignments.length, audit }, Array.from(affectedAdvisors));
    return res.json({ updatedCount: previousAssignments.length, previousAssignments });
  } catch (err) {
    console.error('[POST /contracts/reassign] error:', err);
    return res.status(500).json({ error: 'No se pudo reasignar los contratos.' });
  }
});

// POST /contracts/restore-assignments — deshacer reasignación masiva
router.post('/restore-assignments', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const assignments = Array.isArray(req.body?.assignments) ? req.body.assignments.slice(0, 200) : [];
    if (!assignments.length) return res.status(400).json({ error: 'Sin asignaciones para restaurar.' });

    const affectedAdvisors = new Set();
    const batch = db.batch();
    const nowTime = getNowTimeStr();
    const nowMs = Date.now();

    for (const item of assignments) {
      const ref = collections.contracts.doc(String(item.id));
      const snap = await ref.get();
      if (!snap.exists) continue;
      affectedAdvisors.add(snap.data().advisorId);
      affectedAdvisors.add(String(item.advisorId));
      batch.update(ref, { advisorId: String(item.advisorId), updatedAt: nowTime, updatedAtMs: nowMs });
    }

    await batch.commit();
    const audit = await addAuditEntry({
      contractId: 'LOTE',
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: `Deshizo reasignación de ${assignments.length} contrato(s).`
    });

    broadcast('contracts_reassigned', { count: assignments.length, audit }, Array.from(affectedAdvisors));
    return res.json({ ok: true });
  } catch (err) {
    console.error('[POST /contracts/restore-assignments] error:', err);
    return res.status(500).json({ error: 'No se pudo restaurar la asignación anterior.' });
  }
});

// PUT /contracts/:id — edición completa del contrato (también usado para deshacer)
router.put('/:id', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const ref = collections.contracts.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const current = snap.data();
    const parsed = validateSuperContractPayload(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });

    const advSnap = await collections.users.doc(parsed.data.advisorId).get();
    if (!advSnap.exists) return res.status(400).json({ error: 'El asesor seleccionado no existe.' });

    const updated = {
      ...current,
      ...parsed.data,
      updatedAt: req.body?.isUndo && req.body?.updatedAt ? String(req.body.updatedAt) : getNowTimeStr(),
      updatedAtMs: Date.now()
    };

    await ref.set(updated);
    const audit = await addAuditEntry({
      contractId: current.id,
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: req.body?.isUndo
        ? `Deshizo cambios en ${current.id}.`
        : `Editó contrato (Estado: ${updated.status}, Asesor: @${advSnap.data().username}).`
    });

    broadcast('contract_updated', { contract: updated, audit }, [current.advisorId, updated.advisorId]);
    return res.json({ contract: updated, previous: current });
  } catch (err) {
    console.error('[PUT /contracts/:id] error:', err);
    return res.status(500).json({ error: 'No se pudo actualizar el contrato.' });
  }
});

// DELETE /contracts/:id
router.delete('/:id', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const ref = collections.contracts.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const deleted = snap.data();
    await ref.delete();

    const audit = await addAuditEntry({
      contractId: deleted.id,
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: `Eliminó contrato de ${deleted.clientName}.`
    });

    broadcast('contract_deleted', { contractId: deleted.id, audit }, [deleted.advisorId]);
    return res.json({ deleted });
  } catch (err) {
    console.error('[DELETE /contracts/:id] error:', err);
    return res.status(500).json({ error: 'No se pudo eliminar el contrato.' });
  }
});

// POST /contracts/:id/authorize-date — Super Usuario autoriza/desbloquea fecha
router.post('/:id/authorize-date', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const nextDate = String(req.body?.nextDate || '').trim();
    const resetCounter = Boolean(req.body?.resetCounter);

    if (!isValidIsoDate(nextDate)) {
      return res.status(400).json({ error: 'Fecha compromiso inválida (formato YYYY-MM-DD).' });
    }

    const ref = collections.contracts.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const previous = snap.data();
    const updated = {
      ...previous,
      status: 'not_delivered',
      nextDate,
      extensions: resetCounter ? 0 : Number(previous.extensions) || 0,
      updatedAt: getNowTimeStr(),
      updatedAtMs: Date.now()
    };

    await ref.set(updated);
    const audit = await addAuditEntry({
      contractId: previous.id,
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: `Autorizó nueva fecha ${formatShortDate(nextDate)}${resetCounter ? ' y desbloqueó contador (0/2)' : ''}.`
    });

    broadcast('contract_updated', { contract: updated, audit }, [previous.advisorId]);
    return res.json({ contract: updated, previous });
  } catch (err) {
    console.error('[POST /contracts/:id/authorize-date] error:', err);
    return res.status(500).json({ error: 'No se pudo autorizar la nueva fecha.' });
  }
});

// POST /contracts/:id/force-deliver — Super Usuario regulariza y cierra como Entregado
router.post('/:id/force-deliver', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const channel = String(req.body?.channel || '').trim();
    if (!DELIVERY_CHANNELS.includes(channel)) {
      return res.status(400).json({ error: 'Canal de entrega no permitido.' });
    }

    const ref = collections.contracts.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const previous = snap.data();
    const updated = {
      ...previous,
      status: 'delivered',
      channel,
      reason: '',
      nextDate: '',
      extensions: 0,
      prevSnapshot: null,
      updatedAt: getNowTimeStr(),
      updatedAtMs: Date.now()
    };

    await ref.set(updated);
    const audit = await addAuditEntry({
      contractId: previous.id,
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: `Regularizó y cerró como Entregado (${channel}).`
    });

    broadcast('contract_updated', { contract: updated, audit }, [previous.advisorId]);
    return res.json({ contract: updated, previous });
  } catch (err) {
    console.error('[POST /contracts/:id/force-deliver] error:', err);
    return res.status(500).json({ error: 'No se pudo cerrar el contrato.' });
  }
});

// POST /contracts/:id/return-pending — Super Usuario devuelve a Pendientes
router.post('/:id/return-pending', requireAuth, requireRole('super'), async (req, res) => {
  try {
    const ref = collections.contracts.doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'Contrato no encontrado.' });

    const previous = snap.data();
    const updated = {
      ...previous,
      status: 'pending',
      channel: '',
      reason: '',
      nextDate: '',
      extensions: 0,
      prevSnapshot: null,
      updatedAt: getNowTimeStr(),
      updatedAtMs: Date.now()
    };

    await ref.set(updated);
    const audit = await addAuditEntry({
      contractId: previous.id,
      actor: 'SUPER ADMIN',
      role: 'super',
      detail: 'Devolvió contrato desde Regularización a Pendientes.'
    });

    broadcast('contract_updated', { contract: updated, audit }, [previous.advisorId]);
    return res.json({ contract: updated, previous });
  } catch (err) {
    console.error('[POST /contracts/:id/return-pending] error:', err);
    return res.status(500).json({ error: 'No se pudo devolver a Pendientes.' });
  }
});

module.exports = router;
