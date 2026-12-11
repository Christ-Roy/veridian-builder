// Parcours réel en production, dans un vrai Chromium : activation d'un compte de test au Hub (s'il a un lien
// d'invitation), page d'accueil de Builder, connexion par le Hub (OIDC), liste des projets, création d'un projet,
// éditeur ouvert. Une capture par étape dans OUT, et un journal JSON (états VRAI / FAUX / NON_ABOUTI par étape).
// Variables : CH (chemin de Chromium), PW (dossier où playwright-core est installé), OUT, BUILDER_URL, HUB_URL,
// ESSAI_EMAIL, ESSAI_MDP, ESSAI_INVITE (facultatif : lien d'onboarding à usage unique).
import { mkdirSync, writeFileSync } from 'node:fs';
import { verifierRessources } from './ressources.mjs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.join(process.env.PW, 'package.json'));
const { chromium } = require('playwright-core');

const OUT = process.env.OUT ?? 'captures/parcours';
const BUILDER = process.env.BUILDER_URL ?? 'https://builder.app.veridian.site';
const HUB = process.env.HUB_URL ?? 'https://app.veridian.site';
const EMAIL = process.env.ESSAI_EMAIL;
const MDP = process.env.ESSAI_MDP;
const INVITE = process.env.ESSAI_INVITE ?? '';
// Facultatif : clé d'un modèle gratuit, branchée au compte d'essai PAR LE HUB le temps de la question, puis retirée.
// Jamais écrite ni journalisée (elle arrive par le tube de lourd --secrets).
const IA_CLE = process.env.IA_CLE ?? '';
const IA_FOURNISSEUR = process.env.IA_FOURNISSEUR ?? 'openrouter';
const IA_MODELE = process.env.IA_MODELE ?? '';
// ATELIER_ATTENDU=1 : le compte doit voir l'aperçu réel (atelier dispatché). APERCU_DELAI_MS : premier démarrage (npm install + next dev).
const ATELIER_ATTENDU = process.env.ATELIER_ATTENDU === '1';
const APERCU_DELAI_MS = Number(process.env.APERCU_DELAI_MS ?? 600_000);
let iaBranchee = false;
// Projet créé par CE passage : supprimé en fin de parcours, même en échec (le compte freemium plafonne à 3 projets).
let projetCree = '';
/** nom du produit d'essai créé sur la boutique démo (PARCOURS_DONNEES) : repassé en brouillon dans le finally */
let produitEssai = '';
let apercuSandbox = '';
mkdirSync(OUT, { recursive: true });

const journal = [];
const erreursJs = [];
// Console de l'éditeur ET de l'aperçu (iframes comprises) : seulement les canaux qui disent pourquoi l'éditeur reste
// voilé (préchargement, penpal, fournisseur, démon), bornée. Le 30/11, seules les erreurs JS étaient gardées : la cause
// de l'overlay « Astuce » restait invisible.
const consoleEditeur = [];
const CANAUX_CONSOLE = /penpal|preload|PreloadScript|SandboxManager|Provider|atelier|websocket|WebSocket|router|sync/i;
let n = 0;
async function etape(page, nom, fn) {
    n += 1;
    const fichier = `${String(n).padStart(2, '0')}-${nom}.png`;
    const r = { etape: nom, etat: 'NON_ABOUTI', detail: '', url: '', capture: fichier };
    try {
        r.detail = (await fn()) ?? '';
        r.etat = 'VRAI';
    } catch (e) {
        r.etat = e?.faux ? 'FAUX' : 'NON_ABOUTI';
        r.detail = String(e?.message ?? e).split('\n')[0];
    }
    r.url = page.url();
    await page.screenshot({ path: path.join(OUT, fichier), fullPage: false }).catch(() => undefined);
    journal.push(r);
    console.log(`[${r.etat}] ${nom} : ${r.detail} (${r.url})`);
    return r.etat === 'VRAI';
}
const faux = (m) => Object.assign(new Error(m), { faux: true });

