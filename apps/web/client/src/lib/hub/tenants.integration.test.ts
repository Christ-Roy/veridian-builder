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
import { changerPlan, etatTenant, projetPourEspace, provisionner } from './tenants';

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

    const H = '00000000-0000-4000-8000-0000000000c1';

    it('espace sans copie du propriétaire : projet refusé (409), état « propriétaire inconnu »', async () => {
        expect(
            await provisionner(db, { tenant_id: 'esp-C', owner_email: 'c@ex.test', plan: 'pro' }),
        ).toMatchObject({ created: true });
        expect((await etatTenant(db, 'esp-C')).proprietaire_connu).toBe(false);
        let appele = false;
        const r = await projetPourEspace(db, 'esp-C', { nom: 'Vitrine' }, async () => {
            appele = true;
            return { id: 'x', name: 'x' };
        });
        expect(r).toEqual({ ok: false, statut: 409, error: 'proprietaire_inconnu' });
        expect(appele).toBe(false);
    });

    it('provision avec hub_user_id : copie du propriétaire créée, puis « deja » ; une org manquante est ajoutée', async () => {
        expect(
            await provisionner(db, {
                tenant_id: 'esp-C',
                owner_email: 'c@ex.test',
                plan: 'pro',
                hub_user_id: H,
                workspace_name: 'Chez C',
            }),
        ).toMatchObject({ proprietaire: 'copie_creee' });
        expect(
            await provisionner(db, {
                tenant_id: 'esp-C',
                owner_email: 'c@ex.test',
                plan: 'pro',
                hub_user_id: H,
            }),
        ).toMatchObject({ proprietaire: 'deja' });
        expect(
            await provisionner(db, {
                tenant_id: 'esp-D',
                owner_email: 'c@ex.test',
                plan: 'pro',
                hub_user_id: H,
            }),
        ).toMatchObject({ proprietaire: 'org_ajoutee' });
        const u = await pg.query<{ orgs: { id: string; role?: string }[] }>(
            `select orgs from users where hub_user_id = '${H}'`,
        );
        expect(u.rows[0]!.orgs.map((o) => [o.id, o.role])).toEqual([
            ['esp-D', 'owner'],
            ['esp-C', 'owner'],
        ]);
        expect((await etatTenant(db, 'esp-C')).proprietaire_connu).toBe(true);
    });

    it('projet pour un espace : créé pour le propriétaire, CET espace en tête ; rejoué par le nom sans doublon', async () => {
        const recus: { id: string; orgs: { id: string }[] }[] = [];
        const creer = async (p: { id: string; email: string; orgs: { id: string }[] }) => {
            recus.push(p);
            await pg.exec(
                `INSERT INTO projects (id, name, hub_tenant_id) VALUES ('44444444-4444-4444-8444-444444444444', 'Vitrine', '${p.orgs[0]!.id}')`,
            );
            return { id: '44444444-4444-4444-8444-444444444444', name: 'Vitrine' };
        };
        expect(await projetPourEspace(db, 'esp-C', { nom: 'Vitrine' }, creer)).toEqual({
            ok: true,
            cree: true,
            id: '44444444-4444-4444-8444-444444444444',
            nom: 'Vitrine',
        });
        expect(recus).toHaveLength(1);
        expect(recus[0]!.id).toBe(H);
        expect(recus[0]!.orgs[0]!.id).toBe('esp-C');
        expect(await projetPourEspace(db, 'esp-C', { nom: 'Vitrine' }, creer)).toMatchObject({
            ok: true,
            cree: false,
        });
        expect(recus).toHaveLength(1);
        expect((await etatTenant(db, 'esp-C')).liste_projets).toEqual([
            { id: '44444444-4444-4444-8444-444444444444', nom: 'Vitrine' },
        ]);
        expect(await projetPourEspace(db, 'esp-Z', { nom: 'Vitrine' }, creer)).toMatchObject({
            ok: false,
            statut: 404,
        });
    });
});
