import { describe, expect, test } from 'bun:test';

import type { ClientNomad } from './orchestrateur';
import { cleDuProjet, signerJeton } from '../publication/jeton';
import {
    AtelierIndisponible,
    AtelierRefuse,
    configAtelierDepuisEnv,
    Orchestrateur,
    ProjetInvalide,
} from './orchestrateur';

const PROJET = '3f9c2a1e-7b1d-4c2e-9a10-5d6e7f8a9b0c';
const AUTRE = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const SECRET = 'secret-maitre-de-test-0123456789';
const CONFIG = {
    secretMaitre: SECRET,
    modeleDemon: 'https://a-{projet}.agence-veridian.fr',
    domaineApercu: 'agence-veridian.fr',
    namespace: 'builder',
};
const MAINTENANT = 1_800_000_000_000;

type Appel = { methode: string; chemin: string; corps?: unknown };

/** Fausse Task API : un registre de jobs en mémoire, avec des modes de refus et d'injoignabilité. */
function fauxNomad(
    options: {
        refus?: boolean;
        injoignable?: boolean;
        /** Nomad refuse seulement l'arrêt (DELETE) : le jeton de l'app n'a pas ce droit en prod */
        arret403?: boolean;
        jobs?: Record<string, { Status: string; projet: string }>;
    } = {},
) {
    const jobs = new Map<string, { Status: string; Meta: Record<string, string> }>();
    for (const [id, j] of Object.entries(options.jobs ?? {})) {
        jobs.set(id, { Status: j.Status, Meta: { projet: j.projet } });
    }
    const appels: Appel[] = [];
    let n = 0;
    const client: ClientNomad = {
        async requete(methode, chemin, corps) {
            appels.push({ methode, chemin, corps });
            if (options.injoignable) throw new Error('connect ENOENT api.sock');
            if (options.refus) return { statut: 403, corps: 'Permission denied' };
            const brut = chemin.split('?')[0] ?? '';
            if (methode === 'GET' && brut === '/v1/jobs') {
                const prefixe = new URL(chemin, 'http://nomad').searchParams.get('prefix') ?? '';
                const liste = [...jobs]
                    .filter(([id]) => id.startsWith(prefixe))
                    .map(([ID, j]) => ({ ID, Status: j.Status }));
                return { statut: 200, corps: liste };
            }
            if (methode === 'GET' && brut.startsWith('/v1/job/')) {
                const id = decodeURIComponent(brut.slice('/v1/job/'.length));
                const j = jobs.get(id);
                return j
                    ? { statut: 200, corps: { ID: id, Meta: j.Meta } }
                    : { statut: 404, corps: 'job not found' };
            }
            if (methode === 'POST' && brut === '/v1/job/builder-purge/dispatch') {
                const id = `builder-purge/dispatch-${++n}-fake`;
                jobs.set(id, {
                    Status: 'pending',
                    Meta: (corps as { Meta: Record<string, string> }).Meta,
                });
                return { statut: 200, corps: { DispatchedJobID: id, EvalID: 'e' } };
            }
            if (methode === 'POST' && brut === '/v1/job/builder-projet/dispatch') {
                const id = `builder-projet/dispatch-${++n}-fake`;
                const meta = (corps as { Meta: Record<string, string> }).Meta;
                jobs.set(id, { Status: 'pending', Meta: meta });
                return { statut: 200, corps: { DispatchedJobID: id, EvalID: 'e' } };
            }
            if (methode === 'DELETE' && options.arret403)
                return { statut: 403, corps: 'Permission denied' };
            if (methode === 'DELETE' && brut.startsWith('/v1/job/')) {
                jobs.delete(decodeURIComponent(brut.slice('/v1/job/'.length)));
                return { statut: 200, corps: {} };
            }
            return { statut: 500, corps: 'route inattendue' };
        },
    };
    return { client, appels, jobs };
}

