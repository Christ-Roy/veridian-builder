import { beforeEach, describe, expect, it } from 'bun:test';

import type { EtatMemoire } from './entrepot.memoire';
import type { DepsTours, Porteur } from './tours';
import { entrepotMemoire, etatInitial } from './entrepot.memoire';
import { McpErreur } from './protocole';
import { annulerDernierTour, DUREE_TOUR_MS, fermerTour, ouvrirTour } from './tours';

const P1 = '11111111-1111-4111-8111-111111111111';
const PORTEUR: Porteur = { sub: 'alice', tenantId: 'espace-A' };

function atelier() {
    return {
        async trouver() {
            return 'job-1';
        },
        async session() {
            return { agentUrl: 'http://demon.test', jeton: 'j' };
        },
    };
}

/** Démon : commit donne des SHA successifs ; restaurer peut être mis en conflit. */
function demon(opts: { conflit?: boolean } = {}) {
    const appels: { chemin: string; corps: Record<string, unknown> }[] = [];
    let n = 0;
    const f = (async (url: string | URL | Request, init?: RequestInit) => {
        const chemin = new URL(String(url)).pathname;
        appels.push({ chemin, corps: JSON.parse(String(init?.body ?? '{}')) });
        if (chemin === '/v1/git/commit')
            return new Response(JSON.stringify({ sha: `sha${++n}` }), { status: 200 });
        if (chemin === '/v1/git/restaurer') {
            if (opts.conflit) return new Response('{"error":"conflit"}', { status: 409 });
            return new Response(JSON.stringify({ sha: 'revert1' }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
    }) as typeof fetch;
    return { f, appels };
}

function deps(
    etat: EtatMemoire,
    horloge: { t: Date },
    f: typeof fetch,
    avecAtelier = true,
): DepsTours {
    return {
        entrepot: entrepotMemoire(etat),
        atelier: avecAtelier ? atelier() : null,
        f,
        maintenant: () => horloge.t,
    };
}

describe('cycle de vie du tour', () => {
    let etat: EtatMemoire;
    let horloge: { t: Date };

    beforeEach(() => {
        etat = etatInitial();
        horloge = { t: new Date('2026-12-01T10:00:00Z') };
    });

    it('l ouverture prend le commit de début et lie le tour à l espace', async () => {
        const { f } = demon();
        const tour = await ouvrirTour(deps(etat, horloge, f), PORTEUR, P1);
        expect(tour.commitDebut).toBe('sha1');
        expect(etat.tours[0]!.tenantId).toBe('espace-A');
        expect(etat.tours[0]!.expireLe.getTime() - horloge.t.getTime()).toBe(DUREE_TOUR_MS);
    });

    it('la fermeture prend le commit de fin, une seule fois', async () => {
        const { f } = demon();
        await ouvrirTour(deps(etat, horloge, f), PORTEUR, P1);
        expect(await fermerTour(deps(etat, horloge, f), PORTEUR, P1)).toBe(1);
        expect(etat.tours[0]!.fermeLe).not.toBeNull();
        expect(etat.tours[0]!.commitFin).toBe('sha2');
        expect(await fermerTour(deps(etat, horloge, f), PORTEUR, P1)).toBe(0);
    });

    it('pendant le commit de fin, le tour reste ouvert : un tour fermé a toujours son commit de fin', async () => {
        const { f: base } = demon();
        const vus: (Date | null)[] = [];
        const f = (async (url: string | URL | Request, init?: RequestInit) => {
            if (new URL(String(url)).pathname === '/v1/git/commit' && etat.tours[0])
                vus.push(etat.tours[0].fermeLe);
            return base(url, init);
        }) as typeof fetch;
        await ouvrirTour(deps(etat, horloge, f), PORTEUR, P1);
        await fermerTour(deps(etat, horloge, f), PORTEUR, P1);
        // commit de début (pas encore de tour), puis commit de fin : le tour n'était pas encore fermé
        expect(vus).toEqual([null]);
        expect(etat.tours[0]!.commitFin).toBe('sha2');
    });

    it('un tour expiré resté ouvert est fermé avec son commit de fin', async () => {
        const { f } = demon();
        await ouvrirTour(deps(etat, horloge, f), PORTEUR, P1);
        horloge.t = new Date(horloge.t.getTime() + DUREE_TOUR_MS + 1000);
        expect(await fermerTour(deps(etat, horloge, f), PORTEUR, P1)).toBe(1);
        expect(etat.tours[0]!.commitFin).toBe('sha2');
    });

    it('sans atelier, ouvrir et fermer restent valides (aucun commit)', async () => {
        const { f } = demon();
        const tour = await ouvrirTour(deps(etat, horloge, f, false), PORTEUR, P1);
        expect(tour.commitDebut).toBeNull();
        expect(await fermerTour(deps(etat, horloge, f, false), PORTEUR, P1)).toBe(1);
    });

    it('annuler refuse tant qu un tour est ouvert', async () => {
        const { f } = demon();
        await ouvrirTour(deps(etat, horloge, f), PORTEUR, P1);
        await expect(annulerDernierTour(deps(etat, horloge, f), PORTEUR, P1)).rejects.toMatchObject(
            { code: 'tour_ouvert' },
        );
    });

    it('annuler sans tour fermé : rien_a_annuler', async () => {
        const { f } = demon();
        await expect(annulerDernierTour(deps(etat, horloge, f), PORTEUR, P1)).rejects.toMatchObject(
            { code: 'rien_a_annuler' },
        );
    });

    it('annuler le dernier tour fermé appelle un revert du commit de fin', async () => {
        const d = demon();
        await ouvrirTour(deps(etat, horloge, d.f), PORTEUR, P1);
        await fermerTour(deps(etat, horloge, d.f), PORTEUR, P1);
        const r = await annulerDernierTour(deps(etat, horloge, d.f), PORTEUR, P1);
        expect(r.sha).toBe('revert1');
        const restaure = d.appels.find((a) => a.chemin === '/v1/git/restaurer');
        expect(restaure?.corps).toEqual({ sha: 'sha2' });
    });

    it('un revert en conflit est refusé proprement', async () => {
        const d = demon({ conflit: true });
        await ouvrirTour(deps(etat, horloge, d.f), PORTEUR, P1);
        await fermerTour(deps(etat, horloge, d.f), PORTEUR, P1);
        const e = await annulerDernierTour(deps(etat, horloge, d.f), PORTEUR, P1).catch(
            (x: unknown) => x,
        );
        expect(e).toBeInstanceOf(McpErreur);
        expect((e as McpErreur).code).toBe('annulation_en_conflit');
    });
});
