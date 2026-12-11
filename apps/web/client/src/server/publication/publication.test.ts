import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { lireArchive, ErreurArchive } from './archive';
import { normaliserChemin } from './chemins';
import { ConstructeurAtelier, ConstructeurDeTest, ErreurConstruction, resolveurDemonDepuisEnv } from './constructeur';
import { cleDuProjet, signerJeton } from './jeton';
import { DepotMemoire, type DepotPublication } from './depot';
import { resoudreHote, slugPublicable } from './hote';
import { ServicePublication, ErreurPublication } from './service';
import { servirSite } from './servir';

const DOMAINE = 'sites.test';

/* ---------- fabrique de tar.gz (en-têtes ustar, somme valide) ---------- */

interface EntreeTar {
    nom: string;
    contenu?: Buffer | string;
    type?: string;
}

function enTete(nom: string, taille: number, type: string): Buffer {
    const b = Buffer.alloc(512);
    b.write(nom, 0, 100, 'utf8');
    b.write('0000644\0', 100, 8);
    b.write('0000000\0', 108, 8);
    b.write('0000000\0', 116, 8);
    b.write(taille.toString(8).padStart(11, '0') + '\0', 124, 12);
    b.write('00000000000\0', 136, 12);
    b.write('        ', 148, 8);
    b.write(type, 156, 1);
    b.write('ustar\0', 257, 6);
    b.write('00', 263, 2);
    let somme = 0;
    for (let i = 0; i < 512; i++) somme += b[i]!;
    b.write(somme.toString(8).padStart(6, '0') + '\0 ', 148, 8);
    return b;
}

function tgz(entrees: EntreeTar[]): Buffer {
    const morceaux: Buffer[] = [];
    for (const e of entrees) {
        const c = typeof e.contenu === 'string' ? Buffer.from(e.contenu, 'utf8') : (e.contenu ?? Buffer.alloc(0));
        morceaux.push(enTete(e.nom, c.length, e.type ?? '0'));
        morceaux.push(c);
        const bourrage = (512 - (c.length % 512)) % 512;
        morceaux.push(Buffer.alloc(bourrage));
    }
    morceaux.push(Buffer.alloc(1024));
    return gzipSync(Buffer.concat(morceaux));
}

const SITE_OK: EntreeTar[] = [
    { nom: './index.html', contenu: '<h1>accueil v1</h1>' },
    { nom: './404.html', contenu: '<h1>perdu</h1>' },
    { nom: './about.html', contenu: '<h1>a propos</h1>' },
    { nom: './_next/static/app.js', contenu: 'console.log(1)' },
    { nom: './logo.svg', contenu: '<svg onload="alert(1)"></svg>' },
];

function requete(chemin: string, hote: string, extra: Record<string, string> = {}, methode = 'GET'): Request {
    return new Request(`https://${hote}${chemin}`, { method: methode, headers: { host: hote, ...extra } });
}

/** Dépôt espion : compte les appels, pour prouver qu'un hôte inconnu ne touche pas la base. */
function depotEspion(inner: DepotPublication): DepotPublication & { appels: number } {
    const e = {
        appels: 0,
        trouverParProjet: (p: string) => { e.appels++; return inner.trouverParProjet(p); },
        trouverParSlug: (s: string) => { e.appels++; return inner.trouverParSlug(s); },
        publierVersion: (n: Parameters<DepotPublication['publierVersion']>[0]) => { e.appels++; return inner.publierVersion(n); },
        revenirVersionPrecedente: (p: string) => { e.appels++; return inner.revenirVersionPrecedente(p); },
        changerEtat: (p: string, et: Parameters<DepotPublication['changerEtat']>[1]) => { e.appels++; return inner.changerEtat(p, et); },
        lireFichier: (id: string, v: number, c: string) => { e.appels++; return inner.lireFichier(id, v, c); },
    };
    return e;
}