describe('configuration de l atelier', () => {
    test('sans variables Nomad ni secret : pas d atelier (l editeur reste en apercu bientot disponible)', () => {
        expect(configAtelierDepuisEnv({})).toBeNull();
        expect(
            configAtelierDepuisEnv({
                NOMAD_SECRETS_DIR: '/secrets',
                NOMAD_TOKEN: 'jeton',
                ATELIER_DEMON_URL_MODELE: 'https://a-{projet}.agence-veridian.fr',
                APERCU_DOMAINE: 'agence-veridian.fr',
            }),
        ).toBeNull();
    });

    test('interrupteur eteint par defaut : configuration complete sans ATELIER_ACTIF=1 reste sans atelier', () => {
        expect(
            configAtelierDepuisEnv({
                NOMAD_SECRETS_DIR: '/secrets',
                NOMAD_TOKEN: 'jeton-de-tache',
                ATELIER_SECRET: SECRET,
                ATELIER_DEMON_URL_MODELE: 'https://a-{projet}.agence-veridian.fr',
                APERCU_DOMAINE: 'agence-veridian.fr',
            }),
        ).toBeNull();
    });

    test('configuration complete : socket Task API, espace de noms par defaut builder', () => {
        const config = configAtelierDepuisEnv({
            ATELIER_ACTIF: '1',
            NOMAD_SECRETS_DIR: '/secrets',
            NOMAD_TOKEN: 'jeton-de-tache',
            ATELIER_SECRET: SECRET,
            ATELIER_DEMON_URL_MODELE: 'https://a-{projet}.agence-veridian.fr',
            APERCU_DOMAINE: 'agence-veridian.fr',
        });
        expect(config).not.toBeNull();
        expect(config?.socket).toBe('/secrets/api.sock');
        expect(config?.jeton).toBe('jeton-de-tache');
        expect(config?.namespace).toBe('builder');
    });
});

describe('orchestrateur de l atelier', () => {
    test('demarrer dispatche le job parametre : meta projet, cle du projet en payload, espace de noms', async () => {
        const { client, appels } = fauxNomad();
        await new Orchestrateur(CONFIG, client, () => MAINTENANT).demarrer(PROJET);

        const dispatch = appels.find((a) => a.methode === 'POST');
        expect(dispatch).toBeDefined();
        expect(dispatch?.chemin).toBe('/v1/job/builder-projet/dispatch?namespace=builder');
        const corps = dispatch?.corps as { Meta: Record<string, string>; Payload: string };
        expect(corps.Meta).toEqual({ projet: PROJET });
        expect(Buffer.from(corps.Payload, 'base64').toString('utf8')).toBe(
            cleDuProjet(SECRET, PROJET),
        );
    });

    test('demarrer reutilise un atelier vivant du meme projet, sans nouveau dispatch', async () => {
        const { client, appels } = fauxNomad({
            jobs: { 'builder-projet/dispatch-0-vivant': { Status: 'running', projet: PROJET } },
        });
        await new Orchestrateur(CONFIG, client, () => MAINTENANT).demarrer(PROJET);
        expect(appels.filter((a) => a.methode === 'POST')).toHaveLength(0);
    });

    test('un atelier mort, ou appartenant a un autre projet, n est pas reutilise', async () => {
        const { client, appels } = fauxNomad({
            jobs: {
                'builder-projet/dispatch-0-mort': { Status: 'dead', projet: PROJET },
                'builder-projet/dispatch-0-autre': { Status: 'running', projet: AUTRE },
            },
        });
        await new Orchestrateur(CONFIG, client, () => MAINTENANT).demarrer(PROJET);
        expect(appels.filter((a) => a.methode === 'POST')).toHaveLength(1);
    });

    test('vivants : les ateliers en attente ou en marche, ni les morts ni les purges', async () => {
        const { client } = fauxNomad({
            jobs: {
                'builder-projet/dispatch-0-mort': { Status: 'dead', projet: 'mort' },
                'builder-projet/dispatch-0-a': { Status: 'running', projet: PROJET },
                'builder-projet/dispatch-0-b': { Status: 'pending', projet: AUTRE },
                'builder-purge/dispatch-0-p': { Status: 'running', projet: 'purge' },
            },
        });
        const vivants = await new Orchestrateur(CONFIG, client, () => MAINTENANT).vivants();
        expect(vivants.sort()).toEqual([PROJET, AUTRE].sort());
    });

    test('deux demarrages simultanes ne dispatchent qu une fois', async () => {
        const { client, appels } = fauxNomad();
        const o = new Orchestrateur(CONFIG, client, () => MAINTENANT);
        await Promise.all([o.demarrer(PROJET), o.demarrer(PROJET)]);
        expect(appels.filter((a) => a.methode === 'POST')).toHaveLength(1);
    });

    test('la session donne les adresses derivees et un jeton signe pour ce projet', async () => {
        const { client } = fauxNomad();
        const session = await new Orchestrateur(CONFIG, client, () => MAINTENANT).demarrer(PROJET);
        expect(session.agentUrl).toBe(`https://a-${PROJET}.agence-veridian.fr`);
        expect(session.apercuUrl).toBe(`https://p-${PROJET}.agence-veridian.fr`);
        const [corps, mac] = session.jeton.split('.');
        expect(mac).toBeTruthy();
        expect(JSON.parse(Buffer.from(corps ?? '', 'base64url').toString('utf8')).p).toBe(PROJET);
        expect(session.expiration).toBeGreaterThan(MAINTENANT);
    });

    test('le jeton porte iat (emission) et une vie de 15 min au plus, meme si on en demande davantage', async () => {
        const { client } = fauxNomad();
        const session = await new Orchestrateur(CONFIG, client, () => MAINTENANT).demarrer(PROJET);
        const charge = JSON.parse(
            Buffer.from(session.jeton.split('.')[0] ?? '', 'base64url').toString('utf8'),
        ) as {
            iat?: number;
            exp: number;
        };
        const iat = Math.floor(MAINTENANT / 1000);
        expect(charge.iat).toBe(iat);
        expect(charge.exp - iat).toBeLessThanOrEqual(900);
        expect(charge.exp - iat).toBeGreaterThan(0);
        expect(session.expiration).toBe(charge.exp * 1000);
        // signerJeton plafonne a 15 min quel que soit le demande
        const brut = signerJeton(cleDuProjet(SECRET, PROJET), PROJET, 86_400, MAINTENANT);
        const chargeBrute = JSON.parse(
            Buffer.from(brut.split('.')[0] ?? '', 'base64url').toString('utf8'),
        ) as {
            iat: number;
            exp: number;
        };
        expect(chargeBrute.exp - chargeBrute.iat).toBe(900);
    });

    test('arreter supprime l atelier vivant du projet (purge)', async () => {
        const { client, appels, jobs } = fauxNomad({
            jobs: { 'builder-projet/dispatch-0-vivant': { Status: 'running', projet: PROJET } },
        });
        const arrete = await new Orchestrateur(CONFIG, client, () => MAINTENANT).arreter(PROJET);
        expect(arrete).toBe(true);
        const suppression = appels.find((a) => a.methode === 'DELETE');
        expect(suppression?.chemin).toBe(
            '/v1/job/builder-projet%2Fdispatch-0-vivant?purge=true&namespace=builder',
        );
        expect(jobs.size).toBe(0);
    });

    test('arreter sans atelier ne fait rien', async () => {
        const { client, appels } = fauxNomad();
        expect(await new Orchestrateur(CONFIG, client, () => MAINTENANT).arreter(PROJET)).toBe(
            false,
        );
        expect(appels.filter((a) => a.methode === 'DELETE')).toHaveLength(0);
    });

    test('Nomad refuse (403) : erreur de refus explicite, jamais une session', async () => {
        const { client } = fauxNomad({ refus: true });
        await expect(
            new Orchestrateur(CONFIG, client, () => MAINTENANT).demarrer(PROJET),
        ).rejects.toBeInstanceOf(AtelierRefuse);
    });

    test('Nomad injoignable : AtelierIndisponible (l editeur affiche apercu bientot disponible)', async () => {
        const { client } = fauxNomad({ injoignable: true });
        await expect(
            new Orchestrateur(CONFIG, client, () => MAINTENANT).demarrer(PROJET),
        ).rejects.toBeInstanceOf(AtelierIndisponible);
    });

    test('projet mal forme refuse avant tout appel a Nomad', async () => {
        const { client, appels } = fauxNomad();
        await expect(
            new Orchestrateur(CONFIG, client, () => MAINTENANT).demarrer('../../etc'),
        ).rejects.toBeInstanceOf(ProjetInvalide);
        expect(appels).toHaveLength(0);
    });

    test('seul un UUID en minuscules est un projet : le relais ne sert que cette forme', async () => {
        for (const id of [
            'projet-test-1',
            PROJET.toUpperCase(),
            PROJET.replaceAll('-', ''),
            `${PROJET}0`,
        ]) {
            const { client, appels } = fauxNomad();
            await expect(
                new Orchestrateur(CONFIG, client, () => MAINTENANT).demarrer(id),
            ).rejects.toBeInstanceOf(ProjetInvalide);
            expect(appels).toHaveLength(0);
        }
    });
});

