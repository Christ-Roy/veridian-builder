// Lint du monorepo avec une base figée (cliquet).
// Le dépôt hérite de ~17 000 avertissements ESLint (surtout prettier) : on ne les corrige pas en masse.
// Règle : zéro erreur, et pas un avertissement de plus que le compte figé de chaque paquet
// (scripts/lint-baseline.json). Une erreur ou un avertissement nouveau fait échouer.
// Sortie : 0 = ok, 1 = régression, 2 = non abouti (eslint n'a pas pu analyser).
// Usage : bun scripts/lint.mjs [--ecrire-base] [paquet...]
//   --ecrire-base : réécrit la base avec les comptes actuels (à faire après avoir RÉDUIT la dette, jamais pour l'augmenter).
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const racine = resolve(import.meta.dirname, '..');
const fichierBase = join(racine, 'scripts', 'lint-baseline.json');
const ecrire = process.argv.includes('--ecrire-base');
const filtre = process.argv.slice(2).filter((a) => !a.startsWith('--'));

function paquets() {
    const dirs = [];
    for (const parent of ['apps/web', 'packages', 'tooling']) {
        const p = join(racine, parent);
        if (!existsSync(p)) continue;
        for (const d of readdirSync(p)) dirs.push(join(parent, d));
    }
    return dirs.filter((d) => {
        const f = join(racine, d, 'package.json');
        if (!existsSync(f)) return false;
        return Boolean(JSON.parse(readFileSync(f, 'utf8')).scripts?.lint);
    });
}

const base = existsSync(fichierBase) ? JSON.parse(readFileSync(fichierBase, 'utf8')) : {};
const eslint = join(racine, 'node_modules', '.bin', 'eslint');
const resultat = {};
let echec = 0;
let nonAbouti = 0;

for (const d of paquets()) {
    if (filtre.length && !filtre.includes(d)) continue;
    const r = spawnSync(eslint, ['.', '--format', 'json'], {
        cwd: join(racine, d),
        encoding: 'utf8',
        maxBuffer: 512 * 1024 * 1024,
        env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=6144' },
    });
    let fichiers;
    try {
        fichiers = JSON.parse(r.stdout);
    } catch {
        console.log(`NON ABOUTI ${d} : eslint n'a pas rendu de JSON (rc ${r.status}) ${(r.stderr || '').slice(0, 300)}`);
        nonAbouti++;
        continue;
    }
    const erreurs = fichiers.reduce((n, f) => n + f.errorCount, 0);
    const avertissements = fichiers.reduce((n, f) => n + f.warningCount, 0);
    resultat[d] = avertissements;
    const plafond = base[d] ?? 0;
    if (erreurs > 0) {
        console.log(`ECHEC ${d} : ${erreurs} erreur(s)`);
        for (const f of fichiers)
            for (const m of f.messages.filter((x) => x.severity === 2))
                console.log(`   ${f.filePath.replace(racine + '/', '')}:${m.line} ${m.ruleId ?? ''} ${m.message.slice(0, 160)}`);
        echec++;
    } else if (!ecrire && avertissements > plafond) {
        console.log(`ECHEC ${d} : ${avertissements} avertissements pour une base de ${plafond} (+${avertissements - plafond})`);
        echec++;
    } else {
        const note = avertissements < plafond ? ` (sous la base de ${plafond} : baisse-la avec --ecrire-base)` : '';
        console.log(`ok    ${d} : ${avertissements} avertissements, base ${plafond}${note}`);
    }
}

if (ecrire) {
    const neuf = { ...base, ...resultat };
    writeFileSync(fichierBase, JSON.stringify(Object.fromEntries(Object.entries(neuf).sort()), null, 4) + '\n');
    console.log('base écrite : ' + fichierBase);
}
if (nonAbouti) process.exit(2);
process.exit(echec ? 1 : 0);
