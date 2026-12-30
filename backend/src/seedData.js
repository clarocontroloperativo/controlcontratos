'use strict';

const { db, collections } = require('./db');
const { hashPassword } = require('./auth');
const { getTodayIso, addDaysIso } = require('./config');

async function buildSeedDocuments() {
  const today = getTodayIso();
  const tomorrow = addDaysIso(today, 1);
  const plusTwo = addDaysIso(today, 2);

  const adminPass = process.env.INITIAL_ADMIN_PASSWORD || 'admin123';
  const advisorPass = process.env.INITIAL_ADVISOR_PASSWORD || '123456';

  const [adminHash, advisorHash] = await Promise.all([
    hashPassword(adminPass),
    hashPassword(advisorPass)
  ]);

  const users = [
    {
      id: 'SUPER-001',
      username: 'superadmin',
      name: 'Ana Rojas',
      dni: '40001122',
      role: 'super',
      zone: 'Lima Centro',
      supervisor: 'Dirección Operativa',
      phone: '999 100 200',
      active: true,
      passwordHash: adminHash,
      createdAtMs: Date.now() - 100_000
    },
    {
      id: 'ADV-1042',
      username: 'cmendoza',
      name: 'Carlos Mendoza Rivas',
      dni: '44891203',
      role: 'advisor',
      zone: 'Lima Norte',
      supervisor: 'Ana Rojas',
      phone: '987 412 301',
      active: true,
      passwordHash: advisorHash,
      createdAtMs: Date.now() - 90_000
    },
    {
      id: 'ADV-1088',
      username: 'lparedes',
      name: 'Lucía Paredes Gómez',
      dni: '71204981',
      role: 'advisor',
      zone: 'Lima Centro',
      supervisor: 'Ana Rojas',
      phone: '991 304 822',
      active: true,
      passwordHash: advisorHash,
      createdAtMs: Date.now() - 80_000
    },
    {
      id: 'ADV-1105',
      username: 'dquispe',
      name: 'Diego Quispe Torres',
      dni: '46109283',
      role: 'advisor',
      zone: 'Lima Sur',
      supervisor: 'Ana Rojas',
      phone: '945 881 209',
      active: true,
      passwordHash: advisorHash,
      createdAtMs: Date.now() - 70_000
    },
    {
      id: 'ADV-1120',
      username: 'vchavez',
      name: 'Valeria Chávez Ríos',
      dni: '72839104',
      role: 'advisor',
      zone: 'Lima Norte',
      supervisor: 'Ana Rojas',
      phone: '962 119 440',
      active: false,
      passwordHash: advisorHash,
      createdAtMs: Date.now() - 60_000
    }
  ];

  const baseNow = Date.now();
  const contracts = [
    {
      id: 'CTR-8841', advisorId: 'ADV-1042',
      clientName: 'María Elena Torres Vega', dni: '45821904', plan: 'Postpago Max 69.90',
      dueDate: today, urgent: true, status: 'pending',
      channel: '', reason: '', nextDate: '', extensions: 0, updatedAt: '08:10',
      prevSnapshot: null, createdAtMs: baseNow - 13_000
    },
    {
      id: 'CTR-8847', advisorId: 'ADV-1042',
      clientName: 'Jorge Luis Ramírez Soto', dni: '71204589', plan: 'Fibra 300 Mbps',
      dueDate: today, urgent: true, status: 'pending',
      channel: '', reason: '', nextDate: '', extensions: 0, updatedAt: '08:25',
      prevSnapshot: null, createdAtMs: baseNow - 12_000
    },
    {
      id: 'CTR-8853', advisorId: 'ADV-1042',
      clientName: 'Inversiones Andinas SAC', dni: '20604518921', plan: 'Corporativo 4 Líneas',
      dueDate: tomorrow, urgent: false, status: 'pending',
      channel: '', reason: '', nextDate: '', extensions: 0, updatedAt: '08:40',
      prevSnapshot: null, createdAtMs: baseNow - 11_000
    },
    {
      id: 'CTR-8859', advisorId: 'ADV-1042',
      clientName: 'Sofía Quispe Alarcón', dni: '73419082', plan: 'Portabilidad Max 55.90',
      dueDate: tomorrow, urgent: false, status: 'pending',
      channel: '', reason: '', nextDate: '', extensions: 0, updatedAt: '08:45',
      prevSnapshot: null, createdAtMs: baseNow - 10_000
    },
    {
      id: 'CTR-8810', advisorId: 'ADV-1042',
      clientName: 'Rosaura Castillo Peña', dni: '09482716', plan: 'Portabilidad Max 55.90',
      dueDate: today, urgent: false, status: 'delivered',
      channel: 'Mesa de Partes / Oficina', reason: '', nextDate: '', extensions: 0, updatedAt: '09:15',
      prevSnapshot: null, createdAtMs: baseNow - 9_000
    },
    {
      id: 'CTR-8795', advisorId: 'ADV-1042',
      clientName: 'Pedro Pablo Huamán Cruz', dni: '41098234', plan: 'Renovación + Plan 79.90',
      dueDate: today, urgent: true, status: 'not_delivered',
      channel: '', reason: 'Falta firma / huella', nextDate: today, extensions: 0, updatedAt: '08:50',
      prevSnapshot: null, createdAtMs: baseNow - 8_000
    },
    {
      id: 'CTR-8782', advisorId: 'ADV-1042',
      clientName: 'Karina Benites Lozano', dni: '47219044', plan: 'Postpago Max 79.90',
      dueDate: plusTwo, urgent: false, status: 'not_delivered',
      channel: '', reason: 'Pendiente de recojo', nextDate: plusTwo, extensions: 1, updatedAt: 'Ayer',
      prevSnapshot: null, createdAtMs: baseNow - 7_000
    },
    {
      id: 'CTR-8860', advisorId: 'ADV-1088',
      clientName: 'Camila Flores Delgado', dni: '74128901', plan: 'Postpago Max 55.90',
      dueDate: today, urgent: false, status: 'delivered',
      channel: 'Entregado al Supervisor', reason: '', nextDate: '', extensions: 0, updatedAt: '09:30',
      prevSnapshot: null, createdAtMs: baseNow - 6_000
    },
    {
      id: 'CTR-8862', advisorId: 'ADV-1088',
      clientName: 'Luis Fernando Salazar', dni: '42901823', plan: 'Fibra 500 Mbps',
      dueDate: tomorrow, urgent: false, status: 'pending',
      channel: '', reason: '', nextDate: '', extensions: 0, updatedAt: '09:10',
      prevSnapshot: null, createdAtMs: baseNow - 5_000
    },
    {
      id: 'CTR-8866', advisorId: 'ADV-1088',
      clientName: 'Comercial El Sol EIRL', dni: '20551982034', plan: 'Corporativo 6 Líneas',
      dueDate: today, urgent: false, status: 'delivered',
      channel: 'Mesa de Partes / Oficina', reason: '', nextDate: '', extensions: 0, updatedAt: '10:02',
      prevSnapshot: null, createdAtMs: baseNow - 4_000
    },
    {
      id: 'CTR-8871', advisorId: 'ADV-1105',
      clientName: 'Estefany Morales Díaz', dni: '70891234', plan: 'Portabilidad Max 69.90',
      dueDate: today, urgent: true, status: 'not_delivered',
      channel: '', reason: 'Cliente ausente', nextDate: tomorrow, extensions: 0, updatedAt: '09:05',
      prevSnapshot: null, createdAtMs: baseNow - 3_000
    },
    {
      id: 'CTR-8760', advisorId: 'ADV-1105',
      clientName: 'Héctor Vargas Mendoza', dni: '40182934', plan: 'Postpago Max 95.90',
      dueDate: today, urgent: true, status: 'not_delivered',
      channel: '', reason: 'Falta copia DNI', nextDate: today, extensions: 2, updatedAt: 'Ayer',
      prevSnapshot: null, createdAtMs: baseNow - 2_000
    },
    {
      id: 'CTR-8875', advisorId: 'ADV-1105',
      clientName: 'Patricia León Navarro', dni: '46281930', plan: 'Fibra 200 Mbps',
      dueDate: today, urgent: false, status: 'delivered',
      channel: 'Entregado al Supervisor', reason: '', nextDate: '', extensions: 0, updatedAt: '09:48',
      prevSnapshot: null, createdAtMs: baseNow - 1_000
    }
  ];

  const audit = [
    {
      id: 'AUD-SEED-5', time: '10:02', createdAtMs: baseNow - 1_000,
      actor: '@lparedes', role: 'advisor', contractId: 'CTR-8866',
      detail: 'Marcó como Entregado en Mesa de Partes / Oficina.'
    },
    {
      id: 'AUD-SEED-4', time: '09:48', createdAtMs: baseNow - 2_000,
      actor: '@dquispe', role: 'advisor', contractId: 'CTR-8875',
      detail: 'Marcó como Entregado al Supervisor.'
    },
    {
      id: 'AUD-SEED-3', time: '09:15', createdAtMs: baseNow - 3_000,
      actor: '@cmendoza', role: 'advisor', contractId: 'CTR-8810',
      detail: 'Marcó como Entregado en Mesa de Partes / Oficina.'
    },
    {
      id: 'AUD-SEED-2', time: '09:05', createdAtMs: baseNow - 4_000,
      actor: '@dquispe', role: 'advisor', contractId: 'CTR-8871',
      detail: 'Reportó No entregó (Cliente ausente). Compromiso: mañana.'
    },
    {
      id: 'AUD-SEED-1', time: '08:55', createdAtMs: baseNow - 5_000,
      actor: 'SUPER ADMIN', role: 'super', contractId: 'CTR-8760',
      detail: 'Alerta: alcanzó límite 2/2 ampliaciones; requiere autorización.'
    }
  ];

  return { users, contracts, audit };
}

