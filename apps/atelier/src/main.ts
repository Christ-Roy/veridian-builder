/**
 * Point d'entrée du démon. Configuration par variables d'environnement (posées par le job Nomad) :
 *   ATELIER_PROJECT_ID   identifiant du projet (le jeton doit le porter)
 *   ATELIER_KEY          clé dérivée du projet (jamais le secret maître)
 *   ATELIER_ROOT         racine du projet (défaut /workspace)
 *   ATELIER_TEMPLATE     gabarit à copier si la racine est vide (défaut /opt/atelier/template)
 *   ATELIER_PORT         port d'écoute (défaut 8080)
 *   ATELIER_DEV_ARGV     argv JSON de la tâche `dev` (défaut : serveur de dev Next.js sur 3000)
 *   ATELIER_AUTOSTART    1 : démarre `dev` au lancement
 *   ATELIER_IDLE_MIN     minutes sans appel avant sortie 0 (défaut 15, 0 = jamais)
 *   ATELIER_ORIGINES     origines du navigateur autorisées (CORS), séparées par des virgules
 *                        (défaut https://builder.app.veridian.site, l'éditeur)
 */
import { cp, readdir } from 'node:fs/promises';
import { mettreAJourGabarit } from './gabarit.ts';

import { creerDemon } from './app.ts';
import { assurerGitignore } from './git.ts';
import { lireCle } from './cle.ts';

function exiger(nom: string): string {
    const v = process.env[nom];
    if (!v) throw new Error(`variable manquante : ${nom}`);
    return v;
}

async function preparerRacine(racine: string, gabarit: string): Promise<void> {
    const contenu = await readdir(racine).catch(() => [] as string[]);
    if (contenu.length > 0) return;
    await cp(gabarit, racine, { recursive: true });
}

async function main(): Promise<void> {
    const racine = process.env.ATELIER_ROOT || '/workspace';
    const gabarit = process.env.ATELIER_TEMPLATE || '/opt/atelier/template';
    const port = Number(process.env.ATELIER_PORT || 8080);
    const idleMin = Number(process.env.ATELIER_IDLE_MIN ?? 15);
    // argv de la tâche dev, en JSON, posé par l'infra (jamais par le client). Pas de shell.
    const devArgv: string[] = process.env.ATELIER_DEV_ARGV
        ? (JSON.parse(process.env.ATELIER_DEV_ARGV) as string[])
        : ['./node_modules/.bin/next', 'dev', '--hostname', '0.0.0.0', '--port', '3000'];

    await preparerRacine(racine, gabarit);
    // Projet créé sur un gabarit plus ancien : ses paquets du gabarit sont montés avant le serveur de dev (failles).
    const niveau = await mettreAJourGabarit(racine, gabarit).catch((e: unknown) => {
        console.log(JSON.stringify({ tag: 'atelier', evenement: 'gabarit_echec', msg: e instanceof Error ? e.message : String(e) }));
        return null;
    });
    if (niveau && (niveau.montees.length > 0 || niveau.divergentes.length > 0)) {
        console.log(JSON.stringify({ tag: 'atelier', evenement: 'gabarit_mis_a_niveau', ...niveau }));
    }
    // projets créés avant le .gitignore du gabarit : il est posé au démarrage (le `git add .` de l'éditeur en dépend)
    assurerGitignore(racine);

    const demon = creerDemon({
        projectId: exiger('ATELIER_PROJECT_ID'),
        cle: await lireCle(process.env),
        racine,
        taches: [{ nom: 'dev', argv: devArgv }],
        autostart: process.env.ATELIER_AUTOSTART === '1' ? ['dev'] : [],
        origines: (process.env.ATELIER_ORIGINES || 'https://builder.app.veridian.site')
            .split(',')
            .map((o) => o.trim())
            .filter(Boolean),
    });

    demon.server.listen(port, '0.0.0.0', () => {
        console.log(JSON.stringify({ tag: 'atelier', evenement: 'ecoute', port }));
    });

    // arrêt sur inactivité : sortie 0 quand personne n'a appelé depuis N minutes et aucun WebSocket n'est ouvert
    if (idleMin > 0) {
        const delai = idleMin * 60_000;
        const surveillance = setInterval(() => {
            const inactif = Date.now() - demon.dernierAppel() > delai && demon.socketsOuverts() === 0;
            if (inactif) {
                console.log(JSON.stringify({ tag: 'atelier', evenement: 'inactivite', minutes: idleMin }));
                void demon.fermer().finally(() => process.exit(0));
            }
        }, 15_000);
        surveillance.unref();
    }

    const arreter = () => void demon.fermer().finally(() => process.exit(0));
    process.on('SIGTERM', arreter);
    process.on('SIGINT', arreter);
}

main().catch((e: unknown) => {
    console.error(JSON.stringify({ tag: 'atelier', evenement: 'echec', message: e instanceof Error ? e.message : String(e) }));
    process.exit(1);
});