function service(archive: Buffer, depot: DepotPublication = new DepotMemoire(), limites?: { octets: number; fichiers: number }) {
    return new ServicePublication({
        depot,
        constructeur: new ConstructeurDeTest(archive),
        domaine: DOMAINE,
        peutPublier: async () => ({ autorise: true }),
        limites,
    });
}

const PROJET = '11111111-1111-4111-8111-111111111111';
const AUTEUR = '22222222-2222-4222-8222-222222222222';

/* ---------- chemins ---------- */

describe('normaliserChemin', () => {
    test('accepte les chemins relatifs usuels', () => {
        expect(normaliserChemin('index.html')).toBe('index.html');
        expect(normaliserChemin('./a/b.css')).toBe('a/b.css');
        expect(normaliserChemin('_next/static/x.js')).toBe('_next/static/x.js');
    });

    test('refuse chemin malicieux, absolu, antislash, octet nul, lecteur', () => {
        for (const mauvais of ['../x', 'a/../../b', '/etc/passwd', 'a\\b', 'a\0b', 'C:/x', 'a//b', '', './', '..', 'a/./..']) {
            expect(normaliserChemin(mauvais)).toBeNull();
        }
    });
});

/* ---------- hôtes ---------- */

describe('resoudreHote', () => {
    test('un slug sous le domaine des sites donne un site', () => {
        expect(resoudreHote(`monsite.${DOMAINE}`, DOMAINE)).toEqual({ type: 'site', slug: 'monsite' });
        expect(resoudreHote(`MonSite.${DOMAINE}:443`, DOMAINE)).toEqual({ type: 'site', slug: 'monsite' });
    });

    test('étiquette imbriquée ou invalide : inconnu', () => {
        expect(resoudreHote(`a.b.${DOMAINE}`, DOMAINE)).toEqual({ type: 'inconnu' });
        expect(resoudreHote(`-x.${DOMAINE}`, DOMAINE)).toEqual({ type: 'inconnu' });
    });

    test('apex, autre domaine ou domaine non configuré : hors (Builder)', () => {
        expect(resoudreHote(DOMAINE, DOMAINE)).toEqual({ type: 'hors' });
        expect(resoudreHote('builder.app.exemple.test', DOMAINE)).toEqual({ type: 'hors' });
        expect(resoudreHote(`x.${DOMAINE}`, undefined)).toEqual({ type: 'hors' });
    });

    test('slugs réservés non publiables', () => {
        expect(slugPublicable('api')).toBe(false);
        expect(slugPublicable('boutique-dupont')).toBe(true);
    });

    test('aperçus p-* et a-* : jamais un site publié, ni par slug ni par hôte', () => {
        expect(slugPublicable('p-boutique')).toBe(false);
        expect(slugPublicable('a-boutique')).toBe(false);
        expect(resoudreHote(`p-boutique.${DOMAINE}`, DOMAINE)).toEqual({ type: 'hors' });
        expect(resoudreHote(`a-boutique.${DOMAINE}`, DOMAINE)).toEqual({ type: 'hors' });
    });

    test('noms de service réservés : www, smtp, mail, certif et autres', () => {
        for (const nom of ['www', 'smtp', 'mail', 'certif', 'imap', 'autodiscover']) {
            expect(slugPublicable(nom)).toBe(false);
            expect(resoudreHote(`${nom}.${DOMAINE}`, DOMAINE)).toEqual({ type: 'hors' });
        }
    });
});

/* ---------- archive ---------- */

