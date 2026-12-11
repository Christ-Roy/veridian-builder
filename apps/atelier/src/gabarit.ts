/**
 * Mise à niveau d'un projet existant sur le gabarit de l'image (11/12 : le gabarit passait de next 15.5.4 à 15.5.29 pour
 * des failles critiques, mais chaque projet garde sa copie du gabarit, node_modules compris, faite à sa création).
 *
 * Au démarrage du démon, avant le serveur de dev : pour chaque dépendance du gabarit dont la version installée dans le
 * projet est plus ancienne, sur la même version majeure, les paquets du gabarit remplacent ceux du projet (dossier par
 * dossier) et package.json suit. Les paquets que l'utilisateur a ajoutés ne sont jamais touchés. Si l'utilisateur a changé
 * la version majeure d'une dépendance du gabarit, il gère ses dépendances lui-même : on ne touche à rien (recopier les
 * paquets du gabarit le ferait redescendre).
 */
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** -1, 0 ou 1 ; null si une version n'est pas lisible (x.y.z). */
export function comparerVersions(a: string, b: string): number | null {
    const lire = (v: string) => /^(\d+)\.(\d+)\.(\d+)/.exec(v.replace(/^[^\d]*/, ''))?.slice(1, 4).map(Number) ?? null;
    const x = lire(a);
    const y = lire(b);
    if (!x || !y) return null;
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
    return 0;
}

async function versionInstallee(nm: string, nom: string): Promise<string | null> {
    try {
        return (JSON.parse(await readFile(path.join(nm, nom, 'package.json'), 'utf8')) as { version?: string }).version ?? null;
    } catch {
        return null;
    }
}

/** Paquets de premier niveau d'un node_modules (« a », « @portee/b »), hors .bin et fichiers cachés. */
async function paquets(nm: string): Promise<string[]> {
    const sortie: string[] = [];
    for (const e of await readdir(nm, { withFileTypes: true }).catch(() => [])) {
        if (!e.isDirectory() || e.name.startsWith('.')) continue;
        if (e.name.startsWith('@')) {
            for (const s of await readdir(path.join(nm, e.name), { withFileTypes: true }).catch(() => [])) {
                if (s.isDirectory()) sortie.push(`${e.name}/${s.name}`);
            }
        } else sortie.push(e.name);
    }
    return sortie;
}

export interface MiseANiveau {
    montees: { nom: string; avant: string; apres: string }[];
    paquetsRemplaces: number;
    /** dépendances du gabarit passées à une autre version majeure par l'utilisateur (rien n'est alors touché) */
    divergentes: string[];
}

export async function mettreAJourGabarit(racine: string, gabarit: string): Promise<MiseANiveau> {
    const rien: MiseANiveau = { montees: [], paquetsRemplaces: 0, divergentes: [] };
    const nmProjet = path.join(racine, 'node_modules');
    const nmGabarit = path.join(gabarit, 'node_modules');
    if (!existsSync(nmProjet) || !existsSync(nmGabarit)) return rien;

    type Manifeste = { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    const pjGabarit = JSON.parse(await readFile(path.join(gabarit, 'package.json'), 'utf8')) as Manifeste;
    const versionsGabarit = { ...pjGabarit.devDependencies, ...pjGabarit.dependencies };
    const montees: MiseANiveau['montees'] = [];
    const divergentes: string[] = [];
    for (const nom of Object.keys(versionsGabarit)) {
        const cible = await versionInstallee(nmGabarit, nom);
        const actuelle = await versionInstallee(nmProjet, nom);
        if (!cible || !actuelle) continue;
        if (cible.split('.')[0] !== actuelle.split('.')[0]) divergentes.push(nom);
        else if (comparerVersions(actuelle, cible) === -1) montees.push({ nom, avant: actuelle, apres: cible });
    }
    if (divergentes.length > 0) return { ...rien, divergentes };
    if (montees.length === 0) return rien;

    // Les paquets du gabarit remplacent ceux du projet, dossier par dossier (aucun fichier périmé ne reste) ; les autres
    // paquets du projet (ajoutés par l'utilisateur) restent tels quels.
    let paquetsRemplaces = 0;
    for (const nom of await paquets(nmGabarit)) {
        const dest = path.join(nmProjet, nom);
        await rm(dest, { recursive: true, force: true });
        await mkdir(path.dirname(dest), { recursive: true });
        await cp(path.join(nmGabarit, nom), dest, { recursive: true, verbatimSymlinks: true });
        paquetsRemplaces++;
    }
    if (existsSync(path.join(nmGabarit, '.bin'))) {
        await cp(path.join(nmGabarit, '.bin'), path.join(nmProjet, '.bin'), { recursive: true, force: true, verbatimSymlinks: true });
    }

    // package.json du projet : seules les dépendances montées changent, le reste du fichier est conservé.
    const fichier = path.join(racine, 'package.json');
    const pj = JSON.parse(await readFile(fichier, 'utf8')) as Manifeste;
    for (const m of montees) {
        for (const section of [pj.dependencies, pj.devDependencies]) {
            if (section?.[m.nom]) section[m.nom] = versionsGabarit[m.nom]!;
        }
    }
    await writeFile(fichier, `${JSON.stringify(pj, null, 4)}\n`);
    return { montees, paquetsRemplaces, divergentes };
}
