/**
 * État d'un espace (GET /api/tenants/:id/status) contre une vraie base Postgres (PGlite, migrations du dépôt) : un espace
 * provisionné, ses projets, son site et sa boutique ; un espace inconnu n'est pas relié ; les projets d'un autre espace
 * ne comptent pas.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'bun:test';
import { drizzle } from 'drizzle-orm/pglite';

import type { DrizzleDb } from '@onlook/db';
import * as schema from '@onlook/db/src/schema';

import type { Base } from '@/lib/auth/session';
import { changerPlan, etatTenant, provisionner } from './tenants';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const P3 = '33333333-3333-4333-8333-333333333333';

async function appliquerMigrations(pg: PGlite): Promise<void> {
    const dossier = path.resolve(import.meta.dir, '../../../../../../packages/db/drizzle');
    for (const f of readdirSync(dossier)
        .filter((x) => x.endsWith('.sql'))
        .sort()) {
        for (const morceau of readFileSync(path.join(dossier, f), 'utf8').split(
            '--> statement-breakpoint',
        )) {
            if (morceau.trim()) await pg.exec(morceau.trim());
        }
    }
}

describe('état d un espace (PGlite, migrations réelles)', () => {
    let pg: PGlite;
    let db: Base;

    beforeAll(async () => {
        pg = new PGlite();
        await appliquerMigrations(pg);
        db = drizzle(pg, { schema }) as unknown as DrizzleDb as unknown as Base;
        await pg.exec(`
            INSERT INTO projects (id, name, hub_tenant_id) VALUES ('${P1}', 'Vitrine', 'esp-A'), ('${P2}', 'Boutique', 'esp-A'), ('${P3}', 'Autre', 'esp-B');
            INSERT INTO publications (projet_id, slug, version, etat) VALUES ('${P1}', 'ma-vitrine', 2, 'en_ligne');
            INSERT INTO boutiques (projet_id, api_url, site, cle_publique, cle_privee_chiffree) VALUES ('${P2}', 'https://b.test', 'b', 'pk', 'chiffree');
        `);
    });

    it('espace inconnu : non relié, aucun projet', async () => {
        expect(await etatTenant(db, 'esp-Z')).toMatchObject({
            relie: false,
            plan: null,
            projets: 0,
            sites: [],
            boutiques_reliees: 0,
        });
    });

    it('espace provisionné puis passé en provisionne_max : plan, projets, site, boutique de CET espace seulement', async () => {
        expect(
            await provisionner(db, {
                tenant_id: 'esp-A',
                owner_email: 'a@ex.test',
                plan: 'freemium',
            }),
        ).toMatchObject({ created: true });
        expect(
            await provisionner(db, {
                tenant_id: 'esp-A',
                owner_email: 'a@ex.test',
                plan: 'freemium',
            }),
        ).toMatchObject({ created: false });
        expect(await changerPlan(db, 'esp-A', 'provisionne_max', 'grant_manual')).toMatchObject({
            previousPlan: 'freemium',
        });
        const e = await etatTenant(db, 'esp-A');
        expect(e).toMatchObject({
            relie: true,
            plan: 'provisionne_max',
            plan_source: 'grant_manual',
            projets: 2,
            boutiques_reliees: 1,
        });
        expect(e.sites).toEqual([{ slug: 'ma-vitrine', projet: P1, etat: 'en_ligne', version: 2 }]);
    });
});