describe('purge du dossier d un projet supprime', () => {
    test('arrete l atelier vivant AVANT de dispatcher builder-purge (meta projet, sans payload)', async () => {
        const { client, appels, jobs } = fauxNomad({
            jobs: { 'builder-projet/dispatch-0-vivant': { Status: 'running', projet: PROJET } },
        });
        const job = await new Orchestrateur(CONFIG, client, () => MAINTENANT).purger(PROJET);
        const iArret = appels.findIndex((a) => a.methode === 'DELETE');
        const iPurge = appels.findIndex((a) =>
            a.chemin.startsWith('/v1/job/builder-purge/dispatch'),
        );
        expect(iArret).toBeGreaterThanOrEqual(0);
        expect(iPurge).toBeGreaterThan(iArret);
        expect(appels[iPurge]?.chemin).toBe('/v1/job/builder-purge/dispatch?namespace=builder');
        expect(appels[iPurge]?.corps).toEqual({ Meta: { projet: PROJET } });
        expect(job).toBe('builder-purge/dispatch-1-fake');
        expect([...jobs.keys()].some((id) => id.startsWith('builder-projet/'))).toBe(false);
    });

    test('sans atelier vivant : la purge part quand meme (dossier eteint)', async () => {
        const { client, appels } = fauxNomad();
        await new Orchestrateur(CONFIG, client, () => MAINTENANT).purger(PROJET);
        expect(appels.filter((a) => a.methode === 'DELETE')).toHaveLength(0);
        expect(appels.some((a) => a.chemin.startsWith('/v1/job/builder-purge/dispatch'))).toBe(
            true,
        );
    });

    test('projet mal forme : aucune purge, aucun appel', async () => {
        const { client, appels } = fauxNomad();
        await expect(
            new Orchestrateur(CONFIG, client, () => MAINTENANT).purger('../..'),
        ).rejects.toBeInstanceOf(ProjetInvalide);
        expect(appels).toHaveLength(0);
    });

    test('Nomad refuse la purge : erreur de refus, jamais un succes muet', async () => {
        const { client } = fauxNomad({ refus: true });
        await expect(
            new Orchestrateur(CONFIG, client, () => MAINTENANT).purger(PROJET),
        ).rejects.toBeInstanceOf(AtelierRefuse);
    });
});

