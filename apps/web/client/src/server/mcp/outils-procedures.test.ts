import { describe, expect, test } from 'bun:test';
import { z } from 'zod';

import type { DepsProcedures } from './outils-procedures';
import type { Contexte } from './protocole';
import type { SessionUser } from '@/lib/auth/session';
import { creerOutilsProcedures, OUTILS_PROCEDURES } from './outils-procedures';
import { definitionsOutils, McpErreur } from './protocole';

const P_A = '11111111-1111-4111-8111-111111111111';
const P_B = '22222222-2222-4222-8222-222222222222';
const ALICE = 'alice';

function monde() {
    const appels: { chemin: string; user: SessionUser; entree: unknown }[] = [];
    let reponse: () => Promise<unknown> = async () => ({ ok: 1 });
    const deps: DepsProcedures = {
        entrepot: {
            espaceRelie: async (t) => t === 'esp-A' || t === 'esp-B',
            estMembreEspace: async (sub, t) => sub === ALICE && (t === 'esp-A' || t === 'esp-B'),
            projet: async (sub, id) =>
                sub !== ALICE
                    ? null
                    : id === P_A
                      ? { id, nom: 'A', hubTenantId: 'esp-A' }
                      : id === P_B
                        ? { id, nom: 'B', hubTenantId: 'esp-B' }
                        : null,
        },
        utilisateur: async (sub) =>
            sub === ALICE
                ? {
                      id: ALICE,
                      email: 'a@ex.fr',
                      nom: 'Alice',
                      orgs: [
                          { id: 'esp-B', nom: 'B', role: 'owner' },
                          { id: 'esp-A', nom: 'A' },
                      ],
                  }
                : null,
        appeler: async (chemin, user, entree) => {
            appels.push({ chemin, user, entree });
            return reponse();
        },
        schemaDe: (chemin) =>
            chemin === 'publish.etat' ? z.object({ projectId: z.string() }) : undefined,
    };
    const outils = creerOutilsProcedures(deps);
    const outil = (nom: string) => outils.find((o) => o.nom === nom)!;
    return { appels, outil, outils, repondre: (f: () => Promise<unknown>) => (reponse = f) };
}

const ctx = (tenantId?: string, sub = ALICE): Contexte => ({ sub, tenantId });

async function code(p: Promise<unknown>): Promise<string> {
    try {
        await p;
        return 'aucune erreur';
    } catch (e) {
        return e instanceof McpErreur ? `${e.code}:${e.statut}` : `autre:${String(e)}`;
    }
}

