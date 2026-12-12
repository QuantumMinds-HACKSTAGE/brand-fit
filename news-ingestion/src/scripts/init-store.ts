/**
 * `npm run layout`
 *
 * Creates the data/ skeleton. Idempotent - safe to run any time, and the
 * ingest worker calls it on startup so a fresh clone needs no manual setup.
 */
import { initStore } from '../store.js';
import { STORE_ROOT, STORE_DIRS } from '../paths.js';

await initStore();
console.log(`store ready: ${STORE_ROOT}`);
for (const dir of STORE_DIRS) console.log(`  data/${dir}/`);
