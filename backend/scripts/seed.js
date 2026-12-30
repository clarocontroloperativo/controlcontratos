'use strict';

const { getJwtSecret } = require('../src/db');
const { ensureInitialSeed } = require('../src/seedData');

(async () => {
  try {
    await getJwtSecret();
    const res = await ensureInitialSeed();
    if (res.seeded) {
      console.log(`Semilla cargada correctamente: ${res.usersCount} usuarios, ${res.contractsCount} contratos.`);
    } else {
      console.log('La base de datos ya contiene datos iniciales (seed_state existente).');
    }
    process.exit(0);
  } catch (err) {
    console.error('Error ejecutando seed:', err);
    process.exit(1);
  }
})();
