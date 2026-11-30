import { beforeEach, describe, expect, it } from 'bun:test';

import type { EtatMemoire } from './entrepot.memoire';
import type { Contexte, Outil } from './protocole';
import { RegistreJti } from '@/lib/mcp-app/jeton';
import { entrepotMemoire, etatInitial } from './entrepot.memoire';
import { creerOutils } from './outils';
import { McpErreur } from './protocole';
import { DUREE_TOUR_MS, ouvrirTour } from './tours';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const ESPACE_A = 'espace-A';
const ESPACE_B = 'espace-B';
const ALICE = 'alice';
const BOB = 'bob';

interface Monde {
    etat: EtatMemoire;
    appels: { chemin: string; corps: Record<string, unknown> }[];
    horloge: { t: Date };
    outils: Outil[];
    ctx: Contexte;
}

/** Faux démon : répond aux routes utilisées, et garde la trace de chaque appel. */
function fauxFetch(appels: Monde['appels']): typeof fetch {
    return (async (url: string | URL | Request, init?: RequestInit) => {
        const chemin = new URL(String(url)).pathname;
        const corps = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        appels.push({ chemin, corps });
        const reponses: Record<string, unknown> = {
            '/v1/git/commit': { sha: 'abc1234' },
            '/v1/fs/write': { success: true },
            '/v1/fs/read': { content: 'bonjour' },
            '/v1/fs/list': { files: [] },
            '/v1/tasks/dev/start': { running: true },
            '/health': { ok: true },
        };
        if (!(chemin in reponses)) return new Response('{"error":"introuvable"}', { status: 404 });
        return new Response(JSON.stringify(reponses[chemin]), { status: 200 });
    }) as typeof fetch;
}

function atelierVivant() {
    return {
        async trouver() {
            return 'job-1';
        },
        async session() {
            return {
                agentUrl: 'http://demon.test',
                jeton: 'jeton-test',
                apercuUrl: 'https://p.test',
            } as never;
        },
    };
}

/** Porte d'accès à l'atelier et journal des dispatchs, remis à zéro pour chaque monde. */
let porteOuverte = true;
const dispatchs: string[] = [];

function monde(): Monde {
    porteOuverte = true;
    dispatchs.length = 0;
    const etat = etatInitial();
    etat.espaces.add(ESPACE_A);
    etat.espaces.add(ESPACE_B);
    etat.membres.set(ALICE, new Set([ESPACE_A]));
    etat.membres.set(BOB, new Set([ESPACE_B]));
    etat.projets.set(P1, { nom: 'Site A', hubTenantId: ESPACE_A, membres: new Set([ALICE]) });
    etat.projets.set(P2, { nom: 'Site B', hubTenantId: ESPACE_B, membres: new Set([BOB]) });
    const appels: Monde['appels'] = [];
    const horloge = { t: new Date('2026-12-01T10:00:00Z') };
    const outils = creerOutils({
        entrepot: entrepotMemoire(etat),
        atelier: atelierVivant(),
        f: fauxFetch(appels),
        maintenant: () => horloge.t,
        dispatcher: async () => {
            dispatchs.push('dispatch');
            return { agentUrl: 'http://demon.test', apercuUrl: 'https://p.test', jeton: 'j' };
        },
        refusAtelier: async () => (porteOuverte ? null : 'plan sans atelier'),
        approbations: new RegistreJti(() => horloge.t.getTime(), 24 * 3600_000),
    });
    return { etat, appels, horloge, outils, ctx: { sub: ALICE, tenantId: ESPACE_A } };
}

async function appeler(
    m: Monde,
    nom: string,
    args: Record<string, unknown>,
    ctx: Contexte = m.ctx,
): Promise<unknown> {
    const outil = m.outils.find((o) => o.nom === nom);
    if (!outil) throw new Error(`outil absent : ${nom}`);
    return outil.executer(args, ctx);
}

async function code(p: Promise<unknown>): Promise<string> {
    try {
        await p;
        return 'ok';
    } catch (e) {
        if (e instanceof McpErreur) return e.code;
        throw e;
    }
}

