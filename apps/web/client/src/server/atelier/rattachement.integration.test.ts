/**
 * Atelier d'un projet, sur une vraie base Postgres (PGlite, migrations du dépôt) : la clé est celle de la branche par
 * défaut ; un projet sans atelier en reçoit un (son identifiant) seulement sur demande, et ses cadres l'adresse d'aperçu.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'bun:test';
import { drizzle } from 'drizzle-orm/pglite';

import type { DrizzleDb } from '@onlook/db';
import * as schema from '@onlook/db/src/schema';

import type { Orchestrateur } from './orchestrateur';
import { atelierDuProjet, atelierParProjet } from './rattachement';

const SANS = '11111111-1111-4111-8111-111111111111';
const AVEC = '22222222-2222-4222-8222-222222222222';
const SANS_DOMAINE = '33333333-3333-4333-8333-333333333333';
const ATELIER_AVEC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const apercu = (a: string) => `https://p-${a}.apercu.test`;

async function appliquerMigrations(pg: PGlite): Promise<void> {
    const dossier = path.resolve(import.meta.dir, '../../../../../../packages/db/drizzle');
    for (const f of readdirSync(dossier)
        .filter((x) => x.endsWith('.sql'))
        .sort()) {
        for (const morceau of readFileSync(path.join(dossier, f), 'utf8').split(
            '--> statement-breakpoint',
        )) {
            const requete = morceau.trim();
            if (requete) await pg.exec(requete);
        }
    }
}

describe('atelier du projet (branche par défaut), PGlite', () => {
    let pg: PGlite;
    let db: DrizzleDb;

    beforeAll(async () => {
        pg = new PGlite();
        await appliquerMigrations(pg);
        db = drizzle(pg, { schema }) as unknown as DrizzleDb;
        for (const [projet, atelier] of [
            [SANS, ''],
            [AVEC, ATELIER_AVEC],
            [SANS_DOMAINE, ''],
        ] as const) {
            await pg.exec(`
                INSERT INTO projects (id, name) VALUES ('${projet}', 'P');
                INSERT INTO canvas (id, project_id) VALUES ('${projet.replace(/^1|^2|^3/, 'c')}', '${projet}');
                INSERT INTO branches (id, project_id, name, is_default, sandbox_id)
                  VALUES ('${projet.replace(/^1|^2|^3/, 'b')}', '${projet}', 'main', true, '${atelier}');
                INSERT INTO frames (canvas_id, branch_id, url, x, y, width, height)
                  VALUES ('${projet.replace(/^1|^2|^3/, 'c')}', '${projet.replace(/^1|^2|^3/, 'b')}', '${atelier ? apercu(atelier) : ''}', 0, 0, 100, 100);
            `);
        }
    });

    const urlCadre = async (projet: string) =>
        (
            await pg.query<{ url: string }>(
                `SELECT f.url FROM frames f JOIN branches b ON b.id = f.branch_id WHERE b.project_id = '${projet}'`,
            )
        ).rows[0]?.url;
    const atelierBranche = async (projet: string) =>
        (
            await pg.query<{ sandbox_id: string }>(
                `SELECT sandbox_id FROM branches WHERE project_id = '${projet}'`,
            )
        ).rows[0]?.sandbox_id;

    it('projet avec atelier : la clé est celle de sa branche par défaut, jamais l identifiant du projet', async () => {
        expect(await atelierDuProjet(db, AVEC, false, { urlApercu: apercu })).toBe(ATELIER_AVEC);
        expect(await atelierDuProjet(db, AVEC, true, { urlApercu: apercu })).toBe(ATELIER_AVEC);
    });

    it('projet sans atelier, sans rattacher : null, rien n est écrit', async () => {
        expect(await atelierDuProjet(db, SANS, false, { urlApercu: apercu })).toBeNull();
        expect(await atelierBranche(SANS)).toBe('');
    });

    it('projet sans atelier, rattacher : il reçoit son identifiant, et son cadre l adresse de l aperçu', async () => {
        expect(await atelierDuProjet(db, SANS, true, { urlApercu: apercu })).toBe(SANS);
        expect(await atelierBranche(SANS)).toBe(SANS);
        expect(await urlCadre(SANS)).toBe(apercu(SANS));
        // ensuite, sans rattacher, la même clé
        expect(await atelierDuProjet(db, SANS, false, { urlApercu: apercu })).toBe(SANS);
    });

    it('atelier non configuré (pas de domaine d aperçu) : aucun rattachement', async () => {
        expect(await atelierDuProjet(db, SANS_DOMAINE, true, { urlApercu: () => null })).toBeNull();
        expect(await atelierBranche(SANS_DOMAINE)).toBe('');
    });

    it('vue par projet : l orchestrateur reçoit la clé de la branche, pas l identifiant du projet', async () => {
        const vus: string[] = [];
        const o = {
            trouver: async (a: string) => (vus.push(`trouver:${a}`), 'job-1'),
            session: (a: string) => (
                vus.push(`session:${a}`),
                { agentUrl: `https://a-${a}`, apercuUrl: '', jeton: 'j', expiration: 0 }
            ),
            demarrer: async (a: string) => (
                vus.push(`demarrer:${a}`),
                { agentUrl: `https://a-${a}`, apercuUrl: '', jeton: 'j', expiration: 0 }
            ),
        } as unknown as Orchestrateur;
        const vue = atelierParProjet(db, o, { urlApercu: apercu });
        await vue.trouver(AVEC);
        await vue.session(AVEC);
        await vue.dispatcher(AVEC);
        expect(vus).toEqual([
            `trouver:${ATELIER_AVEC}`,
            `session:${ATELIER_AVEC}`,
            `demarrer:${ATELIER_AVEC}`,
        ]);
    });
});
