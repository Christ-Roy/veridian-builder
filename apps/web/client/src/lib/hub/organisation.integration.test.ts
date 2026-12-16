/**
 * Document d'organisation du Hub (POST/GET /api/hub/organisations/sync) contre une vraie base (PGlite, migrations du dépôt) :
 * espace inconnu refusé, version appliquée puis relue, rejeu « unchanged », version ancienne « stale », membres à l'adresse
 * prouvée seulement, aucune organisation retirée, conflit d'adresse écarté.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'bun:test';
import { drizzle } from 'drizzle-orm/pglite';

import type { DrizzleDb, OrgCopie } from '@onlook/db';
import * as schema from '@onlook/db/src/schema';

import type { Base } from '@/lib/auth/session';
import { appliquerDocument, schemaDocument, versionServie } from './organisation';

const PROPRIO = '00000000-0000-4000-8000-0000000000a1';
const MEMBRE = '00000000-0000-4000-8000-0000000000a2';
const NON_PROUVE = '00000000-0000-4000-8000-0000000000a3';
const CONFLIT = '00000000-0000-4000-8000-0000000000a4';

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

const doc = (version: number, membres: unknown[] = []) =>
    schemaDocument.parse({
        hub_tenant_id: 'org-1',
        version,
        nom: 'Boutique Exemple',
        type: 'organisation',
        membres,
    });

describe('document d organisation du Hub (PGlite, migrations réelles)', () => {
    let pg: PGlite;
    let db: Base;

    beforeAll(async () => {
        pg = new PGlite();
        await appliquerMigrations(pg);
        db = drizzle(pg, { schema }) as unknown as DrizzleDb as unknown as Base;
        await pg.exec(`
            INSERT INTO users (hub_user_id, email, orgs) VALUES
              ('${MEMBRE}', 'membre@ex.test', '[{"id":"autre-org","nom":"Autre"}]'),
              ('00000000-0000-4000-8000-0000000000ff', 'pris@ex.test', '[]');
        `);
    });

    it('espace non relié : 404 tenant_not_linked, rien écrit', async () => {
        expect(await appliquerDocument(db, doc(1))).toEqual({
            statut: 404,
            corps: { error: 'tenant_not_linked' },
        });
        expect(await versionServie(db, 'org-1')).toBeNull();
    });

    it('version appliquée puis relue ; membres prouvés seulement ; organisation ajoutée sans en retirer', async () => {
        await pg.exec(
            `INSERT INTO hub_tenants (hub_tenant_id, owner_email) VALUES ('org-1', 'proprio@ex.test')`,
        );
        const r = await appliquerDocument(
            db,
            doc(5, [
                {
                    hub_user_id: PROPRIO,
                    email: 'Proprio@ex.test',
                    email_proven: true,
                    name: 'P',
                    role: 'owner',
                },
                {
                    hub_user_id: MEMBRE,
                    email: 'membre@ex.test',
                    email_proven: true,
                    role: 'member',
                },
                {
                    hub_user_id: NON_PROUVE,
                    email: 'np@ex.test',
                    email_proven: false,
                    role: 'member',
                },
                { hub_user_id: CONFLIT, email: 'pris@ex.test', email_proven: true, role: 'member' },
            ]),
        );
        expect(r.statut).toBe(200);
        expect(r.corps).toEqual({
            applied: true,
            membres_ajoutes: 2,
            membres_ecartes: [
                { hub_user_id: NON_PROUVE, raison: 'email_not_proven' },
                { hub_user_id: CONFLIT, raison: 'hub_user_conflict' },
            ],
        });
        expect(await versionServie(db, 'org-1')).toBe(5);
        const p = await pg.query<{ email: string; orgs: OrgCopie[] }>(
            `select email, orgs from users where hub_user_id = '${PROPRIO}'`,
        );
        expect(p.rows[0]).toEqual({
            email: 'proprio@ex.test',
            orgs: [{ id: 'org-1', nom: 'Boutique Exemple', role: 'owner' }],
        });
        const m = await pg.query<{ orgs: OrgCopie[] }>(
            `select orgs from users where hub_user_id = '${MEMBRE}'`,
        );
        expect(m.rows[0]!.orgs).toEqual([
            { id: 'autre-org', nom: 'Autre' },
            { id: 'org-1', nom: 'Boutique Exemple' },
        ]);
        const absent = await pg.query(
            `select 1 from users where hub_user_id in ('${NON_PROUVE}', '${CONFLIT}')`,
        );
        expect(absent.rows).toHaveLength(0);
    });

    it('même version : unchanged ; version plus ancienne : stale ; la version servie ne bouge pas', async () => {
        expect((await appliquerDocument(db, doc(5))).corps).toEqual({
            applied: false,
            reason: 'unchanged',
        });
        expect((await appliquerDocument(db, doc(3))).corps).toEqual({
            applied: false,
            reason: 'stale',
        });
        expect(await versionServie(db, 'org-1')).toBe(5);
    });

    it('document invalide refusé par le schéma (version nulle, identifiant mal formé)', () => {
        expect(schemaDocument.safeParse({ hub_tenant_id: 'org-1', version: 0 }).success).toBe(
            false,
        );
        expect(
            schemaDocument.safeParse({
                hub_tenant_id: 'org-1',
                version: 1,
                membres: [
                    { hub_user_id: 'x', email: 'a@b.fr', email_proven: true, role: 'member' },
                ],
            }).success,
        ).toBe(false);
    });
});
