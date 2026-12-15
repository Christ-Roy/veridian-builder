// Approuve, dans un vrai Chromium, la connexion `veridian login` (device flow) d'un compte de test : connexion au Hub
// par adresse et mot de passe, puis « Autoriser » sur /oauth/device. Sert à prouver le CLI client `builder` en production
// avec un vrai compte client (scripts/parcours/cli-client-prod.sh). Captures dans OUT. Codes : 0 approuvé, 1 refusé, 2 non abouti.
// Variables : CH (Chromium), PW (dossier de playwright-core), OUT, URL_APPAREIL (verification_uri_complete), ESSAI_EMAIL, ESSAI_MDP.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(path.join(process.env.PW, 'package.json'));
const { chromium } = require('playwright-core');

const OUT = process.env.OUT ?? 'captures/appareil';
const URL_APPAREIL = process.env.URL_APPAREIL;
const EMAIL = process.env.ESSAI_EMAIL;
const MDP = process.env.ESSAI_MDP;
if (!URL_APPAREIL?.startsWith('https://') || !EMAIL || !MDP) {
    console.log('NON ABOUTI : URL_APPAREIL, ESSAI_EMAIL ou ESSAI_MDP manquant');
    process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const navigateur = await chromium.launch({ executablePath: process.env.CH, args: ['--no-sandbox'] });
const page = await navigateur.newPage({ viewport: { width: 1280, height: 860 }, locale: 'fr-FR' });
const capture = (n) => page.screenshot({ path: path.join(OUT, n), fullPage: false }).catch(() => undefined);
let code = 2;
try {
    await page.goto(URL_APPAREIL, { waitUntil: 'domcontentloaded' });
    if (/\/login/.test(new URL(page.url()).pathname)) {
        const champ = page.locator('input[type=email], input[name=email]').first();
        if (await champ.count()) {
            await champ.fill(EMAIL);
            const suite = page.getByRole('button', { name: /^\s*(Continuer|Suivant)\s*$/i });
            if (await suite.count()) await suite.first().click();
        }
        const mdp = page.locator('input[type=password]').first();
        await mdp.waitFor({ timeout: 20_000 });
        await mdp.fill(MDP);
        await capture('1-connexion-hub.png');
        await page.getByRole('button', { name: /^\s*(Se connecter|Connexion)\s*$/i }).first().click();
        await page.waitForURL((u) => u.pathname.startsWith('/oauth/device'), { timeout: 45_000 });
    }
    const autoriser = page.getByRole('button', { name: /^\s*Autoriser\s*$/ });
    await autoriser.waitFor({ timeout: 20_000 });
    await capture('2-autoriser-la-cli.png');
    await autoriser.click();
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await page.waitForTimeout(1500);
    await capture('3-cli-autorisee.png');
    const texte = (await page.locator('body').innerText()).slice(0, 400).replace(/\s+/g, ' ');
    code = /refus|erreur|expir|inconnu/i.test(texte) ? 1 : 0;
    console.log(`${code === 0 ? 'APPROUVÉ' : 'REFUSÉ'} : ${texte}`);
} catch (e) {
    await capture('erreur.png');
    console.log(`NON ABOUTI : ${String(e).slice(0, 300)} (page ${page.url()})`);
} finally {
    await navigateur.close();
}
process.exit(code);
