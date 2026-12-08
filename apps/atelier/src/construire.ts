/**
 * Publication : construction statique du projet dans l'atelier (POST /v1/construire), puis archive de `out/`
 * (GET /v1/export). Appelés par Builder (server/publication/constructeur.ts) au clic « Publier ».
 *
 * La construction se fait dans une COPIE du projet hors de la racine : écrire dans la racine déclencherait la
 * surveillance de fichiers (synchronisation vers l'éditeur) et salirait le dépôt git du projet. La copie reprend les
 * sources sans node_modules (lien symbolique vers celui du projet), .next, out ni .git, et enveloppe la config Next
 * pour forcer l'export statique : le projet n'a pas à porter `output: 'export'` (le serveur de dev ne le veut pas).
 */
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const DELAI_CONSTRUCTION_MS = 8 * 60_000;
const EXCLUS = new Set(['node_modules', '.next', 'out', '.git', '.veridian-export']);
const CONFIGS_GEREES = ['next.config.mjs', 'next.config.js'];
const JOURNAUX_MAX = 20_000;

export type Executer = (
    cwd: string,
    argv: string[],
    env: NodeJS.ProcessEnv,
    delaiMs: number,
) => Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>;

// Pas de propriétés de paramètre : le démon tourne en TypeScript « strip-only » (node --experimental-strip-types).
export class ErreurConstruction extends Error {
    readonly statut: number;
    readonly code: string;
    constructor(statut: number, code: string, message: string) {
        super(message);
        this.statut = statut;
        this.code = code;
    }
}

/** Tas maximal de la construction de publication (Mo) : l'atelier garde le serveur de dev vivant dans la même limite. */
export const TAS_CONSTRUCTION_MO = 512;

/**
 * Config Next d'export : celle du projet (objet ou fonction), sortie statique et images non optimisées. Sobre en mémoire
 * (08/12 : le premier export en prod a tué l'atelier, OOM à 1,5 Gio avec le serveur de dev à côté) : ni vérification
 * des types ni lint (le serveur de dev compile déjà le projet), un seul worker de génération.
 */
export function configExport(original: string): string {
    return `// Écrit par le démon de l'atelier pour la publication : ne pas éditer.
import base from './${original}';
const brute = typeof base === 'function' ? await base('phase-production-build', { defaultConfig: {} }) : base;
const config = brute ?? {};
export default {
    ...config,
    output: 'export',
    images: { ...(config.images ?? {}), unoptimized: true },
    typescript: { ...(config.typescript ?? {}), ignoreBuildErrors: true },
    eslint: { ...(config.eslint ?? {}), ignoreDuringBuilds: true },
    experimental: { ...(config.experimental ?? {}), cpus: 1, workerThreads: false, webpackMemoryOptimizations: true },
};
`;
}

/** Copie des sources vers un dossier temporaire neuf ; rend son chemin. */
export async function preparerCopie(racine: string, base = tmpdir()): Promise<string> {
    const config = CONFIGS_GEREES.find((c) => existsSync(path.join(racine, c)));
    if (!config) {
        const ts = existsSync(path.join(racine, 'next.config.ts'));
        throw new ErreurConstruction(
            422,
            ts ? 'config_ts_non_geree' : 'config_absente',
            ts ? 'next.config.ts : la publication attend next.config.mjs ou .js' : 'next.config absent',
        );
    }
    if (!existsSync(path.join(racine, 'node_modules'))) {
        throw new ErreurConstruction(409, 'dependances_absentes', 'node_modules absent : dépendances pas encore installées');
    }
    const dossier = await mkdtemp(path.join(base, 'veridian-export-'));
    for (const entree of await readdir(racine)) {
        if (EXCLUS.has(entree)) continue;
        await cp(path.join(racine, entree), path.join(dossier, entree), { recursive: true, verbatimSymlinks: true });
    }
    await symlink(path.join(racine, 'node_modules'), path.join(dossier, 'node_modules'), 'dir');
    const original = `next.config.original${path.extname(config)}`;
    await rename(path.join(dossier, config), path.join(dossier, original));
    await writeFile(path.join(dossier, 'next.config.mjs'), configExport(original));
    return dossier;
}

/** Garde la dernière construction ; une seule à la fois. */
export class Constructeur {
    private enCours = false;
    private dernier: string | null = null;
    private readonly racine: string;
    private readonly executer: Executer;
    private readonly env: NodeJS.ProcessEnv;
    private readonly base: string;

    constructor(racine: string, executer: Executer, env: NodeJS.ProcessEnv, base = tmpdir()) {
        this.racine = racine;
        this.executer = executer;
        this.env = env;
        this.base = base;
    }

    /** Dossier `out/` de la dernière construction réussie, ou null. */
    get sortie(): string | null {
        return this.dernier && existsSync(path.join(this.dernier, 'out')) ? path.join(this.dernier, 'out') : null;
    }

    async construire(): Promise<{ journaux: string }> {
        if (this.enCours) throw new ErreurConstruction(409, 'construction_en_cours', 'une construction est déjà en cours');
        this.enCours = true;
        let dossier: string | null = null;
        try {
            dossier = await preparerCopie(this.racine, this.base);
            const r = await this.executer(
                dossier,
                ['node', 'node_modules/next/dist/bin/next', 'build'],
                {
                    ...this.env,
                    NEXT_TELEMETRY_DISABLED: '1',
                    NODE_ENV: 'production',
                    NODE_OPTIONS: `--max-old-space-size=${TAS_CONSTRUCTION_MO}`,
                },
                DELAI_CONSTRUCTION_MS,
            );
            const journaux = `${r.stdout}\n${r.stderr}`.slice(-JOURNAUX_MAX);
            if (r.timedOut) throw new ErreurConstruction(504, 'construction_trop_longue', journaux);
            if (r.exitCode !== 0 || !existsSync(path.join(dossier, 'out'))) {
                throw new ErreurConstruction(422, 'construction_echouee', journaux);
            }
            const precedent = this.dernier;
            this.dernier = dossier;
            dossier = null;
            if (precedent) await rm(precedent, { recursive: true, force: true });
            return { journaux };
        } finally {
            if (dossier) await rm(dossier, { recursive: true, force: true }).catch(() => undefined);
            this.enCours = false;
        }
    }
}