/** Ouvre un tour comme le fera la route /api/chat (geste de l'utilisateur), sur l'horloge du monde. */
async function ouvrirTourDeTest(m: Monde, sub = ALICE, tenantId = ESPACE_A, projetId = P1) {
    return ouvrirTour(
        {
            entrepot: entrepotMemoire(m.etat),
            atelier: atelierVivant(),
            f: fauxFetch(m.appels),
            maintenant: () => m.horloge.t,
        },
        { sub, tenantId },
        projetId,
    );
}

describe('outils MCP : écritures et tour', () => {
    let m: Monde;
    beforeEach(() => {
        m = monde();
    });

    it('épreuve du Hub : une écriture HORS tour est refusée, et rien n atteint l atelier', async () => {
        expect(
            await code(appeler(m, 'fichier_ecrire', { projet: P1, chemin: 'a.txt', contenu: 'x' })),
        ).toBe('tour_requis');
        expect(m.appels.some((a) => a.chemin === '/v1/fs/write')).toBe(false);
    });

    it('avec un tour ouvert, l écriture passe et est journalisée', async () => {
        await ouvrirTourDeTest(m);
        expect(
            await code(appeler(m, 'fichier_ecrire', { projet: P1, chemin: 'a.txt', contenu: 'x' })),
        ).toBe('ok');
        expect(m.appels.some((a) => a.chemin === '/v1/fs/write')).toBe(true);
        expect(m.etat.ecritures.map((e) => e.chemin)).toEqual(['a.txt']);
    });

    it('un tour expiré ne vaut plus : écriture refusée', async () => {
        await ouvrirTourDeTest(m);
        m.horloge.t = new Date(m.horloge.t.getTime() + DUREE_TOUR_MS + 1000);
        expect(
            await code(appeler(m, 'fichier_ecrire', { projet: P1, chemin: 'a.txt', contenu: 'x' })),
        ).toBe('tour_requis');
    });

    it('le tour d un autre propriétaire ne vaut pas', async () => {
        await ouvrirTourDeTest(m, BOB, ESPACE_A, P1);
        expect(
            await code(appeler(m, 'fichier_ecrire', { projet: P1, chemin: 'a.txt', contenu: 'x' })),
        ).toBe('tour_requis');
    });

    it('le tour d un autre espace ne vaut pas', async () => {
        await ouvrirTourDeTest(m, ALICE, ESPACE_B, P1);
        expect(
            await code(appeler(m, 'fichier_ecrire', { projet: P1, chemin: 'a.txt', contenu: 'x' })),
        ).toBe('tour_requis');
    });

    it('le tour d un autre projet ne vaut pas', async () => {
        await ouvrirTourDeTest(m, ALICE, ESPACE_A, P2);
        expect(
            await code(appeler(m, 'fichier_ecrire', { projet: P1, chemin: 'a.txt', contenu: 'x' })),
        ).toBe('tour_requis');
    });

    it('fermer le tour coupe les écritures suivantes', async () => {
        await ouvrirTourDeTest(m);
        m.etat.tours.forEach((t) => (t.fermeLe = m.horloge.t));
        expect(
            await code(appeler(m, 'fichier_creer', { projet: P1, chemin: 'b.txt', contenu: 'x' })),
        ).toBe('tour_requis');
    });

    it('une écriture prolonge le tour (fenêtre glissante)', async () => {
        await ouvrirTourDeTest(m);
        const expireAvant = m.etat.tours[0]!.expireLe.getTime();
        m.horloge.t = new Date(m.horloge.t.getTime() + 5 * 60_000);
        await appeler(m, 'fichier_ecrire', { projet: P1, chemin: 'a.txt', contenu: 'x' });
        expect(m.etat.tours[0]!.expireLe.getTime()).toBeGreaterThan(expireAvant);
    });
});