describe('lireArchive', () => {
    test('lit une archive saine et normalise les chemins', () => {
        const fichiers = lireArchive(tgz(SITE_OK));
        expect(fichiers.map((f) => f.chemin)).toEqual(['index.html', '404.html', 'about.html', '_next/static/app.js', 'logo.svg']);
        expect(fichiers[0]!.contenu.toString()).toBe('<h1>accueil v1</h1>');
    });

    test('lit une archive produite par le vrai tar, comme l atelier (racine « ./ » et sous-dossiers)', () => {
        // 11/12 : la racine « ./ » faisait refuser toute vraie publication ; les archives fabriquées à la main l'omettaient.
        const out = mkdtempSync(path.join(tmpdir(), 'out-'));
        mkdirSync(path.join(out, '_next', 'static'), { recursive: true });
        writeFileSync(path.join(out, 'index.html'), '<h1>vitrine</h1>');
        writeFileSync(path.join(out, '_next', 'static', 'app.js'), 'console.log(1)');
        const r = spawnSync('tar', ['-czf', '-', '-C', out, '.'], { maxBuffer: 1 << 20 });
        expect(r.status).toBe(0);
        const chemins = lireArchive(r.stdout).map((f) => f.chemin).sort();
        expect(chemins).toEqual(['_next/static/app.js', 'index.html']);
        // Un dossier hors racine reste refusé.
        expect(() => lireArchive(tgz([{ nom: '../x/', type: '5' }]))).toThrow(ErreurArchive);
    });

    test('refuse un chemin qui sort de la racine', () => {
        expect(() => lireArchive(tgz([{ nom: '../evil.html', contenu: 'x' }]))).toThrow(ErreurArchive);
        try {
            lireArchive(tgz([{ nom: 'ok/../../evil.html', contenu: 'x' }]));
            throw new Error('aurait dû échouer');
        } catch (e) {
            expect((e as ErreurArchive).code).toBe('chemin_refuse');
        }
    });

    test('refuse un lien symbolique', () => {
        try {
            lireArchive(tgz([{ nom: 'index.html', contenu: '' , type: '2' }]));
            throw new Error('aurait dû échouer');
        } catch (e) {
            expect((e as ErreurArchive).code).toBe('type_refuse');
        }
    });

    test('refuse une archive trop grosse (décompressée)', () => {
        const archive = tgz([{ nom: 'index.html', contenu: Buffer.alloc(5000, 1) }]);
        try {
            lireArchive(archive, { octets: 1000, fichiers: 10 });
            throw new Error('aurait dû échouer');
        } catch (e) {
            expect((e as ErreurArchive).code).toBe('trop_gros');
        }
    });

    test('refuse une archive piégée qui se décompresse énormément', () => {
        const bombe = gzipSync(Buffer.alloc(200 * 1024 * 1024, 0));
        expect(bombe.length).toBeLessThan(1024 * 1024);
        try {
            lireArchive(bombe);
            throw new Error('aurait dû échouer');
        } catch (e) {
            expect((e as ErreurArchive).code).toBe('trop_gros');
        }
    });

    test('refuse trop de fichiers', () => {
        try {
            lireArchive(tgz(SITE_OK), { octets: 10_000_000, fichiers: 2 });
            throw new Error('aurait dû échouer');
        } catch (e) {
            expect((e as ErreurArchive).code).toBe('trop_de_fichiers');
        }
    });

    test('refuse un doublon et une somme d’en-tête fausse', () => {
        try {
            lireArchive(tgz([{ nom: 'a.html', contenu: '1' }, { nom: './a.html', contenu: '2' }]));
            throw new Error('aurait dû échouer');
        } catch (e) {
            expect((e as ErreurArchive).code).toBe('doublon');
        }
        const brut = Buffer.from(gunzipSync(tgz([{ nom: 'a.html', contenu: '1' }])));
        brut[10] = 0x58; // altère le nom sans refaire la somme
        try {
            lireArchive(gzipSync(brut));
            throw new Error('aurait dû échouer');
        } catch (e) {
            expect((e as ErreurArchive).code).toBe('format');
        }
    });
});

/* ---------- publication et service ---------- */

