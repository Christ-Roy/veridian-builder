// Audit des dépendances CHARGÉES À L'EXÉCUTION par l'app (apps/web/client).
// `bun audit --prod` ne sépare pas les outils de dev dans un monorepo : on calcule nous-mêmes la
// fermeture des dépendances d'exécution depuis bun.lock (dependencies + optionalDependencies du
// client et des paquets @onlook/* qu'il embarque), puis on croise avec `bun audit --json`.
// Sortie : 0 = rien de bloquant, 1 = advisory au niveau demandé dans le runtime, 2 = non abouti.
// Usage : node scripts/audit-runtime.mjs [--level=high|critical] [--liste]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const niveau = (process.argv.find((a) => a.startsWith('--level=')) ?? '--level=high').split('=')[1];
const RANG = { low: 1, moderate: 2, high: 3, critical: 4 };
const seuil = RANG[niveau];
if (!seuil) {
    console.error('niveau inconnu : ' + niveau);
    process.exit(2);
}

let semver;
try {
    semver = require('semver');
} catch {
    console.error('NON ABOUTI : le paquet semver est introuvable (lance bun install avant).');
    process.exit(2);
}

const lock = JSON.parse(
    readFileSync('bun.lock', 'utf8').replace(/,(\s*[}\]])/g, '$1'),
);
const paquets = lock.packages;
const espaces = lock.workspaces;

function resoudre(parent, nom) {
    // Résolution à la node : parent/nom, puis en remontant, puis la racine.
    let base = parent;
    for (;;) {
        const cle = base ? base + '/' + nom : nom;
        if (paquets[cle]) return cle;
        if (!base) return null;
        const i = base.lastIndexOf('/');
        base = i > 0 && base[i - 1] !== '@' ? base.slice(0, i) : '';
        // cas d'un parent scoped (@a/b) : on remonte à la racine
        if (base.startsWith('@') && !base.includes('/')) base = '';
    }
}

const vus = new Map(); // cle -> "nom@version"
const pile = [];
function visiter(cle) {
    if (vus.has(cle)) return;
    const entree = paquets[cle];
    if (!entree) return;
    vus.set(cle, entree[0]);
    pile.push(cle);
}

function deps(objet) {
    return Object.keys(objet ?? {});
}

// Racines : dépendances d'exécution du client.
const client = espaces['apps/web/client'];
if (!client) {
    console.error('NON ABOUTI : workspace apps/web/client absent de bun.lock');
    process.exit(2);
}
const racines = [...deps(client.dependencies), ...deps(client.optionalDependencies)];
for (const nom of racines) {
    const cle = resoudre('', nom);
    if (cle) visiter(cle);
}
const parNomEspace = Object.fromEntries(Object.values(espaces).map((e) => [e.name, e]));
while (pile.length) {
    const cle = pile.pop();
    const entree = paquets[cle];
    const ref = entree[0];
    if (ref.includes('@workspace:')) {
        const e = parNomEspace[ref.slice(0, ref.indexOf('@workspace:'))];
        for (const nom of [...deps(e?.dependencies), ...deps(e?.optionalDependencies)]) {
            const c = resoudre('', nom);
            if (c) visiter(c);
        }
        continue;
    }
    const meta = entree[2] ?? {};
    for (const nom of [...deps(meta.dependencies), ...deps(meta.optionalDependencies)]) {
        const c = resoudre(cle, nom);
        if (c) visiter(c);
    }
}

const installes = new Map(); // nom -> Set(versions)
for (const ref of vus.values()) {
    const i = ref.lastIndexOf('@');
    const nom = ref.slice(0, i);
    const v = ref.slice(i + 1);
    if (v.startsWith('workspace:')) continue;
    if (!installes.has(nom)) installes.set(nom, new Set());
    installes.get(nom).add(v);
}

let brut;
try {
    brut = execFileSync('bun', ['audit', '--json'], {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
    });
} catch (e) {
    // bun audit sort en 1 quand il trouve des failles : la sortie JSON reste valable.
    brut = e.stdout?.toString() ?? '';
}
let audit;
try {
    audit = JSON.parse(brut);
} catch {
    console.error('NON ABOUTI : la sortie de `bun audit --json` est illisible.');
    process.exit(2);
}

const trouves = [];
for (const [nom, avis] of Object.entries(audit)) {
    const versions = installes.get(nom);
    if (!versions) continue;
    for (const a of avis) {
        if ((RANG[a.severity] ?? 0) < seuil) continue;
        for (const v of versions) {
            if (semver.satisfies(v, a.vulnerable_versions, { includePrerelease: true })) {
                trouves.push({ nom, v, severite: a.severity, titre: a.title, url: a.url });
            }
        }
    }
}

console.log(
    `[audit-runtime] ${installes.size} paquets d'exécution, ${Object.keys(audit).length} paquets avec avis (tous scopes).`,
);
if (process.argv.includes('--liste')) {
    for (const [n, vs] of [...installes].sort()) console.log(`  ${n} ${[...vs].join(', ')}`);
}
if (trouves.length === 0) {
    console.log(`[audit-runtime] OK : aucune faille ${niveau} ou pire dans le code chargé à l'exécution.`);
    process.exit(0);
}
const uniques = new Map(trouves.map((t) => [`${t.nom}@${t.v}|${t.url}`, t]));
for (const t of uniques.values()) {
    console.log(`  ${t.severite.toUpperCase()} ${t.nom}@${t.v} : ${t.titre} (${t.url})`);
}
console.log(`[audit-runtime] ECHEC : ${uniques.size} avis ${niveau}+ dans le runtime.`);
process.exit(1);