describe('outils MCP : écriture approuvée hors de Builder (fenêtre du Hub)', () => {
    let m: Monde;
    beforeEach(() => {
        m = monde();
    });
    const ecrire = (ctx: Contexte) =>
        appeler(m, 'fichier_ecrire', { projet: P1, chemin: 'a.txt', contenu: 'x' }, ctx);

    it('question de l utilisateur dans l atelier du Hub : ses écritures passent, dans UN tour Builder', async () => {
        const ctx = { ...m.ctx, initiative: 'utilisateur', approbation: 'question-1' };
        expect(await code(ecrire(ctx))).toBe('ok');
        expect(await code(ecrire(ctx))).toBe('ok');
        expect(m.appels.filter((a) => a.chemin === '/v1/fs/write').length).toBe(2);
        expect(m.etat.tours.length).toBe(1);
    });

    it('question déjà vue dont le tour est fermé (expiré) : refusée, rien n est rouvert', async () => {
        const ctx = { ...m.ctx, initiative: 'utilisateur', approbation: 'question-2' };
        expect(await code(ecrire(ctx))).toBe('ok');
        m.horloge.t = new Date(m.horloge.t.getTime() + DUREE_TOUR_MS + 60_000);
        expect(await code(ecrire(ctx))).toBe('tour_requis');
        expect(m.etat.tours.length).toBe(1);
    });

    it('approbation sans initiative utilisateur : refusée', async () => {
        expect(await code(ecrire({ ...m.ctx, approbation: 'appro-3' }))).toBe('tour_requis');
    });

    it('initiative sans approbation : refusée', async () => {
        expect(await code(ecrire({ ...m.ctx, initiative: 'utilisateur' }))).toBe('tour_requis');
    });
});

describe('outils MCP : espace et appartenance', () => {
    let m: Monde;
    beforeEach(() => {
        m = monde();
    });

    it('espace non relié : tenant_not_linked', async () => {
        m.etat.espaces.delete(ESPACE_A);
        expect(await code(appeler(m, 'fichiers_lister', { projet: P1 }))).toBe('tenant_not_linked');
    });

    it('utilisateur non membre de l espace : tenant_forbidden', async () => {
        m.etat.membres.get(ALICE)!.delete(ESPACE_A);
        expect(await code(appeler(m, 'fichiers_lister', { projet: P1 }))).toBe('tenant_forbidden');
    });

    it('projet d un autre espace : projet_hors_espace, même membre du projet', async () => {
        m.etat.projets.get(P2)!.membres.add(ALICE);
        m.etat.membres.get(ALICE)!.add(ESPACE_B);
        // Alice est membre de P2 et de l espace B, mais le jeton porte l espace A : P2 n est pas dans A
        expect(await code(appeler(m, 'fichiers_lister', { projet: P2 }))).toBe(
            'projet_hors_espace',
        );
    });

    it('projet d un autre utilisateur : projet_introuvable, sans révéler son existence', async () => {
        expect(await code(appeler(m, 'fichiers_lister', { projet: P2 }))).toBe(
            'projet_introuvable',
        );
    });

    it('sans espace dans le contexte : tenant_requis', async () => {
        expect(await code(appeler(m, 'projets_lister', {}, { sub: ALICE }))).toBe('tenant_requis');
    });

    it('projets_lister ne rend que les projets de l espace', async () => {
        const r = (await appeler(m, 'projets_lister', {})) as { projets: { id: string }[] };
        expect(r.projets.map((p) => p.id)).toEqual([P1]);
    });
});