describe('publication', () => {
    test('publie puis sert index, pages propres, 404 du site et SVG sûr', async () => {
        const depot = new DepotMemoire();
        const s = service(tgz(SITE_OK), depot);
        const r = await s.publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        expect(r.version).toBe(1);
        expect(r.url).toBe(`https://boutique.${DOMAINE}`);

        const h = `boutique.${DOMAINE}`;
        const accueil = await servirSite(requete('/', h), { depot, domaine: DOMAINE });
        expect(accueil.status).toBe(200);
        expect(accueil.headers.get('content-type')).toBe('text/html; charset=utf-8');
        expect(await accueil.text()).toBe('<h1>accueil v1</h1>');
        expect(accueil.headers.get('x-content-type-options')).toBe('nosniff');
        expect(accueil.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
        expect(accueil.headers.get('etag')).toMatch(/^"[0-9a-f]{64}"$/);

        const propre = await servirSite(requete('/about', h), { depot, domaine: DOMAINE });
        expect(await propre.text()).toBe('<h1>a propos</h1>');
        // Export de Next sans trailingSlash : about.html doit répondre aussi à /about/ (lien de fiche produit).
        const barre = await servirSite(requete('/about/', h), { depot, domaine: DOMAINE });
        expect(barre.status).toBe(200);
        expect(await barre.text()).toBe('<h1>a propos</h1>');

        const perdu = await servirSite(requete('/nexiste-pas', h), { depot, domaine: DOMAINE });
        expect(perdu.status).toBe(404);
        expect(await perdu.text()).toBe('<h1>perdu</h1>');

        const svg = await servirSite(requete('/logo.svg', h), { depot, domaine: DOMAINE });
        expect(svg.headers.get('content-security-policy')).toContain('sandbox');

        const cache = await servirSite(requete('/_next/static/app.js', h), { depot, domaine: DOMAINE });
        expect(cache.headers.get('cache-control')).toContain('immutable');
    });

    test('304 quand l’ETag correspond', async () => {
        const depot = new DepotMemoire();
        await service(tgz(SITE_OK), depot).publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        const h = `boutique.${DOMAINE}`;
        const premiere = await servirSite(requete('/', h), { depot, domaine: DOMAINE });
        const etag = premiere.headers.get('etag')!;
        const seconde = await servirSite(requete('/', h, { 'if-none-match': etag }), { depot, domaine: DOMAINE });
        expect(seconde.status).toBe(304);
    });

    test('bascule : v2 servie, retour à v1, dépublication en 404, republication', async () => {
        const depot = new DepotMemoire();
        const s = service(tgz(SITE_OK), depot);
        await s.publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        const v2 = tgz([{ nom: 'index.html', contenu: '<h1>accueil v2</h1>' }]);
        const s2 = new ServicePublication({ depot, constructeur: new ConstructeurDeTest(v2), domaine: DOMAINE, peutPublier: async () => ({ autorise: true }) });
        const r2 = await s2.publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        expect(r2.version).toBe(2);
        const h = `boutique.${DOMAINE}`;
        expect(await (await servirSite(requete('/', h), { depot, domaine: DOMAINE })).text()).toBe('<h1>accueil v2</h1>');

        await s.revenir(PROJET);
        expect(await (await servirSite(requete('/', h), { depot, domaine: DOMAINE })).text()).toBe('<h1>accueil v1</h1>');

        await s.depublier(PROJET);
        expect((await servirSite(requete('/', h), { depot, domaine: DOMAINE })).status).toBe(404);

        const r3 = await s.publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        expect(r3.version).toBe(3);
        expect((await servirSite(requete('/', h), { depot, domaine: DOMAINE })).status).toBe(200);
    });

    test('bascule atomique : une panne en pleine publication laisse la version servie intacte', async () => {
        const depot = new DepotMemoire();
        const s = service(tgz(SITE_OK), depot);
        await s.publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        const h = `boutique.${DOMAINE}`;
        depot.echecAvantValidation = true;
        const v2 = tgz([{ nom: 'index.html', contenu: '<h1>casse</h1>' }]);
        const s2 = new ServicePublication({ depot, constructeur: new ConstructeurDeTest(v2), domaine: DOMAINE, peutPublier: async () => ({ autorise: true }) });
        await expect(s2.publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR })).rejects.toThrow('panne simulée');
        depot.echecAvantValidation = false;
        expect(await (await servirSite(requete('/', h), { depot, domaine: DOMAINE })).text()).toBe('<h1>accueil v1</h1>');
        expect((await s.etat(PROJET))!.version).toBe(1);
    });

    test('ménage : seules la version servie et la précédente restent', async () => {
        const depot = new DepotMemoire();
        const s = service(tgz(SITE_OK), depot);
        await s.publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        for (let i = 0; i < 3; i++) await s.publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        const pub = (await depot.trouverParProjet(PROJET))!;
        expect((depot as DepotMemoire).versionsPresentes(pub.id)).toEqual([3, 4]);
    });

    test('archive trop grosse : refusée, rien n’est écrit', async () => {
        const depot = new DepotMemoire();
        const s = service(tgz(SITE_OK), depot, { octets: 50, fichiers: 100 });
        await expect(s.publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR })).rejects.toMatchObject({ code: 'trop_gros' });
        expect(await depot.trouverParProjet(PROJET)).toBeNull();
    });

    test('chemin malicieux dans l’archive : refusé, rien n’est écrit', async () => {
        const depot = new DepotMemoire();
        const s = service(tgz([{ nom: 'index.html', contenu: 'ok' }, { nom: '../../etc/passwd', contenu: 'x' }]), depot);
        await expect(s.publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR })).rejects.toMatchObject({ code: 'chemin_refuse' });
        expect(await depot.trouverParProjet(PROJET)).toBeNull();
    });

    test('pas d’index.html : refusé ; slug réservé : refusé', async () => {
        const depot = new DepotMemoire();
        await expect(service(tgz([{ nom: 'a.html', contenu: 'x' }]), depot)
            .publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR })).rejects.toMatchObject({ code: 'index_absent' });
        await expect(service(tgz(SITE_OK), depot)
            .publier({ projetId: PROJET, slug: 'api', auteurId: AUTEUR })).rejects.toBeInstanceOf(ErreurPublication);
    });

    test('slug déjà pris par un autre projet : refusé', async () => {
        const depot = new DepotMemoire();
        await service(tgz(SITE_OK), depot).publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        await expect(service(tgz(SITE_OK), depot)
            .publier({ projetId: '33333333-3333-4333-8333-333333333333', slug: 'boutique', auteurId: AUTEUR }))
            .rejects.toMatchObject({ code: 'slug_pris' });
    });
});

