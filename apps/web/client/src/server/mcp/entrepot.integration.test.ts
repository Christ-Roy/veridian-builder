/**
 * Entrepôt Drizzle contre une vraie base Postgres : PGlite (Postgres compilé en WASM, dans le processus, sans URL ni service).
 * Les migrations du dépôt (packages/db/drizzle) sont appliquées telles quelles, puis les requêtes de entrepotDrizzle
 * sont jouées pour de vrai : clés étrangères, cascades, filtres d'espace et d'expiration.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'bun:test';
import { drizzle } from 'drizzle-orm/pglite';

import type { DrizzleDb } from '@onlook/db';
import * as schema from '@onlook/db/src/schema';

import { entrepotDrizzle } from './entrepot';

const ESPACE_A = 'espace-A';
const ESPACE_B = 'espace-B';
const SUB_ALICE = '00000000-0000-4000-8000-00000000000a';
const SUB_BOB = '00000000-0000-4000-8000-00000000000b';
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const MAINT = new Date('2026-12-01T10:00:00Z');

/** Applique les migrations du dépôt, dans l'ordre, sans en réécrire une seule. */
async function appliquerMigrations(pg: PGlite): Promise<void> {
    const dossier = path.resolve(import.meta.dir, '../../../../../../packages/db/drizzle');
    const fichiers = readdirSync(dossier)
        .filter((f) => f.endsWith('.sql'))
        .sort();
    for (const f of fichiers) {
        const sql = readFileSync(path.join(dossier, f), 'utf8');
        for (const morceau of sql.split('--> statement-breakpoint')) {
            const requete = morceau.trim();
            if (requete) await pg.exec(requete);
        }
    }
}