/**
 * Carga los datos iniciales UNA sola vez si la base de datos está vacía.
 * Usa create() atómico en _system/seed_state para evitar duplicados o sobrescrituras.
 */
async function ensureInitialSeed() {
  const seedRef = collections.system.doc('seed_state');
  const existing = await seedRef.get();
  if (existing.exists) {
    return { seeded: false };
  }

  try {
    await seedRef.create({ status: 'in_progress', startedAtMs: Date.now() });
  } catch (err) {
    if (err && (err.code === 6 || /already exists/i.test(err.message || ''))) {
      return { seeded: false };
    }
    throw err;
  }

  const { users, contracts, audit } = await buildSeedDocuments();
  const batch = db.batch();

  for (const u of users) {
    batch.set(collections.users.doc(u.id), u);
  }
  for (const c of contracts) {
    batch.set(collections.contracts.doc(c.id), c);
  }
  for (const a of audit) {
    batch.set(collections.audit.doc(a.id), a);
  }
  batch.set(collections.system.doc('counters'), {
    nextContractSeq: 8880,
    nextAdvisorSeq: 1130
  });
  batch.set(seedRef, {
    status: 'completed',
    completedAtMs: Date.now(),
    usersCount: users.length,
    contractsCount: contracts.length
  });

  await batch.commit();
  return { seeded: true, usersCount: users.length, contractsCount: contracts.length };
}

module.exports = {
  buildSeedDocuments,
  ensureInitialSeed
};
