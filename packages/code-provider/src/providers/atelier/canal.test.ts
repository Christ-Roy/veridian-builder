/**
 * Canal WebSocket du démon : une connexion refusée est réessayée à attente croissante, et les abonnements sont rétablis
 * après reconnexion. Faux serveur : les deux premières connexions sont refusées (HTTP 503), la troisième est acceptée.
 */
import { describe, expect, test } from 'bun:test';

import { Canal } from './index';

function fauxDemon(refus: number) {
    let tentatives = 0;
    const messages: string[] = [];
    const serveur = Bun.serve({
        port: 0,
        fetch(req, srv) {
            tentatives += 1;
            if (tentatives <= refus) return new Response('indisponible', { status: 503 });
            if (srv.upgrade(req)) return undefined;
            return new Response('pas une websocket', { status: 400 });
        },
        websocket: {
            message(_ws, m) {
                messages.push(String(m));
            },
        },
    });
    return {
        url: `ws://127.0.0.1:${serveur.port}/v1/ws`,
        tentatives: () => tentatives,
        messages,
        arreter: (): void => {
            void serveur.stop(true);
        },
    };
}

describe('canal WebSocket du démon', () => {
    test('deux refus puis acceptation : le canal finit connecté', async () => {
        const faux = fauxDemon(2);
        try {
            const canal = new Canal(() => faux.url, { delaisMs: [20, 40, 80], dureeMaxMs: 10_000 });
            const ws = await canal.ouvrir();
            expect(ws.readyState).toBe(WebSocket.OPEN);
            expect(faux.tentatives()).toBe(3);
            canal.fermer();
        } finally {
            faux.arreter();
        }
    });

    test('abonnement rétabli après reconnexion : rejoué sur la nouvelle connexion', async () => {
        const faux = fauxDemon(0);
        try {
            const canal = new Canal(() => faux.url, { delaisMs: [20], dureeMaxMs: 10_000 });
            await canal.souscrire('watch', { type: 'watch.start', path: '/workspace' });
            await new Promise((r) => setTimeout(r, 100));
            expect(faux.messages.filter((m) => m.includes('watch.start')).length).toBe(1);
            canal.fermer();
        } finally {
            faux.arreter();
        }
    });

    test('refus permanent : abandon avec une erreur claire après la durée maximale', async () => {
        const faux = fauxDemon(1_000_000);
        try {
            const canal = new Canal(() => faux.url, { delaisMs: [10], dureeMaxMs: 150 });
            const erreur = await canal.ouvrir().catch((e: unknown) => e);
            expect(erreur).toBeInstanceOf(Error);
            expect((erreur as Error).message).toMatch(/abandon|injoignable/);
        } finally {
            faux.arreter();
        }
    });
});
