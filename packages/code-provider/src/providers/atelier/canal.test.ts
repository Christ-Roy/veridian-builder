/**
 * Canal WebSocket du démon : une connexion refusée est réessayée à attente croissante, et les abonnements sont rétablis
 * après reconnexion. Faux serveur : les deux premières connexions sont refusées (HTTP 503), la troisième est acceptée.
 */
import { describe, expect, test } from 'bun:test';

import { AtelierProvider, Canal } from './index';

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

    test('jeton renouvelé : la connexion se rouvre et les abonnements sont rejoués (rien n est oublié)', async () => {
        const faux = fauxDemon(0);
        try {
            const canal = new Canal(() => faux.url, { delaisMs: [20], dureeMaxMs: 10_000 });
            await canal.souscrire('watch', { type: 'watch.start', path: '/workspace' });
            await new Promise((r) => setTimeout(r, 100));
            canal.relancer();
            for (
                let i = 0;
                i < 40 && faux.messages.filter((m) => m.includes('watch.start')).length < 2;
                i++
            ) {
                await new Promise((r) => setTimeout(r, 25));
            }
            expect(faux.tentatives()).toBe(2);
            expect(faux.messages.filter((m) => m.includes('watch.start')).length).toBe(2);
            canal.fermer();
        } finally {
            faux.arreter();
        }
    });
});

/** Démon HTTP qui rend 503 (atelier en démarrage, relais sans backend) les `refus` premières fois sur /health. */
function fauxSante(refus: number) {
    let sondes = 0;
    const serveur = Bun.serve({
        port: 0,
        fetch(req) {
            if (new URL(req.url).pathname !== '/health') return new Response('?', { status: 404 });
            sondes += 1;
            if (sondes <= refus) return new Response('indisponible', { status: 503 });
            return Response.json({ ok: true });
        },
    });
    return {
        url: `http://127.0.0.1:${serveur.port}`,
        sondes: () => sondes,
        arreter: (): void => {
            void serveur.stop(true);
        },
    };
}

const sessionVers = (agentUrl: string) => ({
    agentUrl,
    apercuUrl: agentUrl,
    jeton: 'jeton-de-test',
    expiration: Date.now() + 3_600_000,
});

describe('ouverture du fournisseur atelier', () => {
    test('atelier en démarrage (503, 503) : initialize attend que le démon réponde avant tout appel', async () => {
        const faux = fauxSante(2);
        try {
            const p = new AtelierProvider({
                session: sessionVers(faux.url),
                delaisPretMs: [10],
                attentePretMs: 5000,
            });
            await p.initialize({});
            expect(faux.sondes()).toBe(3);
        } finally {
            faux.arreter();
        }
    });

    test('atelier muet : initialize échoue avec une erreur claire après l attente maximale', async () => {
        const faux = fauxSante(1_000_000);
        try {
            const p = new AtelierProvider({
                session: sessionVers(faux.url),
                delaisPretMs: [10],
                attentePretMs: 120,
            });
            const erreur = await p.initialize({}).catch((e: unknown) => e);
            expect((erreur as Error).message).toMatch(/atelier injoignable/);
        } finally {
            faux.arreter();
        }
    });
});
