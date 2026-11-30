import { config } from 'dotenv';
import { resetDb, seedDb } from './db';

// Load .env file
config({ path: '../../.env' });

(async () => {
    try {
        if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL manquant");

        await resetDb();
        await seedDb();
        process.exit(0);
    } catch (error) {
        console.error('Error seeding database:', error);
        process.exit(1);
    }
})();