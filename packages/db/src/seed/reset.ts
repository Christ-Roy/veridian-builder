import { config } from 'dotenv';
import { resetDb } from './db';

// Load .env file
config({ path: '../../.env' });

(async () => {
    try {
        if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL manquant");

        await resetDb();
        process.exit(0);
    } catch (error) {
        console.error('Error clearing database:', error);
        process.exit(1);
    }
})();