describe('outils MCP : chemins, tailles, lecture', () => {
    let m: Monde;
    beforeEach(async () => {
        m = monde();
        await ouvrirTourDeTest(m);
    });

    it('un chemin qui sort du projet est refusé avant tout appel au démon', async () => {
        const avant = m.appels.length;
        for (const chemin of ['../secret', 'a/../../x', '/etc/passwd', 'a\\b', '']) {
            expect(
                await code(appeler(m, 'fichier_ecrire', { projet: P1, chemin, contenu: 'x' })),
            ).toBe('chemin_invalide');
        }
        expect(m.appels.length).toBe(avant);
    });

    it('un dossier réservé (node_modules, .git) ne s écrit jamais', async () => {
        expect(
            await code(
                appeler(m, 'fichier_ecrire', {
                    projet: P1,
                    chemin: 'node_modules/x.js',
                    contenu: 'x',
                }),
            ),
        ).toBe('chemin_reserve');
        expect(
            await code(
                appeler(m, 'fichier_ecrire', {
                    projet: P1,
                    chemin: '.git/config',
                    contenu: 'x',
                }),
            ),
        ).toBe('chemin_reserve');
    });

    it('un contenu au-delà de 256 Ko est refusé', async () => {
        const gros = 'a'.repeat(256 * 1024 + 1);
        expect(
            await code(
                appeler(m, 'fichier_ecrire', {
                    projet: P1,
                    chemin: 'a.txt',
                    contenu: gros,
                }),
            ),
        ).toBe('arguments_invalides');
    });

    it('un contenu multi-octets au-delà de 256 Ko en octets est refusé (contenu_trop_grand), sans appel au démon', async () => {
        // 200 000 caractères « é » : 200 000 caractères (sous la borne zod) mais 400 000 octets UTF-8
        const avant = m.appels.length;
        const multi = 'é'.repeat(200_000);
        expect(
            await code(
                appeler(m, 'fichier_ecrire', {
                    projet: P1,
                    chemin: 'a.txt',
                    contenu: multi,
                }),
            ),
        ).toBe('contenu_trop_grand');
        expect(m.appels.length).toBe(avant);
    });

    it('un argument inconnu est refusé (schéma strict)', async () => {
        expect(
            await code(appeler(m, 'fichier_lire', { projet: P1, chemin: 'a.txt', extra: 1 })),
        ).toBe('arguments_invalides');
    });

    it('lire ne demande pas de tour', async () => {
        m.etat.tours.forEach((t) => (t.fermeLe = m.horloge.t));
        expect(await code(appeler(m, 'fichier_lire', { projet: P1, chemin: 'a.txt' }))).toBe('ok');
    });

    it('une lecture trop longue est tronquée avec un avis', async () => {
        const base = fauxFetch(m.appels);
        const longue = 'x'.repeat(20_000);
        const outilsLongs = creerOutils({
            approbations: new RegistreJti(),
            entrepot: entrepotMemoire(m.etat),
            atelier: atelierVivant(),
            f: (async (url: string | URL | Request, init?: RequestInit) => {
                if (String(url).endsWith('/v1/fs/read'))
                    return new Response(JSON.stringify({ content: longue }), { status: 200 });
                return base(url, init);
            }) as typeof fetch,
            maintenant: () => m.horloge.t,
            refusAtelier: async () => null,
        });
        const r = (await outilsLongs
            .find((o) => o.nom === 'fichier_lire')!
            .executer({ projet: P1, chemin: 'a.txt' }, m.ctx)) as {
            tronque: boolean;
            contenu: string;
        };
        expect(r.tronque).toBe(true);
        expect(r.contenu.length).toBe(12_000);
    });

    it('atelier éteint : atelier_eteint, sans rien créer', async () => {
        const eteint = creerOutils({
            approbations: new RegistreJti(),
            entrepot: entrepotMemoire(m.etat),
            atelier: { trouver: async () => null, session: () => ({}) as never },
            f: fauxFetch(m.appels),
            maintenant: () => m.horloge.t,
            refusAtelier: async () => null,
        });
        const outil = eteint.find((o) => o.nom === 'fichiers_lister')!;
        expect(await code(outil.executer({ projet: P1 }, m.ctx))).toBe('atelier_eteint');
    });
});

