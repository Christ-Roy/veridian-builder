// Migrations autonomes de Builder : `node /app/migrer.mjs` (ou `bun /app/migrer.mjs`).
// Applique le dossier packages/db/drizzle sur DATABASE_URL. Idempotent (drizzle note chaque migration jouée) ;
// un verrou consultatif fait attendre deux démarrages simultanés. Code de sortie 0 = à jour, 1 = échec.
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

const VERROU = 734100001;
const dossier = path.join(path.dirname(fileURLToPath(import.meta.url)), 'packages', 'db', 'drizzle');
const url = process.env.DATABASE_URL;

if (!url) {
    console.error('migrations: DATABASE_URL manquant');
    process.exit(1);
}

// Une seule connexion : le verrou et les migrations doivent tenir sur la même session.
const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
try {
    await sql`select pg_advisory_lock(${VERROU})`;
    await migrate(drizzle(sql), { migrationsFolder: dossier });
    console.log('migrations: à jour');
} catch (err) {
    console.error('migrations: échec', err);
    process.exitCode = 1;
} finally {
    await sql`select pg_advisory_unlock(${VERROU})`.catch(() => undefined);
    await sql.end();
}