describe('entrepot Drizzle sur Postgres (PGlite, migrations réelles)', () => {
    let pg: PGlite;
    let db: DrizzleDb;

    beforeAll(async () => {
        pg = new PGlite();
        await appliquerMigrations(pg);
        // PGlite et postgres-js exposent la même API de requêtes Drizzle ; entrepotDrizzle ne voit que celle-ci.
        db = drizzle(pg, { schema }) as unknown as DrizzleDb;

        await pg.exec(`
            INSERT INTO users (hub_user_id, email, orgs) VALUES
              ('${SUB_ALICE}', 'alice@example.test', '[{"id":"${ESPACE_A}","nom":"A","role":"owner"}]'),
              ('${SUB_BOB}', 'bob@example.test', '[{"id":"${ESPACE_B}","nom":"B","role":"owner"}]');
            INSERT INTO hub_tenants (hub_tenant_id, owner_email) VALUES ('${ESPACE_A}', 'alice@example.test'), ('${ESPACE_B}', 'bob@example.test');
            INSERT INTO projects (id, name, hub_tenant_id) VALUES ('${P1}', 'Site A', '${ESPACE_A}'), ('${P2}', 'Site B', NULL);
            INSERT INTO user_projects (user_id, project_id, role) VALUES ('${SUB_ALICE}', '${P1}', 'owner'), ('${SUB_BOB}', '${P2}', 'owner');
        `);
    });

    it('les migrations du dépôt créent les tables MCP et la colonne hub_tenant_id', async () => {
        const col = await pg.query(
            `select column_name from information_schema.columns where table_name = 'projects' and column_name = 'hub_tenant_id'`,
        );
        const t = await pg.query(
            `select table_name from information_schema.tables where table_name = 'tours_ia'`,
        );
        expect(col.rows.length).toBe(1);
        expect(t.rows.length).toBe(1);
    });

    it('espaceRelie : seul un espace présent dans hub_tenants est relié', async () => {
        const e = entrepotDrizzle(db);
        expect(await e.espaceRelie(ESPACE_A)).toBe(true);
        expect(await e.espaceRelie('espace-inconnu')).toBe(false);
    });

    it('estMembreEspace : lu dans la copie users.orgs', async () => {
        const e = entrepotDrizzle(db);
        expect(await e.estMembreEspace(SUB_ALICE, ESPACE_A)).toBe(true);
        expect(await e.estMembreEspace(SUB_ALICE, ESPACE_B)).toBe(false);
    });

    it('projet : membre seulement, sinon null', async () => {
        const e = entrepotDrizzle(db);
        expect((await e.projet(SUB_ALICE, P1))?.id).toBe(P1);
        expect(await e.projet(SUB_BOB, P1)).toBeNull();
    });

    it('projetsDe filtre par espace', async () => {
        const e = entrepotDrizzle(db);
        expect((await e.projetsDe(SUB_ALICE, ESPACE_A)).map((p) => p.id)).toEqual([P1]);
        expect(await e.projetsDe(SUB_ALICE, ESPACE_B)).toEqual([]);
    });

    it('poserEspaceSiVide pose un espace absent, sans jamais en changer un posé', async () => {
        const e = entrepotDrizzle(db);
        await e.poserEspaceSiVide(P2, ESPACE_B);
        expect((await e.projet(SUB_BOB, P2))?.hubTenantId).toBe(ESPACE_B);
        await e.poserEspaceSiVide(P2, ESPACE_A);
        expect((await e.projet(SUB_BOB, P2))?.hubTenantId).toBe(ESPACE_B);
    });

    it('tour : ouvert pour son propriétaire, son espace et son projet seulement', async () => {
        const e = entrepotDrizzle(db);
        const expire = new Date(MAINT.getTime() + 600_000);
        const tour = await e.ouvrirTour(SUB_ALICE, P1, ESPACE_A, MAINT, expire);
        expect((await e.tourOuvert(SUB_ALICE, P1, ESPACE_A, MAINT))?.id).toBe(tour.id);
        expect(await e.tourOuvert(SUB_ALICE, P1, ESPACE_B, MAINT)).toBeNull();
        expect(await e.tourOuvert(SUB_BOB, P1, ESPACE_A, MAINT)).toBeNull();
        expect(await e.tourOuvert(SUB_ALICE, P2, ESPACE_A, MAINT)).toBeNull();
    });

    it('tour expiré : plus ouvert', async () => {
        const e = entrepotDrizzle(db);
        const apres = new Date(MAINT.getTime() + 601_000);
        expect(await e.tourOuvert(SUB_ALICE, P1, ESPACE_A, apres)).toBeNull();
    });

    it('fermerToursOuverts ferme, puis dernierTourFerme rend les commits posés', async () => {
        const e = entrepotDrizzle(db);
        const ids = await e.fermerToursOuverts(SUB_ALICE, P1, MAINT);
        expect(ids.length).toBeGreaterThan(0);
        await e.fixerCommitDebut(ids[0]!, 'aaaaaaa');
        await e.fixerCommitFin(ids[0]!, 'bbbbbbb');
        const dernier = await e.dernierTourFerme(SUB_ALICE, P1);
        expect(dernier).toEqual({ id: ids[0]!, commitDebut: 'aaaaaaa', commitFin: 'bbbbbbb' });
    });

    it('une écriture se journalise et prolonge le tour', async () => {
        const e = entrepotDrizzle(db);
        const tour = await e.ouvrirTour(
            SUB_ALICE,
            P1,
            ESPACE_A,
            MAINT,
            new Date(MAINT.getTime() + 600_000),
        );
        await e.enregistrerEcriture(tour.id, 'src/a.tsx', 12, MAINT);
        const l = await pg.query<{ chemin: string; octets: number }>(
            'select chemin, octets from ecritures_ia where tour_id = $1',
            [tour.id],
        );
        expect(l.rows[0]).toMatchObject({ chemin: 'src/a.tsx', octets: 12 });
        const plus = new Date(MAINT.getTime() + 900_000);
        await e.prolonger(tour.id, plus);
        const t = await pg.query<{ expire_le: Date }>(
            'select expire_le from tours_ia where id = $1',
            [tour.id],
        );
        expect(new Date(t.rows[0]!.expire_le).getTime()).toBe(plus.getTime());
    });

    it('la base refuse un tour pour un projet inexistant (clé étrangère réelle)', async () => {
        const e = entrepotDrizzle(db);
        await expect(
            e.ouvrirTour(
                SUB_ALICE,
                '99999999-9999-4999-8999-999999999999',
                ESPACE_A,
                MAINT,
                new Date(MAINT.getTime() + 1000),
            ),
        ).rejects.toThrow();
    });

    it('supprimer un projet supprime ses tours et écritures (cascade)', async () => {
        const e = entrepotDrizzle(db);
        await e.ouvrirTour(SUB_ALICE, P1, ESPACE_A, MAINT, new Date(MAINT.getTime() + 1000));
        const avant = await pg.query<{ n: number }>(
            'select count(*)::int as n from tours_ia where projet_id = $1',
            [P1],
        );
        expect(avant.rows[0]!.n).toBeGreaterThan(0);
        await pg.query('delete from projects where id = $1', [P1]);
        const apres = await pg.query<{ n: number }>(
            'select count(*)::int as n from tours_ia where projet_id = $1',
            [P1],
        );
        expect(apres.rows[0]!.n).toBe(0);
    });
});