describe('outils MCP : aperçu et porte de l atelier', () => {
    it('compte hors porte : atelier_non_ouvert, et AUCUN dispatch', async () => {
        const m = monde();
        porteOuverte = false;
        expect(await code(appeler(m, 'apercu_lancer', { projet: P1 }))).toBe('atelier_non_ouvert');
        expect(dispatchs).toEqual([]);
    });

    it('compte dans la porte : le dispatch part', async () => {
        const m = monde();
        expect(await code(appeler(m, 'apercu_lancer', { projet: P1 }))).toBe('ok');
        expect(dispatchs).toEqual(['dispatch']);
    });

    it('sans atelier configuré (interrupteur éteint) : pas de dispatch', async () => {
        const m = monde();
        const sans = creerOutils({
            approbations: new RegistreJti(),
            entrepot: entrepotMemoire(m.etat),
            atelier: null,
            f: fauxFetch(m.appels),
            maintenant: () => m.horloge.t,
            refusAtelier: async () => null,
        });
        const outil = sans.find((o) => o.nom === 'apercu_lancer')!;
        expect(await code(outil.executer({ projet: P1 }, m.ctx))).toBe('atelier_indisponible');
        expect(dispatchs).toEqual([]);
    });
});

describe('outils MCP : annotations honnêtes', () => {
    it('chaque outil est nommé sans préfixe et jamais lecture et écriture à la fois', () => {
        const m = monde();
        for (const o of m.outils) {
            // sans préfixe : le Hub préfixe par l'app (30/11 : « builder.builder.projets_lister »)
            expect(o.nom).toMatch(/^[a-z_]+$/);
            expect(o.lecture && o.ecriture).toBe(false);
        }
        expect(
            m.outils
                .filter((o) => o.ecriture)
                .map((o) => o.nom)
                .sort(),
        ).toEqual(['fichier_creer', 'fichier_ecrire']);
    });

    it('aucun outil n ouvre un tour', () => {
        expect(monde().outils.some((o) => o.nom.includes('tour'))).toBe(false);
    });
});

