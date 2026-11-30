import { migrate } from '../migrate.js';
import { closePool } from '../pool.js';

migrate()
  .then(async (applied) => {
    if (applied.length) console.log(`[migrate] applied ${applied.length} migration(s)`);
    await closePool();
  })
  .catch(async (err) => {
    console.error(err.message);
    await closePool();
    process.exit(1);
  });