describe('outils de procédure (CLI client par la porte du Hub)', () => {
    test('délègue à la procédure, avec l espace choisi en tête des organisations', async () => {
        const m = monde();
        const r = await m.outil('publication_etat').executer({ projectId: P_A }, ctx('esp-A'));
        expect(r).toEqual({ ok: 1 });
        expect(m.appels).toHaveLength(1);
        expect(m.appels[0]!.chemin).toBe('publish.etat');
        expect(m.appels[0]!.entree).toEqual({ projectId: P_A });
        expect(m.appels[0]!.user.orgs.map((o) => o.id)).toEqual(['esp-A', 'esp-B']);
        expect(m.appels[0]!.user.sid).toBeNull();
    });

    test('espace non signé : refus, sans appel', async () => {
        const m = monde();
        expect(
            await code(m.outil('publication_etat').executer({ projectId: P_A }, ctx(undefined))),
        ).toBe('tenant_requis:403');
        expect(m.appels).toHaveLength(0);
    });

    test('espace non relié ou non membre : refus', async () => {
        const m = monde();
        expect(
            await code(m.outil('boutique_produits').executer({ projectId: P_A }, ctx('esp-Z'))),
        ).toBe('tenant_not_linked:403');
        expect(
            await code(
                m.outil('boutique_produits').executer({ projectId: P_A }, ctx('esp-A', 'bob')),
            ),
        ).toBe('tenant_forbidden:403');
        expect(m.appels).toHaveLength(0);
    });

    test('projet d un autre espace du même compte : refusé', async () => {
        const m = monde();
        expect(
            await code(
                m
                    .outil('publication_publier')
                    .executer({ projectId: P_B, slug: 'x' }, ctx('esp-A')),
            ),
        ).toBe('projet_hors_espace:403');
        expect(m.appels).toHaveLength(0);
    });

    test('identifiant de projet absent ou mal formé : 400 avant la base', async () => {
        const m = monde();
        expect(await code(m.outil('projet_lire').executer({}, ctx('esp-A')))).toBe(
            'arguments_invalides:400',
        );
        expect(
            await code(m.outil('projet_modifier').executer({ id: "1' or 1=1" }, ctx('esp-A'))),
        ).toBe('arguments_invalides:400');
        expect(
            await code(
                m
                    .outil('projet_lire')
                    .executer({ projectId: '33333333-3333-4333-8333-333333333333' }, ctx('esp-A')),
            ),
        ).toBe('projet_introuvable:404');
    });

    test('projet_modifier et projet_supprimer lisent le projet dans « id »', async () => {
        const m = monde();
        await m.outil('projet_supprimer').executer({ id: P_A }, ctx('esp-A'));
        expect(m.appels[0]!.chemin).toBe('project.delete');
    });

    test('refus de la procédure : statut et message gardés', async () => {
        const m = monde();
        m.repondre(async () => {
            throw Object.assign(new Error('plan insuffisant'), { code: 'FORBIDDEN' });
        });
        try {
            await m
                .outil('publication_publier')
                .executer({ projectId: P_A, slug: 'mon-site' }, ctx('esp-A'));
            throw new Error('aurait dû refuser');
        } catch (e) {
            expect(e).toBeInstanceOf(McpErreur);
            expect((e as McpErreur).statut).toBe(403);
            expect((e as McpErreur).message).toBe('plan insuffisant');
        }
        m.repondre(async () => {
            throw Object.assign(new Error('x'), { code: 'BAD_REQUEST' });
        });
        expect(
            await code(m.outil('publication_publier').executer({ projectId: P_A }, ctx('esp-A'))),
        ).toBe('arguments_invalides:400');
    });

    test('mutation sans retour : « fait »', async () => {
        const m = monde();
        m.repondre(async () => undefined);
        expect(await m.outil('boutique_delier').executer({ projectId: P_A }, ctx('esp-A'))).toEqual(
            { fait: true },
        );
    });

    test('projet_creer : aucun projet à vérifier, créé dans l espace choisi (en tête des organisations)', async () => {
        const m = monde();
        m.repondre(async () => ({ id: 'neuf', name: 'Vitrine' }));
        const r = await m.outil('projet_creer').executer({ name: 'Vitrine' }, ctx('esp-A'));
        expect(r).toEqual({ id: 'neuf', name: 'Vitrine' });
        expect(m.appels[0]!.chemin).toBe('project.creerVide');
        expect(m.appels[0]!.user.orgs[0]!.id).toBe('esp-A');
        expect(await code(m.outil('projet_creer').executer({ name: 'X' }, ctx(undefined)))).toBe(
            'tenant_requis:403',
        );
        expect(
            await code(m.outil('projet_creer').executer({ name: 'X' }, ctx('esp-A', 'bob'))),
        ).toBe('tenant_forbidden:403');
    });

    test('lecture sans objet (aucun site publié) : « aucun », jamais vide', async () => {
        const m = monde();
        m.repondre(async () => null);
        expect(
            await m.outil('publication_etat').executer({ projectId: P_A }, ctx('esp-A')),
        ).toEqual({ aucun: true });
    });

    test('annotations honnêtes : lecture, destructif ; schéma publié', () => {
        const m = monde();
        const defs = definitionsOutils(m.outils) as {
            name: string;
            annotations: { readOnlyHint: boolean; destructiveHint: boolean };
            inputSchema: { type?: string };
        }[];
        const d = (n: string) => defs.find((x) => x.name === n)!;
        expect(d('publication_etat').annotations).toEqual({
            readOnlyHint: true,
            destructiveHint: false,
        });
        expect(d('publication_retirer').annotations).toEqual({
            readOnlyHint: false,
            destructiveHint: true,
        });
        expect(d('publication_publier').annotations).toEqual({
            readOnlyHint: false,
            destructiveHint: false,
        });
        expect(d('publication_etat').inputSchema.type).toBe('object');
    });

    test('table : noms uniques, sans préfixe d app, une ligne de description', () => {
        const noms = OUTILS_PROCEDURES.map((o) => o.nom);
        expect(new Set(noms).size).toBe(noms.length);
        for (const o of OUTILS_PROCEDURES) {
            expect(o.nom).toMatch(/^[a-z_]+$/);
            expect(o.nom.startsWith('builder')).toBe(false);
            expect(o.description.length).toBeGreaterThan(10);
            expect(o.description).not.toContain('\n');
            expect(o.lecture && o.destructif).toBeFalsy();
        }
    });
});