/* ---------- hôtes inconnus et cookies ---------- */

describe('service des sites', () => {
    test('hôte inconnu : 404 sans aucun accès à la base', async () => {
        const depot = depotEspion(new DepotMemoire());
        for (const h of [`a.b.${DOMAINE}`, `-x.${DOMAINE}`, `x.y.z.${DOMAINE}`, 'builder.exemple.test']) {
            const r = await servirSite(requete('/', h), { depot, domaine: DOMAINE });
            expect(r.status).toBe(404);
        }
        expect(depot.appels).toBe(0);
    });

    test('slug valide sans publication : 404 après une seule lecture de la base', async () => {
        const depot = depotEspion(new DepotMemoire());
        const r = await servirSite(requete('/', `nexiste.${DOMAINE}`), { depot, domaine: DOMAINE });
        expect(r.status).toBe(404);
        expect(depot.appels).toBe(1);
    });

    test('aucun Set-Cookie sur un site publié, même si la requête porte des cookies Builder', async () => {
        const depot = new DepotMemoire();
        await service(tgz(SITE_OK), depot).publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        const h = `boutique.${DOMAINE}`;
        const cookie = { cookie: 'sb-access-token=abc; session=xyz' };
        for (const chemin of ['/', '/about', '/inconnu', '/logo.svg']) {
            const r = await servirSite(requete(chemin, h, cookie), { depot, domaine: DOMAINE });
            expect(r.headers.get('set-cookie')).toBeNull();
        }
    });

    test('chemin encodé qui sort de la racine : 400, jamais un fichier hors site', async () => {
        const depot = new DepotMemoire();
        await service(tgz(SITE_OK), depot).publier({ projetId: PROJET, slug: 'boutique', auteurId: AUTEUR });
        const h = `boutique.${DOMAINE}`;
        const r = await servirSite(requete('/%2e%2e/%2e%2e/etc/passwd', h), { depot, domaine: DOMAINE });
        // l'URL se normalise en /etc/passwd : aucun fichier de ce nom, donc la page 404 du site
        expect(r.status).toBe(404);
        expect(await r.text()).toBe('<h1>perdu</h1>');
    });

    test('méthode POST refusée', async () => {
        const r = await servirSite(requete('/', `boutique.${DOMAINE}`, {}, 'POST'), { depot: new DepotMemoire(), domaine: DOMAINE });
        expect(r.status).toBe(405);
    });
});