const navigateur = await chromium.launch({ executablePath: process.env.CH, args: ['--no-sandbox'] });
const ctx = await navigateur.newContext({ locale: 'fr-FR', viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
// Étape en cours et premières lignes de pile : une erreur JS doit pouvoir être située (08/12 : useInsertionEffect).
page.on('pageerror', (e) =>
    erreursJs.push(`[après ${journal.at(-1)?.etape ?? 'début'}] ${page.url()} : ${e.message} | ${(e.stack ?? '').split('\n').slice(1, 4).map((l) => l.trim()).join(' < ')}`),
);
page.on('console', (m) => {
    const texte = m.text();
    // `debug` exclu : les « [Sync] Skipping … » remplissaient la borne avant l'étape utile (edition-2, 30/11)
    if (consoleEditeur.length < 600 && m.type() !== 'debug' && (m.type() === 'error' || CANAUX_CONSOLE.test(texte))) {
        const origine = (m.location()?.url ?? '').replace(/^https?:\/\//, '').split('/')[0];
        consoleEditeur.push(`${new Date().toISOString().slice(11, 19)} ${m.type()} [${origine}] ${texte.slice(0, 400)}`);
    }
});

try {
    if (INVITE) {
        await etape(page, 'hub-activation', async () => {
            await page.goto(INVITE, { waitUntil: 'networkidle' });
            await page.getByRole('button', { name: /Activer mon compte/i }).click();
            await page.getByLabel('Mot de passe', { exact: true }).fill(MDP);
            await page.getByLabel('Confirmation').fill(MDP);
            await page.getByRole('button', { name: /Créer mon accès/i }).click();
            // Après l'activation, le Hub montre son accueil (« Bienvenue …, on prépare votre espace ») sur la même adresse.
            const plusTard = page.getByText(/Plus tard, aller directement/i);
            await plusTard.waitFor({ timeout: 45_000 });
            await plusTard.click();
            await page.waitForLoadState('networkidle').catch(() => undefined);
            return 'compte activé, mot de passe posé, accueil du Hub passé';
        });
    }

    await etape(page, 'builder-accueil', async () => {
        const rep = await page.goto(BUILDER, { waitUntil: 'networkidle' });
        if (!rep || rep.status() >= 400) throw faux(`HTTP ${rep?.status()}`);
        await page.waitForTimeout(1500);
        return `HTTP ${rep.status()}, titre « ${await page.title()} »`;
    });

    await etape(page, 'builder-se-connecter', async () => {
        const bouton = page.getByRole('button', { name: /Se connecter/i }).or(page.getByRole('link', { name: /Se connecter/i }));
        if ((await bouton.count()) === 0) throw faux('aucun bouton « Se connecter »');
        const autres = await page.getByRole('button', { name: /Google|GitHub|mot de passe/i }).count();
        if (autres > 0) throw faux(`${autres} bouton(s) de connexion en trop`);
        await bouton.first().click();
        await page.waitForURL((u) => u.host !== new URL(BUILDER).host || /projects/.test(u.pathname), { timeout: 30_000 });
        return `redirigé vers ${new URL(page.url()).host}`;
    });

    if (new URL(page.url()).host === new URL(HUB).host) {
        await etape(page, 'hub-connexion', async () => {
            const champ = page.locator('input[type=email], input[name=email]').first();
            if (await champ.count()) {
                await champ.fill(EMAIL);
                // Noms exacts : « Continuer avec Google » ou « … Microsoft » ne doivent jamais être cliqués (30/11 : le
                // parcours partait chez Google).
                const suite = page.getByRole('button', { name: /^\s*(Continuer|Suivant)\s*$/i });
                if (await suite.count()) await suite.first().click();
            }
            const mdp = page.locator('input[type=password]').first();
            await mdp.waitFor({ timeout: 20_000 });
            await mdp.fill(MDP);
            await page.getByRole('button', { name: /^\s*(Se connecter|Connexion)\s*$/i }).first().click();
            await page.waitForURL((u) => u.host === new URL(BUILDER).host, { timeout: 45_000 });
            return 'connecté au Hub, retour dans Builder';
        });
    }

    // PARCOURS_HORS_ATELIER=1 (tout compte autre que le compte d'essai) : garde avant l'éditeur, par `sandbox.porte`
    // (lecture seule de la porte : provisionne_max ou ATELIER_COMPTES_AUTORISES). Compte ouvert : arrêt du parcours.
    if (process.env.PARCOURS_HORS_ATELIER === '1') {
        const sansAtelier = await etape(page, 'garde-hors-atelier', async () => {
            // Lecture seule (sandbox.porte) : la porte, rien d'autre. Aucune écriture, aucun dispatch.
            const rep = await page.request.get(`${BUILDER}/api/trpc/sandbox.porte`, { headers: { Origin: BUILDER } });
            if (!rep.ok()) throw new Error(`sandbox.porte : HTTP ${rep.status()}`);
            const { ouvert } = (await rep.json()).result.data.json;
            if (ouvert) throw faux('compte dans la porte de l’atelier (provisionne_max ou liste ATELIER_COMPTES_AUTORISES) : arrêt');
            return 'compte hors porte : aucun atelier ouvert, rien dispatché';
        });
        if (!sansAtelier) throw new Error('garde hors atelier non franchie : arrêt avant tout dispatch');
    }

    await etape(page, 'builder-projets', async () => {
        await page.waitForLoadState('networkidle').catch(() => undefined);
        await page.waitForTimeout(2000);
        if (new URL(page.url()).host !== new URL(BUILDER).host) throw faux(`pas dans Builder : ${page.url()}`);
        if (/login/.test(new URL(page.url()).pathname)) throw faux('toujours sur la page de connexion');
        return `page ${new URL(page.url()).pathname}`;
    });

    // PARCOURS_SONDE_SESSION=<minutes> : session tenue pendant un déploiement ? user.get toutes les 3 s, chaque changement
    // de réponse journalisé avec la version servie. 11/12 : un déploiement automatique a déconnecté le parcours POC.
    if (Number(process.env.PARCOURS_SONDE_SESSION ?? 0) > 0) {
        const fin = Date.now() + Number(process.env.PARCOURS_SONDE_SESSION) * 60_000;
        let dernier = '';
        let pertes = 0;
        let versions = new Set();
        while (Date.now() < fin) {
            const r = await page
                .evaluate(async () => {
                    const rep = await fetch('/api/trpc/user.get').catch(() => null);
                    const s = rep ? rep.status : 0;
                    const corps = rep && s !== 200 ? (await rep.text()).slice(0, 160) : '';
                    const v = await fetch('/api/health').then((x) => x.json()).then((j) => j.version).catch(() => '?');
                    return { s, v, corps };
                })
                .catch(() => ({ s: -1, v: '?', corps: '' }));
            versions.add(r.v);
            const etat = `${r.s}`;
            if (etat !== dernier) {
                const cookies = (await page.context().cookies()).filter((c) => /builder_session|builder_oidc/.test(c.name));
                const vus = cookies.map((c) => `${c.name} exp=${c.expires > 0 ? new Date(c.expires * 1000).toISOString() : 'session'} long=${c.value.length}`);
                console.log(`[sonde] ${new Date().toISOString()} user.get ${r.s} (version ${r.v}) ${r.corps ?? ''} | cookies : ${vus.join(' ; ') || 'AUCUN'}`);
            }
            if (r.s === 401) pertes++;
            dernier = etat;
            await page.waitForTimeout(3000);
        }
        journal.push({ etape: 'sonde-session', etat: pertes ? 'FAUX' : 'VRAI', detail: `${pertes} réponse(s) 401, versions vues : ${[...versions].join(', ')}`, url: page.url(), capture: '' });
        console.log(`[${pertes ? 'FAUX' : 'VRAI'}] sonde-session : ${pertes} réponse(s) 401, versions vues : ${[...versions].join(', ')}`);
        // Sonde seule : aucun projet créé.
        writeFileSync(path.join(OUT, 'journal.json'), JSON.stringify({ journal, erreursJs, consoleEditeur, date: new Date().toISOString() }, null, 2));
        await navigateur.close();
        process.exit(pertes ? 1 : 0);
    }

    // PARCOURS_SUPPRIMER=<id,id> : projets gardés par un passage précédent, supprimés AVANT de recréer (11/12 : supprimés
    // en fin de passage, l'ancien gardait le slug publié et la nouvelle publication était refusée, « slug déjà pris »).
    const anciens = (process.env.PARCOURS_SUPPRIMER ?? '').split(',').map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/.test(x));
    for (const id of anciens) {
        // Même chemin que l'app (tRPC project.delete, session du navigateur), jamais la base en direct.
        const rep = await page.request
            .post(`${BUILDER}/api/trpc/project.delete`, { headers: { Origin: BUILDER }, data: { json: { id } } })
            .catch((e) => ({ ok: () => false, status: () => String(e) }));
        console.log(`suppression du projet gardé ${id} : ${rep.ok() ? 'faite' : `ÉCHEC ${rep.status()}`}`);
        journal.push({ etape: 'nettoyage-projet', etat: rep.ok() ? 'VRAI' : 'NON_ABOUTI', detail: id, url: '', capture: '' });
    }

    await etape(page, 'builder-nouveau-projet', async () => {
        // Le bouton de la page vide, sinon le menu « Créer » puis « Projet vierge ».
        const vierge = page.getByRole('button', { name: /Créer un projet vierge/i });
        if (await vierge.count()) {
            await vierge.first().click();
        } else {
            const menu = page.getByRole('button', { name: /^\s*Créer\s*$/i });
            if ((await menu.count()) === 0) throw faux('aucun bouton de création de projet');
            await menu.first().click();
            await page.getByRole('menuitem', { name: /Projet vierge/i }).click();
        }
        // Compte freemium à sa limite (3 projets) : le refus doit s'afficher, puis on ouvre un projet existant.
        const limite = page.getByText(/Limite de \d+ projets atteinte/i);
        const issue = await Promise.race([
            page.waitForURL((u) => /\/project\//.test(u.pathname), { timeout: 60_000 }).then(() => 'cree'),
            limite.first().waitFor({ timeout: 60_000 }).then(() => 'limite'),
        ]);
        if (issue === 'limite') {
            await page.screenshot({ path: path.join(OUT, `${String(n).padStart(2, '0')}-limite-freemium.png`) });
            await page.keyboard.press('Escape');
            await page.getByRole('button', { name: /Modifier l'application/i }).first().click({ force: true });
            await page.waitForURL((u) => /\/project\//.test(u.pathname), { timeout: 60_000 });
            return `limite freemium affichée, projet existant ouvert ${new URL(page.url()).pathname}`;
        }
        projetCree = new URL(page.url()).pathname.split('/project/')[1]?.split('/')[0] ?? '';
        return `éditeur ${new URL(page.url()).pathname}`;
    });

    await etape(page, 'builder-editeur', async () => {
        await page.waitForTimeout(8000);
        if (!/\/project\//.test(new URL(page.url()).pathname)) throw faux(`pas dans l'éditeur : ${page.url()}`);
        // 30/11 : l'éditeur tombait sur la page d'erreur de Next (« This page couldn't load ») sans que l'étape le voie.
        const erreurBrute = await page
            .getByText(/Application error|Unhandled|TRPCClientError|Failed to start sandbox|couldn.t load|Reload to try again/i)
            .count();
        if (erreurBrute) throw faux('erreur brute affichée');
        if (ATELIER_ATTENDU) return 'éditeur ouvert, atelier attendu (aperçu réel vérifié à l étape suivante)';
        // Visible, pas seulement présent : le 30/11 il était dans le DOM mais caché sous le voile « Démarrage de votre projet… ».
        if (!(await page.getByText(/Aperçu bientôt disponible/i).first().isVisible())) throw faux('« Aperçu bientôt disponible » non visible');
        if (await page.getByText(/Démarrage de votre projet|Chargement de vos composants/i).first().isVisible().catch(() => false)) {
            throw faux('voile de chargement affiché sans bac à sable');
        }
        return 'éditeur ouvert, « Aperçu bientôt disponible » affiché';
    });

    // ATELIER_ATTENDU=1 : l'atelier est allumé pour ce compte. L'aperçu doit être l'iframe p-<projet> réelle, chargée
    // avec le gabarit Next (« Votre projet est prêt »), pas « Aperçu bientôt disponible ». Premier démarrage : npm install
    // + next dev, délai large.
    if (ATELIER_ATTENDU) {
        await etape(page, 'builder-apercu-atelier', async () => {
            // frameLocator se résout à chaque appel : une iframe rechargée (HMR, relance) ne casse pas la boucle
            // (le premier passage tombait « Target page … closed » sur un cadre périmé, en 10 s, sans attendre).
            const delai = Date.now() + APERCU_DELAI_MS;
            const selCadre = 'iframe[src^="https://p-"]';
            const titre = page.frameLocator(selCadre).getByRole('heading', { name: /Votre projet est prêt/i });
            let trouve = false;
            let presente = false;
            while (Date.now() < delai && !trouve) {
                try {
                    presente = (await page.locator(selCadre).count()) > 0;
                    trouve = presente && (await titre.count()) > 0;
                } catch {
                    // cadre en cours de rechargement : on réessaie
                }
                if (!trouve) await page.waitForTimeout(3000);
            }
            if (!presente) throw new Error('aucune iframe p-<projet> dans l\'éditeur après le délai (NON ABOUTI, pas un refus)');
            const src = await page.locator(selCadre).first().getAttribute('src');
            if (!trouve) throw faux(`iframe ${src} présente sans le gabarit Next après le délai`);
            apercuSandbox = new URL(src).host.split('.')[0].replace(/^p-/, '');
            // Préchargement servi par l'atelier : la version qui absorbe la perte du parent (11/12) a un catch après getFrameId.
            const pre = await page.request.get(`${new URL(src).origin}/onlook-preload-script.js`, { failOnStatusCode: false }).catch(() => null);
            const preTexte = pre && pre.ok() ? await pre.text() : '';
            const preVersion = /getFrameId\(\)\.then\([^)]*\)[^;]{0,30}\.catch/.test(preTexte) ? 'récent' : preTexte ? 'ANCIEN' : 'illisible';
            console.log(`[atelier] préchargement servi : ${preVersion} (${preTexte.length} octets)`);
            return `aperçu réel : iframe ${new URL(src).host} avec « Votre projet est prêt », préchargement ${preVersion}`;
        });
    }

    // Épreuve réseau (infra, 30/11) : depuis le terminal du démon, un vrai npm install et un appel au Hub.
    // Le démon est joint par la session du navigateur (sandbox.start -> agentUrl + jeton) ; sorties dans le journal.
    if (ATELIER_ATTENDU && apercuSandbox) {
        const lancer = async (nom, argv) => {
            const session = await page.request.post(`${BUILDER}/api/trpc/sandbox.start`, {
                headers: { Origin: BUILDER },
                data: { json: { sandboxId: apercuSandbox } },
            });
            if (!session.ok()) throw new Error(`session atelier HTTP ${session.status()}`);
            const s = (await session.json()).result.data.json;
            const rep = await page.request.post(`${s.agentUrl}/v1/exec`, {
                headers: { Authorization: `Bearer ${s.jeton}`, 'Content-Type': 'application/json' },
                data: { argv, timeoutMs: 300_000 },
                timeout: 330_000,
            });
            const corps = await rep.text();
            console.log(`[épreuve ${nom}] HTTP ${rep.status()} : ${corps.slice(0, 600)}`);
            return { status: rep.status(), corps };
        };
        await etape(page, 'atelier-npm-install', async () => {
            const r = await lancer('npm', ['npm', 'install', '--no-audit', '--no-fund', 'dayjs']);
            const j = JSON.parse(r.corps || '{}');
            if (r.status !== 200 || j.exitCode !== 0) throw new Error(`npm install : HTTP ${r.status}, code ${j.exitCode ?? '?'}`);
            return `npm install dayjs OK (code 0) : ${String(j.stdout ?? '').trim().split('\n').slice(-1)[0]}`;
        });
        await etape(page, 'atelier-appel-hub', async () => {
            const r = await lancer('hub', ['sh', '-c', "(command -v curl >/dev/null && curl -sS -o /dev/null -w '%{http_code}' https://app.veridian.site/api/health) || node -e \"fetch('https://app.veridian.site/api/health').then(r=>console.log(r.status))\""]);
            const j = JSON.parse(r.corps || '{}');
            if (r.status !== 200 || j.exitCode !== 0) throw new Error(`appel Hub : HTTP ${r.status}, code ${j.exitCode ?? '?'} ${String(j.stderr ?? '').slice(0, 160)}`);
            return `appel Hub /api/health : ${String(j.stdout ?? '').trim()}`;
        });

        // WebSocket comme l'éditeur les ouvre : le démon (a-<projet>/v1/ws?token=, relais) et le HMR de next dev (p-<projet>).
        // Ouverture dans le navigateur réel : open = 101 accepté, error = refus ou échec d'upgrade. Mesure, pas de réparation ici.
        await etape(page, 'atelier-websocket', async () => {
            const session = await page.request.post(`${BUILDER}/api/trpc/sandbox.start`, {
                headers: { Origin: BUILDER },
                data: { json: { sandboxId: apercuSandbox } },
            });
            const s = (await session.json()).result.data.json;
            const wsDemon = `${s.agentUrl.replace(/^https:/, 'wss:').replace(/\/+$/, '')}/v1/ws?token=${encodeURIComponent(s.jeton)}`;
            const wsHmr = `wss://p-${apercuSandbox}.agence-veridian.fr/_next/webpack-hmr`;
            const essai = (url) =>
                page.evaluate(
                    (u) =>
                        new Promise((res) => {
                            let ws;
                            try {
                                ws = new WebSocket(u);
                            } catch (e) {
                                res(`exception: ${e.message}`);
                                return;
                            }
                            const t = setTimeout(() => res('timeout'), 10000);
                            ws.onopen = () => {
                                clearTimeout(t);
                                res('open');
                                ws.close();
                            };
                            ws.onerror = () => {
                                clearTimeout(t);
                                res('error');
                            };
                        }),
                    url,
                );
            const demon = await essai(wsDemon);
            const hmr = await essai(wsHmr);
            console.log(`[épreuve ws] démon a-… : ${demon} ; HMR p-…/_next/webpack-hmr : ${hmr}`);
            if (demon !== 'open') throw new Error(`WebSocket du démon : ${demon} (HMR : ${hmr})`);
            return `WebSocket démon : open ; HMR : ${hmr}`;
        });

        // PARCOURS_INLINE=1 : l'édition sur place, LA fonction du produit (Robert, 29/11 ; bug du 07/12 : le double-clic
        // ouvrait le code). Double-clic sur le titre de l'aperçu, frappe, le texte change dans l'aperçu ET dans le fichier
        // de l'atelier ; double-clic sur le logo, un fichier choisi le remplace dans l'aperçu et dans le code.
        if (process.env.PARCOURS_INLINE === '1') {
            const selCadre = 'iframe[src^="https://p-"]';
            const cadre = page.frameLocator(selCadre);
            const capture = (nom) => page.screenshot({ path: path.join(OUT, nom) }).catch(() => undefined);
            const fichierAtelier = async (chemin) => {
                const r = await lancer('cat', ['cat', chemin]);
                return String(JSON.parse(r.corps || '{}').stdout ?? '');
            };
            const attendre = async (test, ms) => {
                const fin = Date.now() + ms;
                while (Date.now() < fin) {
                    if (await test().catch(() => false)) return true;
                    await page.waitForTimeout(2000);
                }
                return false;
            };
            // Point de l'élément sur la page : le canevas zoome l'iframe (transform), sa boîte dans la page est à l'échelle,
            // la boîte de l'élément DANS le cadre ne l'est pas (07/12 : le double-clic tombait sur <main>, pas sur <h1>).
            const pointDe = async (loc) => {
                const cadreBoite = await page.locator(selCadre).first().boundingBox();
                const r = await loc.evaluate((el) => {
                    const b = el.getBoundingClientRect();
                    return { x: b.x + b.width / 2, y: b.y + b.height / 2, largeur: document.documentElement.clientWidth };
                });
                if (!cadreBoite || !r) throw new Error('élément sans boîte dans l’aperçu');
                const echelle = cadreBoite.width / r.largeur;
                return { x: cadreBoite.x + r.x * echelle, y: cadreBoite.y + r.y * echelle };
            };
            const doubleClic = async (loc) => {
                const { x, y } = await pointDe(loc);
                await page.mouse.move(x, y);
                await page.waitForTimeout(400);
                await page.mouse.dblclick(x, y);
            };
            await etape(page, 'inline-texte', async () => {
                const titre = cadre.locator('h1').first();
                await titre.waitFor({ timeout: 60_000 });
                // L'éditeur doit être prêt : voile de chargement levé, et les data-oid posés par l'éditeur (synchro du
                // code, puis rechargement de l'aperçu). Le 07/12, le double-clic partait sous le voile « Astuce… ».
                const pret = await attendre(async () => {
                    const voile = await page.getByText(/^Astuce/).first().isVisible().catch(() => false);
                    return !voile && (await cadre.locator('h1[data-oid]').count()) > 0;
                }, 180_000);
                if (!pret) throw new Error('éditeur pas prêt en 3 min (voile ou data-oid absent) : NON ABOUTI');
                await page.waitForTimeout(1500);
                const oid = await titre.getAttribute('data-oid');
                // Style rendu du titre (taille, graisse, visibilité) : il doit être le même après la saisie (relecture de la
                // parente du 07/12 : titre vu plus petit et maigre après l'édition).
                const styleTitre = () => titre.evaluate((e) => { const s = getComputedStyle(e); return `${s.fontSize} ${s.fontWeight} ${s.color}`; });
                const styleAvant = await styleTitre();
                const classesAvant = await titre.getAttribute('class');
                await capture('inline-texte-avant.png');
                // Éditeur sur place : ProseMirror superposé à l'aperçu (CodeMirror, l'éditeur de code, est aussi contenteditable).
                const editeur = page.locator('.ProseMirror[contenteditable="true"]').first();
                // Juste après la synchro du code, l'aperçu se recharge et penpal se reconnecte : un double-clic peut tomber
                // dans ce creux (07/12, rien de sélectionné). Comme un utilisateur, on réessaie ; le nombre d'essais est rendu.
                let essais = 0;
                let enEdition = false;
                while (essais < 4 && !enEdition) {
                    essais++;
                    await doubleClic(titre);
                    await page.waitForTimeout(2500);
                    enEdition = await editeur.isVisible().catch(() => false);
                    if (!enEdition && (await page.locator('.cm-editor').first().isVisible().catch(() => false))) break;
                    if (!enEdition) await page.waitForTimeout(3000);
                }
                await capture('inline-texte-double-clic.png');
                const codeOuvert = await page.locator('.cm-editor').first().isVisible().catch(() => false);
                if (!enEdition) {
                    throw faux(`double-clic sur le titre : pas d'édition sur place (${codeOuvert ? 'le code s’est ouvert' : 'rien'} ; data-oid ${oid ?? 'absent'})`);
                }
                const nouveau = 'Titre modifié sur place';
                await page.keyboard.press('Control+A');
                await page.keyboard.type(nouveau);
                await page.waitForTimeout(800);
                // Fin de l'édition comme un utilisateur : Échap (plugins ProseMirror : Échap et Entrée terminent). Un clic
                // sur le paragraphe tombait dans l'éditeur, qui grandit avec le texte et le recouvre (07/12).
                await page.keyboard.press('Escape');
                await page.waitForTimeout(1000);
                if (await editeur.isVisible().catch(() => false)) throw faux('Échap ne termine pas l’édition sur place');
                const dansApercu = await attendre(async () => (await titre.innerText()).includes(nouveau), 30_000);
                if (!dansApercu) throw faux(`le titre de l’aperçu n’a pas pris le nouveau texte (lu : « ${(await titre.innerText().catch(() => '?')).trim()} »)`);
                const dansFichier = await attendre(async () => (await fichierAtelier('app/page.tsx')).includes(nouveau), 90_000);
                await page.waitForTimeout(3000);
                await capture('inline-texte-apres.png');
                if (!dansFichier) throw faux('aperçu changé mais app/page.tsx de l’atelier n’a pas le nouveau texte');
                // Après l'écriture et le rechargement à chaud : le texte reste visible et complet, le style est intact.
                const texteFinal = (await titre.innerText().catch(() => '')).trim();
                if (texteFinal !== nouveau) throw faux(`après l’écriture, le titre affiche « ${texteFinal} » au lieu de « ${nouveau} »`);
                const styleApres = await styleTitre();
                if (styleApres !== styleAvant) throw faux(`style du titre changé : ${styleAvant} → ${styleApres}`);
                const code = await fichierAtelier('app/page.tsx');
                const baliseH1 = (code.match(/<h1[^>]*>[^<]*<\/h1>/s) ?? [''])[0];
                const classesCode = (baliseH1.match(/className="([^"]*)"/) ?? [, ''])[1];
                if (!classesAvant || !classesAvant.split(/\s+/).filter((c) => !c.startsWith('data-')).every((c) => classesCode.split(/\s+/).includes(c))) {
                    throw faux(`classes du h1 perdues dans app/page.tsx : « ${classesAvant} » → « ${classesCode} »`);
                }
                return `double-clic sur le titre (${essais} essai(s), data-oid ${oid ?? 'absent'}), « ${nouveau} » tapé : aperçu et app/page.tsx à jour, texte complet, style inchangé (${styleApres}), classes « ${classesCode} » gardées`;
            });
            await etape(page, 'inline-image', async () => {
                const image = cadre.locator('img').first();
                if (!(await image.count())) throw faux('aucune image dans l’aperçu (gabarit sans logo ?)');
                const avant = await image.getAttribute('src');
                await capture('inline-image-avant.png');
                // PNG 64x64 généré ici (aucun fichier externe) : un carré orangé.
                const zlib = createRequire(import.meta.url)('node:zlib');
                const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let r = 0xffffffff; for (const x of b) r = t[(r ^ x) & 0xff] ^ (r >>> 8); return (r ^ 0xffffffff) >>> 0; };
                const bloc = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
                const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(64, 0); ihdr.writeUInt32BE(64, 4); ihdr[8] = 8; ihdr[9] = 2;
                const ligne = Buffer.concat([Buffer.from([0]), Buffer.alloc(64 * 3, Buffer.from([234, 88, 12]))]);
                const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloc('IHDR', ihdr), bloc('IDAT', zlib.deflateSync(Buffer.concat(Array(64).fill(ligne)))), bloc('IEND', Buffer.alloc(0))]);
                const [choix] = await Promise.all([
                    page.waitForEvent('filechooser', { timeout: 15_000 }).catch(() => null),
                    doubleClic(image),
                ]);
                if (!choix) {
                    const codeOuvert = await page.locator('.cm-editor').first().isVisible().catch(() => false);
                    throw faux(`double-clic sur l’image : aucun choix de fichier (${codeOuvert ? 'le code s’est ouvert' : 'rien'})`);
                }
                await choix.setFiles({ name: 'parcours-image.png', mimeType: 'image/png', buffer: png });
                const dansApercu = await attendre(async () => ((await image.getAttribute('src')) ?? '').includes('parcours-image'), 60_000);
                await page.waitForTimeout(1500);
                await capture('inline-image-apres.png');
                if (!dansApercu) throw faux(`src de l’image inchangé dans l’aperçu (${avant})`);
                const dansFichier = await attendre(async () => (await fichierAtelier('app/page.tsx')).includes('parcours-image.png'), 90_000);
                if (!dansFichier) throw faux('aperçu changé mais app/page.tsx de l’atelier n’a pas le nouveau src');
                const code = await fichierAtelier('app/page.tsx');
                const balise = (code.match(/<img[^>]*parcours-image\.png[^>]*>/s) ?? [''])[0];
                if (!/width=["{]/.test(balise) || !/alt="Logo"/.test(balise)) throw faux(`image remplacée sans sa taille ou son texte alternatif : ${balise.replace(/\s+/g, ' ')}`);
                const envoye = await fichierAtelier('public/parcours-image.png');
                return `double-clic sur le logo, fichier choisi : src ${avant} → /parcours-image.png dans l’aperçu et app/page.tsx, taille et alt gardés (public/parcours-image.png : ${envoye.length > 0 ? 'présent' : 'ABSENT'})`;
            });
        }

        // PARCOURS_DONNEES=1 : Builder back-office de la boutique (docs/CONTRAT-BOUTIQUE.md, go de Robert du 07/12). Relier
        // la boutique démo edge (site commerce-demo, PAS ASD), ajouter un produit avec image, le voir dans la fiche du
        // canevas, le modifier, lire commandes et clients, publier et lire la fiche sur la vitrine servie.
        if (process.env.PARCOURS_DONNEES === '1') {
            const selCadre = 'iframe[src^="https://p-"]';
            const cadre = page.frameLocator(selCadre);
            const capture = (nom) => page.screenshot({ path: path.join(OUT, nom) }).catch(() => undefined);
            const attendre = async (test, ms) => {
                const fin = Date.now() + ms;
                while (Date.now() < fin) {
                    if (await test().catch(() => false)) return true;
                    await page.waitForTimeout(2000);
                }
                return false;
            };
            const panneau = page.locator('[data-veridian-donnees]');
            const toastDe = (texte) => page.getByText(texte).first();
            const horodatage = new Date().toISOString().replace(/\D/g, '').slice(0, 12);
            const nom = `Table d'essai ${horodatage}`;
            produitEssai = nom;
            const slug = `table-d-essai-${horodatage}`;
            const zlib = createRequire(import.meta.url)('node:zlib');
            const crc = (b) => { let c, t = []; for (let k = 0; k < 256; k++) { c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[k] = c >>> 0; } let r = 0xffffffff; for (const x of b) r = t[(r ^ x) & 0xff] ^ (r >>> 8); return (r ^ 0xffffffff) >>> 0; };
            const bloc = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
            const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(96, 0); ihdr.writeUInt32BE(96, 4); ihdr[8] = 8; ihdr[9] = 2;
            const ligne = Buffer.concat([Buffer.from([0]), Buffer.alloc(96 * 3, Buffer.from([47, 107, 79]))]);
            const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloc('IHDR', ihdr), bloc('IDAT', zlib.deflateSync(Buffer.concat(Array(96).fill(ligne)))), bloc('IEND', Buffer.alloc(0))]);

            await etape(page, 'donnees-relier', async () => {
                if (!process.env.BOUTIQUE_CLE_PUBLIQUE || !process.env.BOUTIQUE_CLE_PRIVEE) throw new Error('clés de la boutique démo absentes : NON ABOUTI');
                await page.getByRole('button', { name: /Données/ }).first().click();
                await page.waitForTimeout(1500);
                if (await page.getByText('Relier une boutique').first().isVisible().catch(() => false)) {
                    const champs = page.locator('form input');
                    await champs.nth(1).fill('commerce-demo');
                    await champs.nth(2).fill(process.env.BOUTIQUE_CLE_PUBLIQUE);
                    await champs.nth(3).fill(process.env.BOUTIQUE_CLE_PRIVEE);
                    await capture('donnees-relier-avant.png');
                    await page.getByRole('button', { name: 'Relier' }).click();
                    if (!(await attendre(async () => panneau.isVisible(), 30_000))) {
                        const refus = await page.locator('[data-sonner-toast]').allInnerTexts().catch(() => []);
                        throw faux(`liaison refusée : ${refus.join(' | ') || 'rien affiché'}`);
                    }
                }
                await capture('donnees-relier.png');
                return `boutique commerce-demo reliée au projet, panneau Données ouvert`;
            });

            await etape(page, 'donnees-produit-ajoute', async () => {
                await panneau.locator('[data-veridian-ajouter-produit]').click();
                const form = page.locator('[data-veridian-form-produit]');
                await form.locator('input[name="nom"]').fill(nom);
                const slugPropose = await form.locator('input[name="slug"]').inputValue();
                if (slugPropose !== slug) throw faux(`slug proposé « ${slugPropose} », attendu « ${slug} »`);
                await form.locator('input[name="prix"]').fill('123,45');
                await form.locator('textarea[name="description"]').fill('Chêne massif, essai du parcours Builder.');
                await form.locator('input[type="checkbox"]').check();
                await form.locator('input[name="image"]').setInputFiles({ name: 'parcours-produit.png', mimeType: 'image/png', buffer: png });
                if (!(await attendre(async () => (await form.innerText()).includes('/produits/parcours-produit.png'), 60_000))) throw faux('image du produit non envoyée');
                await capture('donnees-produit-formulaire.png');
                await form.getByRole('button', { name: 'Enregistrer' }).click();
                if (!(await attendre(async () => toastDe('Produit ajouté').isVisible(), 60_000))) {
                    const refus = await page.locator('[data-sonner-toast]').allInnerTexts().catch(() => []);
                    throw faux(`produit non ajouté : ${refus.join(' | ') || 'rien affiché'}`);
                }
                if (!(await attendre(async () => (await panneau.innerText()).includes(nom), 30_000))) throw faux('produit absent de la liste du panneau');
                await capture('donnees-produit-liste.png');
                return `« ${nom} » ajouté (123,45 €, image, publié) : listé dans le panneau`;
            });

            await etape(page, 'donnees-fiche-canevas', async () => {
                const vu = await attendre(async () => (await cadre.locator('h1').first().innerText()).includes(nom), 120_000);
                await page.waitForTimeout(2000);
                await capture('donnees-fiche-canevas.png');
                if (!vu) throw faux(`le cadre n'affiche pas la fiche : h1 « ${await cadre.locator('h1').first().innerText().catch(() => '?')} »`);
                const texte = await cadre.locator('main').first().innerText();
                if (!/123,45\s*€/.test(texte)) throw faux(`prix absent de la fiche : ${texte.slice(0, 200)}`);
                const src = await cadre.locator('main img').first().getAttribute('src').catch(() => null);
                if (src !== '/produits/parcours-produit.png') throw faux(`image de la fiche : ${src}`);
                return `fiche /produit/${slug} dans le canevas : nom, 123,45 €, image`;
            });

            await etape(page, 'donnees-produit-modifie', async () => {
                await panneau.getByText(nom).first().click();
                const form = page.locator('[data-veridian-form-produit]');
                await form.locator('input[name="prix"]').fill('99,90');
                await form.getByRole('button', { name: 'Enregistrer' }).click();
                if (!(await attendre(async () => toastDe('Produit modifié').isVisible(), 60_000))) {
                    const refus = await page.locator('[data-sonner-toast]').allInnerTexts().catch(() => []);
                    throw faux(`modification refusée : ${refus.join(' | ') || 'rien affiché'}`);
                }
                const vu = await attendre(async () => /99,90\s*€/.test(await cadre.locator('main').first().innerText()), 120_000);
                await page.waitForTimeout(1500);
                await capture('donnees-fiche-modifiee.png');
                if (!vu) throw faux('la fiche du canevas garde l’ancien prix');
                return `prix modifié 123,45 € → 99,90 € : fiche du canevas à jour`;
            });

            await etape(page, 'donnees-commandes-clients', async () => {
                await panneau.getByRole('button', { name: 'Commandes' }).click();
                await page.waitForTimeout(3000);
                const commandes = await panneau.innerText();
                await capture('donnees-commandes.png');
                await panneau.getByRole('button', { name: 'Clients' }).click();
                await page.waitForTimeout(3000);
                const clients = await panneau.innerText();
                await capture('donnees-clients.png');
                const erreur = /refus|indisponible|hors contrat|non configur/i;
                if (erreur.test(commandes) || erreur.test(clients)) throw faux(`lecture en échec : ${commandes.slice(0, 120)} / ${clients.slice(0, 120)}`);
                const nClients = await panneau.locator('li').count();
                await panneau.getByRole('button', { name: 'Commandes' }).click();
                await page.waitForTimeout(2000);
                const nCommandes = await panneau.locator('li').count();
                return `commandes (${nCommandes} ligne(s)) et clients (${nClients} ligne(s)) lus depuis la boutique`;
            });

            // Appel tRPC depuis la page elle-même (cookies et origine de l'app, même chemin que l'interface) : le
            // passage du 07/12 (donnees-1) a perdu sa session après un renommage par page.request puis un rechargement.
            const trpc = (proc, input, mutation = true) =>
                page.evaluate(async ([proc, input, mutation]) => {
                    const r = mutation
                        ? await fetch(`/api/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ json: input }) })
                        : await fetch(`/api/trpc/${proc}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`}`);
                    return { statut: r.status, corps: (await r.text()).slice(0, 400) };
                }, [proc, input, mutation]);
            const sonderSession = async (quand) => {
                const r = await trpc('user.get', undefined, false).catch((e) => ({ statut: String(e) }));
                console.log(`[session] ${quand} : user.get ${r.statut}`);
                return r.statut === 200;
            };

            await etape(page, 'donnees-vitrine-publiee', async () => {
                if (!(await sonderSession('avant la publication'))) throw new Error('session perdue avant la publication : NON ABOUTI');
                // Slug propre au passage : jamais « nouveau-projet », déjà pris par d'autres projets.
                const siteSlug = `boutique-parcours-${horodatage}`;
                const pub = await trpc('publish.publier', { projectId: projetCree, slug: siteSlug });
                console.log(`[publication] ${pub.statut} ${pub.corps.slice(0, 200)}`);
                await sonderSession('après la publication');
                if (pub.statut !== 200) throw faux(`publication refusée : ${pub.statut} ${pub.corps.slice(0, 200)}`);
                const url = `https://${siteSlug}.agence-veridian.fr/produit/${slug}/`;
                let corps = '';
                const servie = await attendre(async () => {
                    const r = await page.request.get(url, { failOnStatusCode: false });
                    corps = r.ok() ? await r.text() : `HTTP ${r.status()}`;
                    return r.ok() && (corps.includes(nom) || corps.includes(nom.replace("'", '&#x27;')));
                }, 300_000);
                const vitrine = await ctx.newPage();
                await vitrine.goto(url, { waitUntil: 'load' }).catch(() => undefined);
                await vitrine.waitForTimeout(1500);
                await vitrine.screenshot({ path: path.join(OUT, 'donnees-vitrine-publiee.png'), fullPage: true }).catch(() => undefined);
                const texte = await vitrine.locator('main').innerText().catch(() => '');
                await vitrine.goto(`https://${siteSlug}.agence-veridian.fr/boutique/`, { waitUntil: 'load' }).catch(() => undefined);
                await vitrine.screenshot({ path: path.join(OUT, 'donnees-vitrine-liste.png'), fullPage: true }).catch(() => undefined);
                await vitrine.close();
                if (!servie) throw faux(`vitrine sans la fiche : ${url} (${corps.slice(0, 120)})`);
                if (!/99,90\s*€/.test(texte)) throw faux(`vitrine servie sans le prix modifié : ${texte.slice(0, 160)}`);
                return `vitrine publiée ${url} : « ${nom} », 99,90 €, image (liste /boutique/ capturée)`;
            });

            // Nettoyage côté boutique : pas de DELETE au contrat, le produit d'essai repasse en brouillon (hors vitrine).
            await etape(page, 'donnees-nettoyage', async () => {
                if (!(await sonderSession('avant le nettoyage'))) throw new Error('session perdue avant le nettoyage : NON ABOUTI');
                await panneau.getByRole('button', { name: 'Produits' }).click().catch(() => undefined);
                await panneau.getByText(nom).first().click();
                const form = page.locator('[data-veridian-form-produit]');
                await form.locator('select[name="statut"]').selectOption('brouillon');
                await form.getByRole('button', { name: 'Enregistrer' }).click();
                if (!(await attendre(async () => toastDe('Produit modifié').isVisible(), 60_000))) throw new Error('produit d’essai non repassé en brouillon : NON ABOUTI');
                return `produit d'essai repassé en brouillon`;
            });
        }

        // PARCOURS_POC=1 (avec PARCOURS_GARDER=1) : le POC boutique demandé par Robert le 08/12 (« un poc sur mon compte avec
        // une db reliée pour voir comment ça rend »). Tout par l'interface, comme un utilisateur : projet renommé, boutique
        // démo commerce-demo reliée (jamais ASD), produits créés ou complétés avec leur photo par le panneau Données, nom de la
        // boutique modifié sur place dans le canevas, vitrine publiée. Photos : captures/poc-images/ (hors dépôt, licence
        // Unsplash), posées par la session qui lance le parcours. Le projet reste ; son rattachement au compte de Robert se
        // fait après, en base, par la session (le compte d'essai ne peut pas se connecter à la place de Robert).
        if (process.env.PARCOURS_POC === '1') {
            const selCadre = 'iframe[src^="https://p-"]';
            const cadre = page.frameLocator(selCadre);
            const capture = (nom) => page.screenshot({ path: path.join(OUT, nom) }).catch(() => undefined);
            const attendre = async (test, ms) => {
                const fin = Date.now() + ms;
                while (Date.now() < fin) {
                    if (await test().catch(() => false)) return true;
                    await page.waitForTimeout(2000);
                }
                return false;
            };
            const panneau = page.locator('[data-veridian-donnees]');
            const toasts = page.locator('[data-sonner-toast]');
            const trpc = (proc, input) =>
                page.evaluate(async ([proc, input]) => {
                    const r = await fetch(`/api/trpc/${proc}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ json: input }) });
                    return { statut: r.status, corps: (await r.text()).slice(0, 400) };
                }, [proc, input]);
            const IMAGES = process.env.POC_IMAGES ?? 'captures/poc-images';
            const NOM_BOUTIQUE = 'Atelier Terre & Lin';
            const SLUG_SITE = process.env.POC_SLUG ?? 'poc-boutique';
            // existant : nom actuel d'un produit déjà dans commerce-demo, complété (photo, description) au lieu d'être recréé.
            const PRODUITS = [
                { existant: 'Bol tourne', nom: 'Bol tourné', prix: '32,00', image: 'bols-tournes.jpg', vendable: true,
                  description: 'Bol en grès tourné à la main, émail mat. Chaque pièce est unique.\nPasse au lave-vaisselle.' },
                { existant: 'Vase (vitrine, non vendable)', nom: 'Vase en grès émaillé', prix: '99,00', image: 'vase-gres.jpg', vendable: false,
                  description: 'Vase de forme ovoïde, grès blanc émaillé. Hauteur 28 cm.\nPièce de vitrine, prochaine fournée en janvier.' },
                { nom: 'Tasse en céramique', prix: '24,00', image: 'tasse-ceramique.jpg', vendable: true,
                  description: 'Tasse de 30 cl en céramique blanche, anse confortable.\nIdéale pour le café du matin.' },
                { nom: 'Plaid en lin lavé', prix: '89,00', image: 'plaid-lin.jpg', vendable: true,
                  description: 'Plaid 130 × 170 cm en lin lavé, finitions à franges.\nDoux dès le premier jour, il se patine avec le temps.' },
                { nom: 'Bougie à la cire de soja', prix: '29,00', image: 'bougie-soja.jpg', vendable: true,
                  description: 'Bougie coulée à la main dans un pot en céramique, mèche en bois.\nEnviron 40 heures de combustion.' },
                { nom: 'Planche en chêne', prix: '45,00', image: 'planche-chene.jpg', vendable: true,
                  description: 'Planche à découper en chêne massif français, huilée.\n40 × 25 cm, rainure à jus.' },
            ];
            // Un toast à la fois : on attend que les précédents soient partis avant chaque enregistrement.
            const toastsPartis = () => attendre(async () => (await toasts.count()) === 0, 15_000);

            await etape(page, 'poc-renommer', async () => {
                const r = await trpc('project.update', { id: projetCree, name: 'POC boutique' });
                if (r.statut !== 200) throw faux(`renommage refusé : ${r.statut} ${r.corps.slice(0, 160)}`);
                // Le nom de l'en-tête de l'éditeur vient du chargement : on rouvre le projet (même chemin qu'un utilisateur).
                await page.goto(`${BUILDER}/project/${projetCree}`, { waitUntil: 'domcontentloaded' });
                const pret = await attendre(async () => (await cadre.locator('h1').count()) > 0, 300_000);
                if (!pret) throw new Error('aperçu non revenu après réouverture du projet : NON ABOUTI');
                const nom = await page.getByText('POC boutique').first().isVisible().catch(() => false);
                if (!nom) throw faux('le nom « POC boutique » n’apparaît pas dans l’éditeur');
                return `projet ${projetCree} renommé « POC boutique », rouvert, aperçu revenu`;
            });

            await etape(page, 'poc-relier', async () => {
                if (!process.env.BOUTIQUE_CLE_PUBLIQUE || !process.env.BOUTIQUE_CLE_PRIVEE) throw new Error('clés de la boutique démo absentes : NON ABOUTI');
                await page.getByRole('button', { name: /Données/ }).first().click();
                await page.waitForTimeout(1500);
                if (await page.getByText('Relier une boutique').first().isVisible().catch(() => false)) {
                    const champs = page.locator('form input');
                    await champs.nth(1).fill('commerce-demo');
                    await champs.nth(2).fill(process.env.BOUTIQUE_CLE_PUBLIQUE);
                    await champs.nth(3).fill(process.env.BOUTIQUE_CLE_PRIVEE);
                    await page.getByRole('button', { name: 'Relier' }).click();
                    if (!(await attendre(async () => panneau.isVisible(), 30_000))) {
                        throw faux(`liaison refusée : ${(await toasts.allInnerTexts().catch(() => [])).join(' | ') || 'rien affiché'}`);
                    }
                }
                const accueil = await attendre(async () => (await cadre.locator('h1').first().innerText()).includes('Des objets choisis pour durer'), 120_000);
                await page.waitForTimeout(2000);
                await capture('poc-accueil-pose.png');
                if (!accueil) throw faux(`l'accueil de boutique n'a pas remplacé la page vierge (h1 « ${await cadre.locator('h1').first().innerText().catch(() => '?')} »)`);
                return 'commerce-demo reliée ; la page vierge est devenue l’accueil de boutique dans le canevas';
            });

            await etape(page, 'poc-produits', async () => {
                const faits = [];
                for (const p of PRODUITS) {
                    await toastsPartis();
                    await panneau.getByRole('button', { name: 'Produits' }).click().catch(() => undefined);
                    await page.waitForTimeout(800);
                    // Déjà dans la boutique (sous son nom d'origine ou sous le nôtre, passage précédent) : on le modifie ;
                    // sinon on l'ajoute. La photo est renvoyée chaque fois : elle vit dans le projet, pas dans la boutique.
                    const parNom = panneau.getByText(p.nom, { exact: true }).first();
                    const parOrigine = p.existant ? panneau.getByText(p.existant, { exact: true }).first() : null;
                    let modification = true;
                    if (await parNom.isVisible().catch(() => false)) await parNom.click();
                    else if (parOrigine && (await parOrigine.isVisible().catch(() => false))) await parOrigine.click();
                    else {
                        modification = false;
                        await panneau.locator('[data-veridian-ajouter-produit]').click();
                    }
                    const form = page.locator('[data-veridian-form-produit]');
                    await form.waitFor({ timeout: 15_000 });
                    await form.locator('input[name="nom"]').fill(p.nom);
                    await form.locator('input[name="prix"]').fill(p.prix);
                    await form.locator('textarea[name="description"]').fill(p.description);
                    const caseVendable = form.locator('input[type="checkbox"]');
                    if (p.vendable) await caseVendable.check(); else await caseVendable.uncheck();
                    if (await form.locator('select[name="statut"]').count()) await form.locator('select[name="statut"]').selectOption('publie');
                    await form.locator('input[name="image"]').setInputFiles(path.join(IMAGES, p.image));
                    if (!(await attendre(async () => (await form.innerText()).includes(`/produits/${p.image}`), 90_000))) throw faux(`photo de « ${p.nom} » non envoyée`);
                    await form.getByRole('button', { name: 'Enregistrer' }).click();
                    const attendu = modification ? 'Produit modifié' : 'Produit ajouté';
                    if (!(await attendre(async () => page.getByText(attendu).first().isVisible(), 60_000))) {
                        throw faux(`« ${p.nom} » non enregistré : ${(await toasts.allInnerTexts().catch(() => [])).join(' | ') || 'rien affiché'}`);
                    }
                    faits.push(`${p.nom} ${p.prix} €`);
                }
                await toastsPartis();
                await panneau.getByRole('button', { name: 'Produits' }).click().catch(() => undefined);
                await page.waitForTimeout(1500);
                await capture('poc-panneau-produits.png');
                const liste = await panneau.innerText();
                const manquants = PRODUITS.filter((p) => !liste.includes(p.nom)).map((p) => p.nom);
                if (manquants.length) throw faux(`absents de la liste du panneau : ${manquants.join(', ')}`);
                return `6 produits avec photo : ${faits.join(' ; ')}`;
            });

            await etape(page, 'poc-fiche-canevas', async () => {
                // Le dernier enregistrement a ouvert sa fiche dans le cadre.
                const dernier = PRODUITS[PRODUITS.length - 1];
                const vu = await attendre(async () => (await cadre.locator('h1').first().innerText()).includes(dernier.nom), 120_000);
                const img = await attendre(async () => (await cadre.locator('main img').first().evaluate((i) => i.complete && i.naturalWidth > 0)), 30_000);
                // Panneau Données refermé le temps de la capture : ouvert, il recouvre la gauche du cadre.
                await page.getByRole('button', { name: /Données/ }).first().click();
                await page.mouse.move(700, 860);
                await page.waitForTimeout(1500);
                await capture('poc-fiche-canevas.png');
                if (!vu) throw faux(`fiche absente du cadre : h1 « ${await cadre.locator('h1').first().innerText().catch(() => '?')} »`);
                if (!img) throw faux('photo de la fiche non chargée dans le cadre');
                return `fiche « ${dernier.nom} » dans le canevas, photo chargée`;
            });

            await etape(page, 'poc-accueil-canevas', async () => {
                await page.getByRole('button', { name: /^Pages$/ }).first().click();
                await page.waitForTimeout(1200);
                await page.getByText('Home', { exact: true }).first().click();
                // Le panneau reste ouvert (verrouillé) et recouvre la gauche du cadre : second clic pour le refermer.
                await page.getByRole('button', { name: /^Pages$/ }).first().click();
                await page.mouse.move(700, 860);
                await page.waitForTimeout(1000);
                const vu = await attendre(async () => (await cadre.locator('h1').first().innerText()).includes('Des objets choisis'), 60_000);
                const n = await cadre.locator('main li, section li').count().catch(() => 0);
                const chargees = () => cadre.locator('li img').evaluateAll((l) => l.filter((i) => i.complete && i.naturalWidth > 0).length);
                await attendre(async () => (await chargees()) >= PRODUITS.length, 45_000);
                const imagesChargees = await chargees().catch(() => 0);
                if (imagesChargees < PRODUITS.length) {
                    const manquantes = await cadre.locator('li img').evaluateAll((l) => l.filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.getAttribute('src')));
                    console.log(`[poc] photos non chargées : ${manquantes.join(', ')}`);
                }
                await page.waitForTimeout(2000);
                await capture('poc-accueil-canevas.png');
                if (!vu) throw faux('accueil non rouvert dans le cadre');
                if (n < PRODUITS.length || imagesChargees < PRODUITS.length) throw faux(`grille incomplète : ${n} carte(s), ${imagesChargees} photo(s) chargée(s)`);
                return `accueil dans le canevas : ${n} cartes, ${imagesChargees} photos chargées`;
            });

            await etape(page, 'poc-nom-sur-place', async () => {
                const marque = cadre.locator('header a').first();
                const pret = await attendre(async () => (await cadre.locator('header a[data-oid]').count()) > 0, 120_000);
                if (!pret) throw new Error('data-oid absent de l’en-tête : NON ABOUTI');
                const editeur = page.locator('.ProseMirror[contenteditable="true"]').first();
                const selBoite = await page.locator(selCadre).first().boundingBox();
                const pointDe = async () => {
                    const r = await marque.evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, l: document.documentElement.clientWidth }; });
                    const e = selBoite.width / r.l;
                    return { x: selBoite.x + r.x * e, y: selBoite.y + r.y * e };
                };
                let essais = 0;
                while (essais < 4 && !(await editeur.isVisible().catch(() => false))) {
                    essais++;
                    const { x, y } = await pointDe();
                    await page.mouse.move(x, y);
                    await page.waitForTimeout(400);
                    await page.mouse.dblclick(x, y);
                    await page.waitForTimeout(2500);
                }
                if (!(await editeur.isVisible().catch(() => false))) throw faux('double-clic sur le nom de la boutique : pas d’édition sur place');
                await page.keyboard.press('Control+A');
                await page.keyboard.type(NOM_BOUTIQUE);
                await page.keyboard.press('Escape');
                const pris = await attendre(async () => (await marque.innerText()).trim() === NOM_BOUTIQUE, 60_000);
                await page.waitForTimeout(3000);
                await capture('poc-nom-sur-place.png');
                if (!pris) throw faux(`nom de la boutique non pris : « ${(await marque.innerText().catch(() => '?')).trim()} »`);
                return `nom de la boutique changé sur place en « ${NOM_BOUTIQUE} » (${essais} double-clic)`;
            });

            await etape(page, 'poc-commandes-clients', async () => {
                if (!(await panneau.isVisible().catch(() => false))) await page.getByRole('button', { name: /Données/ }).first().click();
                await panneau.waitFor({ timeout: 15_000 });
                await panneau.getByRole('button', { name: 'Commandes' }).click();
                await page.waitForTimeout(3000);
                await capture('poc-panneau-commandes.png');
                const nCommandes = await panneau.locator('li').count();
                await panneau.getByRole('button', { name: 'Clients' }).click();
                await page.waitForTimeout(3000);
                await capture('poc-panneau-clients.png');
                const nClients = await panneau.locator('li').count();
                await panneau.getByRole('button', { name: 'Produits' }).click();
                return `commandes ${nCommandes} ligne(s), clients ${nClients} ligne(s)`;
            });

            await etape(page, 'poc-vitrine-publiee', async () => {
                // Le cadre doit avoir écrit le nouveau nom dans le code avant l'export.
                await page.waitForTimeout(5000);
                const pub = await trpc('publish.publier', { projectId: projetCree, slug: SLUG_SITE });
                console.log(`[publication] ${pub.statut} ${pub.corps.slice(0, 200)}`);
                if (pub.statut !== 200) throw faux(`publication refusée : ${pub.statut} ${pub.corps.slice(0, 200)}`);
                const base = `https://${SLUG_SITE}.agence-veridian.fr`;
                const servie = await attendre(async () => {
                    const r = await page.request.get(`${base}/`, { failOnStatusCode: false });
                    return r.ok() && (await r.text()).includes('Terre &amp; Lin');
                }, 300_000);
                const vitrine = await ctx.newPage();
                await vitrine.goto(`${base}/`, { waitUntil: 'networkidle' }).catch(() => undefined);
                await vitrine.waitForTimeout(1500);
                await vitrine.screenshot({ path: path.join(OUT, 'poc-vitrine-accueil.png'), fullPage: true }).catch(() => undefined);
                await vitrine.screenshot({ path: path.join(OUT, 'poc-vitrine-accueil-ecran.png') }).catch(() => undefined);
                const photos = await vitrine.locator('li img').evaluateAll((l) => l.filter((i) => i.complete && i.naturalWidth > 0).length).catch(() => 0);
                const fiche = `${base}/produit/plaid-en-lin-lave/`;
                await vitrine.goto(fiche, { waitUntil: 'networkidle' }).catch(() => undefined);
                await vitrine.waitForTimeout(1000);
                await vitrine.screenshot({ path: path.join(OUT, 'poc-vitrine-fiche.png'), fullPage: true }).catch(() => undefined);
                const texteFiche = await vitrine.locator('main').innerText().catch(() => '');
                await vitrine.setViewportSize({ width: 390, height: 844 });
                await vitrine.goto(`${base}/`, { waitUntil: 'networkidle' }).catch(() => undefined);
                await vitrine.screenshot({ path: path.join(OUT, 'poc-vitrine-mobile.png') }).catch(() => undefined);
                // 11/12 : sur mobile, le nom passait sur deux lignes et serrait le menu.
                const mobile = await vitrine
                    .evaluate(() => {
                        const a = document.querySelector('header a');
                        if (!a) return { uneLigne: false, deborde: true };
                        const lh = parseFloat(getComputedStyle(a).lineHeight) || 28;
                        return { uneLigne: a.getBoundingClientRect().height <= lh * 1.5, deborde: document.documentElement.scrollWidth > window.innerWidth };
                    })
                    .catch(() => ({ uneLigne: false, deborde: true }));
                await vitrine.close();
                if (!servie) throw faux(`vitrine ${base}/ sans le nom de la boutique`);
                // Feuilles de style et scripts de l'export servis (200, bon type) et titre de l'onglet : 11/12, vitrine en
                // HTML brut (/_next/static en 404) et onglet « Nouveau projet », non vus par ce parcours.
                for (const u of [`${base}/`, fiche]) {
                    const r = await verifierRessources(u);
                    if (!r.ok) throw faux(`ressources de ${u} : ${r.total} référencée(s), en faute : ${r.fautes.slice(0, 3).join(' ; ') || 'aucune référencée'}`);
                }
                const titreAccueil = (await verifierRessources(`${base}/`)).titre;
                if (titreAccueil !== NOM_BOUTIQUE) throw faux(`titre de l'onglet « ${titreAccueil} », attendu « ${NOM_BOUTIQUE} »`);
                if (photos < PRODUITS.length) throw faux(`vitrine : ${photos} photo(s) chargée(s) sur ${PRODUITS.length}`);
                if (!mobile.uneLigne || mobile.deborde) throw faux(`vitrine mobile : nom ${mobile.uneLigne ? 'sur une ligne' : 'sur plusieurs lignes'}, ${mobile.deborde ? 'débordement horizontal' : 'sans débordement'}`);
                if (!/Plaid en lin lavé/.test(texteFiche) || !/89,00\s*€/.test(texteFiche)) throw faux(`fiche ${fiche} : ${texteFiche.slice(0, 160)}`);
                return `vitrine ${base}/ (${photos} photos, styles et scripts servis, onglet « ${titreAccueil} »), fiche ${fiche} (89,00 €)`;
            });

            await etape(page, 'poc-liste-projets', async () => {
                await page.goto(`${BUILDER}/projects`, { waitUntil: 'networkidle' }).catch(() => undefined);
                await page.waitForTimeout(3000);
                const vu = await page.getByText('POC boutique').first().isVisible().catch(() => false);
                if (!vu) throw faux('« POC boutique » absent de la liste des projets');
                return `« POC boutique » dans la liste des projets (projet ${projetCree})`;
            });
        }
    }

    // PARCOURS_SANS_IA=1 : question SANS IA branchée. Le relais refuse (pas_de_branchement) : le chat doit afficher le
    // message du Hub et la carte « Connecter Claude », jamais une erreur muette (30/11, plainte de Robert).
    if (process.env.PARCOURS_SANS_IA === '1') {
        await etape(page, 'builder-question-sans-ia', async () => {
            const champ = page.locator('textarea').first();
            await champ.waitFor({ timeout: 20_000 });
            await champ.fill('Bonjour, es-tu là ?');
            await champ.press('Enter');
            const carte = page.locator('[data-veridian-ia="connecter-claude"], [data-veridian-ia="reglage-ia"]');
            await carte.first().waitFor({ timeout: 90_000 });
            const muet = await page.getByText(/L'IA n'a pas pu répondre/i).count();
            if (muet) throw faux('erreur muette affichée');
            const texte = (await page.locator('body').innerText()).match(/Aucune IA[^\n]*|abonnement Claude[^\n]*/)?.[0] ?? '';
            return `carte affichée, message : « ${texte.slice(0, 120)} »`;
        });
    }

    if (IA_CLE) {
        await etape(page, 'hub-branchement-ia', async () => {
            const rep = await page.request.post(`${HUB}/api/ia/branchement`, {
                headers: { Origin: HUB, 'Content-Type': 'application/json' },
                data: { fournisseur: IA_FOURNISSEUR, modele: IA_MODELE || undefined, cle: IA_CLE },
            });
            if (!rep.ok()) throw faux(`branchement refusé : HTTP ${rep.status()} ${(await rep.text()).slice(0, 120)}`);
            iaBranchee = true;
            return `${IA_FOURNISSEUR} branché au compte (${IA_MODELE || 'modèle par défaut'})`;
        });

        await etape(page, 'builder-question-ia', async () => {
            const champ = page.locator('textarea').first();
            await champ.waitFor({ timeout: 20_000 });
            await champ.fill('Combien font 7 fois 6 ? Réponds par le nombre seul.');
            await champ.press('Enter');
            const reponse = page.getByText(/\b42\b/);
            const erreur = page
                .locator('[data-veridian-ia]')
                .or(page.getByText(/Connecter Claude|erreur|indisponible|limite|limit|Identité Veridian|Reconnectez/i));
            const premier = await Promise.race([
                reponse.first().waitFor({ timeout: 120_000 }).then(() => 'reponse'),
                erreur.first().waitFor({ timeout: 120_000 }).then(() => 'erreur'),
            ]);
            if (premier === 'erreur') throw faux(`erreur affichée : ${(await erreur.first().innerText()).slice(0, 160)}`);
            return 'réponse de l’assistant reçue (42)';
        });

        // PARCOURS_EDITION=1 (atelier attendu) : ce que fera Robert. L'IA change le titre du site, l'aperçu réel le montre.
        if (process.env.PARCOURS_EDITION === '1' && ATELIER_ATTENDU) {
            await etape(page, 'builder-edition-ia', async () => {
                const champ = page.locator('textarea').first();
                await champ.waitFor({ timeout: 20_000 });
                await champ.fill(
                    'Dans app/page.tsx, remplace le titre « Votre projet est prêt » par « Bonjour Veridian ». Ne change rien d’autre.',
                );
                await champ.press('Enter');
                const cadre = page.frameLocator('iframe[src^="https://p-"]');
                const nouveau = cadre.getByRole('heading', { name: /Bonjour Veridian/i });
                await nouveau.first().waitFor({ timeout: 240_000 }).catch(() => {
                    throw faux('le titre de l’aperçu n’a pas changé en 4 min');
                });
                return 'titre de l’aperçu réel changé par l’IA : « Bonjour Veridian »';
            });
        }
    }

    // PARCOURS_TOUR=1 : le tour d'écriture de l'IA, après la question. La ligne « Modifications de ce tour » doit suivre la
    // réponse ; « Annuler ce tour » n'apparaît que s'il y a des fichiers modifiés. Sans IA branchée (ni atelier), le tour
    // n'a aucun fichier : on ne vérifie alors que l'absence d'erreur JS et la fermeture du tour, par tRPC. Aucun dispatch
    // d'atelier ici : les procédures lues et fermées ne démarrent rien.
    if (process.env.PARCOURS_TOUR === '1') {
        await etape(page, 'builder-tour', async () => {
            const projet = page.url().match(/\/project\/([0-9a-f-]{36})/)?.[1];
            if (!projet) throw new Error("projet non ouvert : pas d'identifiant dans l'adresse");
            const erreursAvant = erreursJs.length;
            const appelTrpc = async (chemin, mutation) => {
                const rep = mutation
                    ? await page.request.post(`${BUILDER}/api/trpc/${chemin}`, { headers: { Origin: BUILDER }, data: { json: { projectId: projet } } })
                    : await page.request.get(
                          `${BUILDER}/api/trpc/${chemin}?input=${encodeURIComponent(JSON.stringify({ json: { projectId: projet } }))}`,
                          { headers: { Origin: BUILDER } },
                      );
                if (!rep.ok()) throw faux(`tRPC ${chemin} : HTTP ${rep.status()}`);
                return (await rep.json()).result.data.json;
            };
            // Le tour se ferme côté serveur juste après la fin de la réponse : attendre qu'il ne soit plus en cours.
            let etat = await appelTrpc('tour.fichiers');
            for (let i = 0; i < 20 && etat.enCours; i++) {
                await page.waitForTimeout(1500);
                etat = await appelTrpc('tour.fichiers');
            }
            const fichiers = etat.fichiers;
            let detail = `fichiers du tour : ${fichiers.length}`;
            if (iaBranchee) {
                const ligne = page.getByText('Modifications de ce tour').first();
                await ligne.waitFor({ timeout: 60_000 }).catch(() => {
                    throw faux('ligne « Modifications de ce tour » absente sous la réponse');
                });
                const annuler = (await page.getByRole('button', { name: 'Annuler ce tour' }).count()) > 0;
                if (annuler !== fichiers.length > 0) {
                    throw faux(`« Annuler ce tour » ${annuler ? 'présent' : 'absent'} alors que ${fichiers.length} fichier(s) modifié(s)`);
                }
                detail += `, ligne affichée, « Annuler ce tour » ${annuler ? 'présent' : 'absent'}`;
                // Le geste de l'utilisateur : annuler, puis l'aperçu réel revient au titre d'avant l'édition.
                if (annuler && process.env.PARCOURS_EDITION === '1') {
                    await page.screenshot({ path: path.join(OUT, 'tour-avant-annulation.png') }).catch(() => undefined);
                    await page.getByRole('button', { name: 'Annuler ce tour' }).first().click();
                    const cadre = page.frameLocator('iframe[src^="https://p-"]');
                    await cadre
                        .getByRole('heading', { name: /Votre projet est prêt/i })
                        .waitFor({ timeout: 120_000 })
                        .catch(() => {
                            throw faux('après « Annuler ce tour », l’aperçu n’est pas revenu à « Votre projet est prêt »');
                        });
                    if ((await page.getByRole('button', { name: 'Annuler ce tour' }).count()) > 0) {
                        throw faux('« Annuler ce tour » encore proposé après l’annulation');
                    }
                    detail += ', annulé : l’aperçu réel est revenu à « Votre projet est prêt », bouton retiré';
                }
            } else {
                detail += ', IA non branchée : affichage non vérifié';
            }
            // Fermeture en base : la première fermeture ferme ce qui est ouvert, la seconde ne trouve plus rien.
            const ferme = await appelTrpc('tour.fermer', true);
            const encore = await appelTrpc('tour.fermer', true);
            if (encore.fermes !== 0) throw faux(`tour encore ouvert après fermeture (${encore.fermes})`);
            if (erreursJs.length > erreursAvant) throw faux(`erreur JS pendant le tour : ${erreursJs.at(-1)}`);
            return `${detail}, fermeture : ${ferme.fermes} tour(s) fermé(s), aucune erreur JS`;
        });
    }
} finally {
    if (iaBranchee) {
        const rep = await page.request
            .delete(`${HUB}/api/ia/branchement?fournisseur=${IA_FOURNISSEUR}`, { headers: { Origin: HUB } })
            .catch((e) => ({ ok: () => false, status: () => String(e) }));
        console.log(`débranchement IA : ${rep.ok() ? 'fait' : `ÉCHEC ${rep.status()} : retirer à la main`}`);
    }
    // Le produit d'essai ne reste jamais publié sur la boutique démo, même si une étape a échoué : PATCH de gestion
    // direct (pas de DELETE au contrat), avec la clé du site passée en mémoire.
    if (produitEssai && process.env.BOUTIQUE_CLE_PRIVEE) {
        const P = 'https://passerelle.veridian.site';
        const h = { 'x-site-cle': process.env.BOUTIQUE_CLE_PRIVEE };
        try {
            const liste = await (await fetch(`${P}/v1/gestion/produits?limite=100`, { headers: h })).json();
            for (const pr of liste.produits ?? []) {
                if (pr.nom !== produitEssai || pr.statut !== 'publie') continue;
                const r = await fetch(`${P}/v1/gestion/produits/${pr.id}`, {
                    method: 'PATCH',
                    headers: { ...h, 'x-acteur': 'parcours-builder nettoyage@veridian.site', 'content-type': 'application/json' },
                    body: JSON.stringify({ statut: 'brouillon', si_maj_le: pr.maj_le }),
                });
                console.log(`produit d'essai ${pr.id} en brouillon : ${r.status}`);
                journal.push({ etape: 'nettoyage-produit', etat: r.ok ? 'VRAI' : 'NON_ABOUTI', detail: `${pr.id} ${r.status}`, url: '', capture: '' });
            }
        } catch (e) {
            journal.push({ etape: 'nettoyage-produit', etat: 'NON_ABOUTI', detail: String(e), url: '', capture: '' });
        }
    }
    // PARCOURS_GARDER=1 : le projet reste (diagnostic, POC de Robert). Les projets gardés avant (PARCOURS_SUPPRIMER) sont
    // supprimés au DÉBUT du passage, juste après la connexion.
    const aSupprimer = projetCree && process.env.PARCOURS_GARDER !== '1' ? [projetCree] : [];
    for (const id of aSupprimer) {
        // Même chemin que l'app (tRPC project.delete, session du navigateur), jamais la base en direct.
        const rep = await page.request
            .post(`${BUILDER}/api/trpc/project.delete`, { headers: { Origin: BUILDER }, data: { json: { id } } })
            .catch((e) => ({ ok: () => false, status: () => String(e) }));
        console.log(`suppression du projet ${id} : ${rep.ok() ? 'faite' : `ÉCHEC ${rep.status()}`}`);
        journal.push({ etape: 'nettoyage-projet', etat: rep.ok() ? 'VRAI' : 'NON_ABOUTI', detail: id, url: '', capture: '' });
    }
    writeFileSync(path.join(OUT, 'journal.json'), JSON.stringify({ journal, erreursJs, consoleEditeur, date: new Date().toISOString() }, null, 2));
    await navigateur.close();
}
const pire = journal.some((r) => r.etat === 'FAUX') || erreursJs.length ? 1 : journal.some((r) => r.etat === 'NON_ABOUTI') ? 2 : 0;
console.log(`verdict : ${['VRAI', 'FAUX', 'NON_ABOUTI'][pire]} (${erreursJs.length} erreur(s) JS)`);
process.exit(pire);