describe('arrêt par le démon quand Nomad refuse (403, prod 30/11)', () => {
    /** Faux démon : /v1/fermer accepté termine le job batch du projet dans le faux Nomad. */
    function fauxDemon(jobs: Map<string, unknown>, repond = true) {
        const appels: { url: string; init?: RequestInit }[] = [];
        const f = (async (url: string | URL | Request, init?: RequestInit) => {
            appels.push({ url: String(url), init });
            if (!repond) throw new Error('connect ECONNREFUSED');
            if (String(url).endsWith('/v1/fermer')) {
                for (const id of [...jobs.keys()])
                    if (id.startsWith('builder-projet/')) jobs.delete(id);
                return new Response('{"closing":true}', { status: 200 });
            }
            return new Response('{}', { status: 404 });
        }) as typeof fetch;
        return { f, appels };
    }
    const vivant = { 'builder-projet/dispatch-0-vivant': { Status: 'running', projet: PROJET } };

    test('arrêt refusé par Nomad : le démon est fermé (jeton du projet, nonce), et l arrêt réussit', async () => {
        const { client, jobs } = fauxNomad({ jobs: vivant, arret403: true });
        const demon = fauxDemon(jobs);
        const o = new Orchestrateur(CONFIG, client, () => MAINTENANT, {
            f: demon.f,
            pause: async () => undefined,
        });
        expect(await o.arreter(PROJET)).toBe(true);
        const appel = demon.appels.find((a) => a.url.endsWith('/v1/fermer'));
        expect(appel?.url).toBe(`https://a-${PROJET}.agence-veridian.fr/v1/fermer`);
        const entetes = appel?.init?.headers as Record<string, string>;
        expect(entetes.Authorization).toMatch(/^Bearer .+\..+/);
        expect(entetes['X-Nonce']).toMatch(/^[0-9a-f]{32}$/);
    });

    test('purge après arrêt par le démon : attend la mort de l atelier, puis dispatche builder-purge', async () => {
        const { client, jobs, appels } = fauxNomad({ jobs: vivant, arret403: true });
        const demon = fauxDemon(jobs);
        const o = new Orchestrateur(CONFIG, client, () => MAINTENANT, {
            f: demon.f,
            pause: async () => undefined,
        });
        await o.purger(PROJET);
        expect(appels.some((a) => a.chemin.startsWith('/v1/job/builder-purge/dispatch'))).toBe(
            true,
        );
    });

    test('Nomad refuse ET démon injoignable : refus explicite, aucune purge', async () => {
        const { client, jobs, appels } = fauxNomad({ jobs: vivant, arret403: true });
        const demon = fauxDemon(jobs, false);
        const o = new Orchestrateur(CONFIG, client, () => MAINTENANT, {
            f: demon.f,
            pause: async () => undefined,
        });
        await expect(o.purger(PROJET)).rejects.toBeInstanceOf(AtelierRefuse);
        expect(appels.some((a) => a.chemin.startsWith('/v1/job/builder-purge/dispatch'))).toBe(
            false,
        );
    });

    test('atelier qui ne meurt pas : purge reportée avec une erreur claire, aucun dispatch', async () => {
        const { client, appels } = fauxNomad({ jobs: vivant, arret403: true });
        const f = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch;
        const o = new Orchestrateur(CONFIG, client, () => MAINTENANT, {
            f,
            pause: async () => undefined,
            attenteArretMs: 0,
        });
        await expect(o.purger(PROJET)).rejects.toBeInstanceOf(AtelierIndisponible);
        expect(appels.some((a) => a.chemin.startsWith('/v1/job/builder-purge/dispatch'))).toBe(
            false,
        );
    });
});