/* ---------- constructeur atelier ---------- */

describe('ConstructeurAtelier', () => {
    test('appelle construire puis export avec un jeton signé pour l atelier de la branche, pas pour le projet', async () => {
        const ATELIER = 'b0b0b0b0-0000-4000-8000-000000000001';
        const appels: { url: string; auth: string | null }[] = [];
        const archive = tgz(SITE_OK);
        const recuperer = async (url: string, init: RequestInit) => {
            const auth = (init.headers as Record<string, string>).Authorization ?? null;
            appels.push({ url, auth });
            if (url.endsWith('/v1/construire')) return new Response(JSON.stringify({ journaux: 'ok' }), { status: 200 });
            return new Response(new Uint8Array(archive), { status: 200, headers: { 'content-length': String(archive.length) } });
        };
        const c = new ConstructeurAtelier(
            async () => ({ url: 'http://demon.test/', cle: cleDuProjet('secret', ATELIER), atelier: ATELIER }),
            recuperer,
        );
        const r = await c.construire(PROJET);
        expect(r.journaux).toBe('ok');
        expect(r.archive.equals(archive)).toBe(true);
        expect(appels.map((a) => a.url)).toEqual(['http://demon.test/v1/construire', 'http://demon.test/v1/export']);
        const jeton = appels[0]!.auth!.replace('Bearer ', '');
        const [corps, mac] = jeton.split('.');
        const cle = cleDuProjet('secret', ATELIER);
        expect(mac).toBe(createHmac('sha256', cle).update(corps!).digest('base64url'));
        const charge = JSON.parse(Buffer.from(corps!, 'base64url').toString()) as { p: string; exp: number };
        expect(charge.p).toBe(ATELIER);
        expect(charge.exp).toBeGreaterThan(Date.now() / 1000);
    });

    test('résolveur : adresse et clé de l atelier de la branche par défaut (07/12 : a-<projet> rendait 503)', async () => {
        const r = resolveurDemonDepuisEnv(async (p) => (p === PROJET ? 'atelier-1' : null), {
            ATELIER_SECRET: 'secret',
            ATELIER_DEMON_URL_MODELE: 'https://a-{projet}.exemple.test',
        } as unknown as NodeJS.ProcessEnv);
        expect(await r(PROJET)).toEqual({
            url: 'https://a-atelier-1.exemple.test',
            cle: cleDuProjet('secret', 'atelier-1'),
            atelier: 'atelier-1',
        });
        await expect(r('autre')).rejects.toMatchObject({ code: 'atelier_absent' });
    });

    test('build refusé : erreur de construction sans adresse interne', async () => {
        const c = new ConstructeurAtelier(
            async () => ({ url: 'http://demon.test', cle: 'k', atelier: PROJET }),
            async () => new Response('{}', { status: 500 }),
        );
        await expect(c.construire(PROJET)).rejects.toBeInstanceOf(ErreurConstruction);
    });

    test('export trop gros annoncé par Content-Length : refusé', async () => {
        const c = new ConstructeurAtelier(
            async () => ({ url: 'http://demon.test', cle: 'k', atelier: PROJET }),
            async (url) => url.endsWith('/construire')
                ? new Response('{"journaux":""}', { status: 200 })
                : new Response('x', { status: 200, headers: { 'content-length': String(60 * 1024 * 1024) } }),
        );
        await expect(c.construire(PROJET)).rejects.toMatchObject({ code: 'archive_trop_grosse' });
    });
});
