/**
 * Porte de l'atelier par plan, sur une vraie base (PGlite, migrations du dépôt) : le plan `builder` du tenant (posé au
 * Hub) décide seul ; le plafond d'ateliers allumés compte les ateliers des projets de l'utilisateur, jamais ceux des autres.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'bun:test';
import { drizzle } from 'drizzle-orm/pglite';

import type { DrizzleDb } from '@onlook/db';
import * as schema from '@onlook/db/src/schema';

import { atelierOuvertPour, ateliersAllumesDe, refusOuvertureAtelier } from './porte-utilisateur';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const P_ALICE_1 = 'a1111111-1111-4111-8111-111111111111';
const P_ALICE_2 = 'a2222222-2222-4222-8222-222222222222';
const P_BOB = 'b1111111-1111-4111-8111-111111111111';
const atelierDe = (p: string) => `at-${p}`;

async function appliquerMigrations(pg: PGlite): Promise<void> {
    const dossier = path.resolve(import.meta.dir, '../../../../../../packages/db/drizzle');
    for (const f of readdirSync(dossier)
        .filter((x) => x.endsWith('.sql'))
        .sort()) {
        for (const morceau of readFileSync(path.join(dossier, f), 'utf8').split('--> statement-breakpoint')) {
            const requete = morceau.trim();
            if (requete) await pg.exec(requete);
        }
    }
}

describe('porte de l atelier par plan, PGlite', () => {
    let pg: PGlite;
    let db: DrizzleDb;

    beforeAll(async () => {
        pg = new PGlite();
        await appliquerMigrations(pg);
        db = drizzle(pg, { schema }) as unknown as DrizzleDb;
        await pg.exec(`
            INSERT INTO users (hub_user_id, email) VALUES ('${ALICE}', 'alice@x.fr'), ('${BOB}', 'bob@x.fr');
            INSERT INTO hub_tenants (hub_tenant_id, plan) VALUES ('org-free', 'free'), ('org-pro', 'pro'), ('org-ent', 'enterprise');
        `);
        for (const [p, u] of [
            [P_ALICE_1, ALICE],
            [P_ALICE_2, ALICE],
            [P_BOB, BOB],
        ] as const) {
            await pg.exec(`
                INSERT INTO projects (id, name) VALUES ('${p}', 'P');
                INSERT INTO user_projects (user_id, project_id, role) VALUES ('${u}', '${p}', 'owner');
                INSERT INTO branches (project_id, name, is_default, sandbox_id) VALUES ('${p}', 'main', true, '${atelierDe(p)}');
            `);
        }
    });

    it('chaque plan de la grille du Hub ouvre l atelier, espace personnel compris', async () => {
        expect(await atelierOuvertPour(db, { orgs: [] })).toBe(true);
        expect(await atelierOuvertPour(db, { orgs: [{ id: 'org-free' }] })).toBe(true);
        expect(await atelierOuvertPour(db, { orgs: [{ id: 'org-ent' }] })).toBe(true);
    });

    it('ateliers allumés de l utilisateur : les siens parmi les vivants, jamais ceux des autres', async () => {
        const vivants = [atelierDe(P_ALICE_1), atelierDe(P_BOB), 'inconnu'];
        expect(await ateliersAllumesDe(db, ALICE, vivants)).toEqual([atelierDe(P_ALICE_1)]);
        expect(await ateliersAllumesDe(db, BOB, vivants)).toEqual([atelierDe(P_BOB)]);
        expect(await ateliersAllumesDe(db, ALICE, [])).toEqual([]);
    });

    it('freemium : un second atelier est refusé en clair, rouvrir le sien passe', async () => {
        const alice = { id: ALICE, orgs: [{ id: 'org-free' }] };
        const vivants = async () => [atelierDe(P_ALICE_1), atelierDe(P_BOB)];
        expect(await refusOuvertureAtelier(db, alice, atelierDe(P_ALICE_1), vivants)).toBeNull();
        expect(await refusOuvertureAtelier(db, alice, atelierDe(P_ALICE_2), vivants)).toContain('1 atelier ouvert');
    });

    it('l atelier allumé d un AUTRE compte ne compte pas dans le plafond', async () => {
        const alice = { id: ALICE, orgs: [{ id: 'org-free' }] };
        expect(await refusOuvertureAtelier(db, alice, atelierDe(P_ALICE_2), async () => [atelierDe(P_BOB)])).toBeNull();
    });

    it('pro : deux ateliers ; enterprise (provisionne_max) : Nomad n est même pas lu', async () => {
        const alicePro = { id: ALICE, orgs: [{ id: 'org-pro' }] };
        const vivants = async () => [atelierDe(P_ALICE_1)];
        expect(await refusOuvertureAtelier(db, alicePro, atelierDe(P_ALICE_2), vivants)).toBeNull();
        const aliceEnt = { id: ALICE, orgs: [{ id: 'org-ent' }] };
        const jamais = async (): Promise<string[]> => {
            throw new Error('Nomad lu pour un plan illimité');
        };
        expect(await refusOuvertureAtelier(db, aliceEnt, atelierDe(P_ALICE_2), jamais)).toBeNull();
    });
});
