'use strict';

const bcrypt = require('bcryptjs');

async function buildSeedDocuments() {
  const adminPass = process.env.INITIAL_ADMIN_PASSWORD || 'admin123';
  const adminHash = await bcrypt.hash(adminPass, 10);
  const baseNow = Date.now();

  const users = [
    {
      id: 'SUPER-001',
      username: 'andresarche',
      name: 'Andres Arche',
      dni: '40001122',
      role: 'super',
      zone: 'Lima Centro',
      supervisor: '',
      phone: '',
      active: true,
      passwordHash: adminHash,
      createdAtMs: baseNow
    }
  ];

  return { users, contracts: [], audit: [] };
}

module.exports = { buildSeedDocuments };