describe('outils MCP : réveil de l atelier (Lovable-like, Hub 30/11)', () => {
    /** Atelier éteint jusqu'au dispatch, puis vivant ; chaque dispatch est journalisé. */
    function mondeEteint(opts: { porte?: boolean; demonMuet?: boolean } = {}) {
        const m = monde();
        let vivant = false;
        const reveils: string[] = [];
        const f = fauxFetch(m.appels);
        const outils = creerOutils({
            entrepot: entrepotMemoire(m.etat),
            atelier: {
                trouver: async () => (vivant ? 'job-1' : null),
                session: () =>
                    ({
                        agentUrl: 'http://demon.test',
                        jeton: 'j',
                        apercuUrl: 'https://p.test',
                    }) as never,
            },
            f: opts.demonMuet
                ? ((async (url: string | URL | Request, init?: RequestInit) =>
                      new URL(String(url)).pathname === '/health'
                          ? new Response('indisponible', { status: 503 })
                          : f(url, init)) as typeof fetch)
                : f,
            maintenant: () => m.horloge.t,
            dispatcher: async (projet) => {
                reveils.push(projet);
                vivant = true;
                return { agentUrl: 'http://demon.test', apercuUrl: 'https://p.test', jeton: 'j' };
            },
            refusAtelier: async () => ((opts.porte ?? true) ? null : 'plan sans atelier'),
            approbations: new RegistreJti(() => m.horloge.t.getTime(), 24 * 3600_000),
            attenteDemonMs: 50,
            pause: async () => undefined,
        });
        return { m, outils, reveils };
    }
    const question = {
        sub: ALICE,
        tenantId: ESPACE_A,
        initiative: 'utilisateur',
        approbation: 'q-reveil',
    };

    it('écriture approuvée sur un atelier éteint : réveil, attente du démon, PUIS tour (commit de départ) et écriture', async () => {
        const { m, outils, reveils } = mondeEteint();
        const outil = outils.find((o) => o.nom === 'fichier_ecrire')!;
        expect(
            await code(outil.executer({ projet: P1, chemin: 'a.txt', contenu: 'x' }, question)),
        ).toBe('ok');
        expect(reveils).toEqual([P1]);
        const ordre = m.appels.map((a) => a.chemin);
        expect(ordre.indexOf('/health')).toBeGreaterThanOrEqual(0);
        expect(ordre.indexOf('/health')).toBeLessThan(ordre.indexOf('/v1/git/commit'));
        expect(ordre.indexOf('/v1/git/commit')).toBeLessThan(ordre.indexOf('/v1/fs/write'));
        expect(m.etat.tours[0]?.commitDebut).toBe('abc1234');
    });

    it('lecture sur un atelier éteint : réveil puis lecture', async () => {
        const { outils, reveils } = mondeEteint();
        const outil = outils.find((o) => o.nom === 'fichiers_lister')!;
        expect(await code(outil.executer({ projet: P1 }, { sub: ALICE, tenantId: ESPACE_A }))).toBe(
            'ok',
        );
        expect(reveils).toEqual([P1]);
    });

    it('écriture SANS accord sur un atelier éteint : tour_requis et AUCUN réveil', async () => {
        const { outils, reveils } = mondeEteint();
        const outil = outils.find((o) => o.nom === 'fichier_ecrire')!;
        expect(
            await code(
                outil.executer(
                    { projet: P1, chemin: 'a.txt', contenu: 'x' },
                    { sub: ALICE, tenantId: ESPACE_A },
                ),
            ),
        ).toBe('tour_requis');
        expect(reveils).toEqual([]);
    });

    it('compte hors porte : atelier_non_ouvert, aucun réveil', async () => {
        const { outils, reveils } = mondeEteint({ porte: false });
        const outil = outils.find((o) => o.nom === 'fichier_ecrire')!;
        expect(
            await code(outil.executer({ projet: P1, chemin: 'a.txt', contenu: 'x' }, question)),
        ).toBe('atelier_non_ouvert');
        expect(reveils).toEqual([]);
    });

    it('démon pas encore prêt : atelier_en_reveil, aucune écriture ni tour', async () => {
        const { m, outils } = mondeEteint({ demonMuet: true });
        const outil = outils.find((o) => o.nom === 'fichier_ecrire')!;
        expect(
            await code(outil.executer({ projet: P1, chemin: 'a.txt', contenu: 'x' }, question)),
        ).toBe('atelier_en_reveil');
        expect(m.appels.some((a) => a.chemin === '/v1/fs/write')).toBe(false);
        expect(m.etat.tours).toHaveLength(0);
    });

    it('rejeu de la MÊME question après atelier_en_reveil : l écriture passe', async () => {
        let pret = false;
        let vivant = false;
        const m = monde();
        const base = fauxFetch(m.appels);
        const outils = creerOutils({
            entrepot: entrepotMemoire(m.etat),
            atelier: {
                trouver: async () => (vivant ? 'job-1' : null),
                session: () =>
                    ({
                        agentUrl: 'http://demon.test',
                        jeton: 'j',
                        apercuUrl: 'https://p.test',
                    }) as never,
            },
            f: (async (url: string | URL | Request, init?: RequestInit) =>
                new URL(String(url)).pathname === '/health' && !pret
                    ? new Response('', { status: 503 })
                    : base(url, init)) as typeof fetch,
            maintenant: () => m.horloge.t,
            dispatcher: async () => {
                vivant = true;
                return { agentUrl: 'http://demon.test', apercuUrl: 'https://p.test', jeton: 'j' };
            },
            refusAtelier: async () => null,
            approbations: new RegistreJti(() => m.horloge.t.getTime(), 24 * 3600_000),
            attenteDemonMs: 20,
            pause: async () => undefined,
        });
        const outil = outils.find((o) => o.nom === 'fichier_ecrire')!;
        const args = { projet: P1, chemin: 'a.txt', contenu: 'x' };
        expect(await code(outil.executer(args, question))).toBe('atelier_en_reveil');
        pret = true;
        expect(await code(outil.executer(args, question))).toBe('ok');
        expect(m.appels.some((a) => a.chemin === '/v1/fs/write')).toBe(true);
    });
});
