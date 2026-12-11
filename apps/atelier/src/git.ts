/**
 * Historique git du projet, pour les tours de l'IA (apps/web : tours_ia). Argv FIXE, jamais d'entrée client dans une
 * commande : seuls des SHA validés et un message court (sans contrôle) entrent dans les arguments. Aucune réécriture
 * d'historique : l'annulation d'un tour est un `git revert`.
 */
import { spawn } from 'node:child_process';
import { existsSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const SHA = /^[0-9a-f]{7,40}$/;
const MESSAGE_MAX = 200;
/** Identité des commits de l'atelier : fixe, sans rapport avec l'utilisateur. */
const IDENTITE = ['-c', 'user.name=Builder', '-c', 'user.email=builder@atelier.invalid'];
const EXCLUS = [':(exclude)node_modules', ':(exclude).next'];

export interface ResultatGit {
    statut: number;
    corps: Record<string, unknown>;
}

interface Sortie {
    code: number | null;
    out: string;
    err: string;
}

/** Verrou d'index tenu par une autre commande git (l'éditeur crée ses propres points de sauvegarde en même temps). */
const VERROU_INDEX = /index\.lock|Another git process seems to be running/;
/** Essais quand le verrou est tenu, et attente entre deux (ms) : l'autre commande dure quelques centaines de ms. */
export const ESSAIS_VERROU = 10;
const ATTENTE_VERROU_MS = 300;

function git1(cwd: string, env: NodeJS.ProcessEnv, args: string[]): Promise<Sortie> {
    return new Promise((resolve) => {
        const p = spawn('git', [...IDENTITE, ...args], { cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        p.stdout.on('data', (b: Buffer) => {
            if (out.length < 256 * 1024) out += b.toString('utf8');
        });
        p.stderr.on('data', (b: Buffer) => {
            if (err.length < 8 * 1024) err += b.toString('utf8');
        });
        p.on('error', (e) => resolve({ code: null, out: '', err: e.message }));
        p.on('close', (code) => resolve({ code, out, err }));
    });
}

/**
 * Une commande git, réessayée tant que l'index est verrouillé par une autre (30/11 : le commit de début de tour croisait
 * le point de sauvegarde de l'éditeur, `git_echec`, et aucun tour du chat ne s'ouvrait). Un échec restant est journalisé.
 */
async function git(cwd: string, env: NodeJS.ProcessEnv, args: string[]): Promise<Sortie> {
    let r = await git1(cwd, env, args);
    for (let n = 1; n < ESSAIS_VERROU && r.code !== 0 && VERROU_INDEX.test(r.err); n++) {
        await new Promise((ok) => setTimeout(ok, ATTENTE_VERROU_MS));
        r = await git1(cwd, env, args);
    }
    // Verrou abandonné (commande git tuée en plein travail, ex. `git add .` dépassant son délai) : jamais libéré, il
    // bloquait tous les commits (30/11). Au-delà de VERROU_ABANDONNE_MS sans mouvement, il est retiré et git rejoué.
    if (r.code !== 0 && VERROU_INDEX.test(r.err) && retirerVerrouAbandonne(cwd)) r = await git1(cwd, env, args);
    if (r.code !== 0) {
        console.log(
            JSON.stringify({ tag: 'atelier', evenement: 'git_echec', commande: args[0], code: r.code, msg: r.err.split('\n')[0]?.slice(0, 200) }),
        );
    }
    return r;
}

/** Message de commit : texte court, sans caractère de contrôle. */
export function messageValide(m: unknown): string | null {
    if (typeof m !== 'string') return null;
    const propre = m.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (propre.length === 0 || propre.length > MESSAGE_MAX) return null;
    return propre;
}

export function shaValide(s: unknown): string | null {
    return typeof s === 'string' && SHA.test(s) ? s : null;
}

/** Un verrou d'index plus vieux que ça n'appartient plus à aucune commande en cours. */
export const VERROU_ABANDONNE_MS = 60_000;

export function retirerVerrouAbandonne(racine: string, maintenant = Date.now()): boolean {
    const verrou = path.join(racine, '.git', 'index.lock');
    try {
        if (maintenant - statSync(verrou).mtimeMs < VERROU_ABANDONNE_MS) return false;
        unlinkSync(verrou);
        console.log(JSON.stringify({ tag: 'atelier', evenement: 'verrou_git_retire' }));
        return true;
    } catch {
        return false;
    }
}

/**
 * Exclusions git du projet. Sans elles, le `git add .` de l'éditeur indexait node_modules (des dizaines de milliers de
 * fichiers) : verrou tenu longtemps, ou commande tuée et verrou abandonné (30/11). Écrit seulement s'il manque.
 */
export const GITIGNORE_DEFAUT = 'node_modules\n.next\n.npm\n.onlook\n*.log\n*.veridian-tmp\n';
export function assurerGitignore(racine: string): void {
    const f = path.join(racine, '.gitignore');
    if (!existsSync(f)) writeFileSync(f, GITIGNORE_DEFAUT);
}

async function assurerDepot(racine: string, env: NodeJS.ProcessEnv): Promise<void> {
    assurerGitignore(racine);
    if (existsSync(path.join(racine, '.git'))) return;
    await git(racine, env, ['init', '-q', '-b', 'main']);
}

/** Commit de tout ce qui a changé (hors dépendances et sorties de build). Rend le SHA du commit. */
export async function commit(racine: string, env: NodeJS.ProcessEnv, corps: Record<string, unknown>): Promise<ResultatGit> {
    const message = messageValide(corps.message);
    if (!message) return { statut: 400, corps: { error: 'message_invalide' } };
    await assurerDepot(racine, env);
    await git(racine, env, ['add', '-A', '--', '.', ...EXCLUS]);
    const c = await git(racine, env, ['commit', '-q', '--allow-empty', '-m', message]);
    if (c.code !== 0) return { statut: 500, corps: { error: 'git_echec' } };
    const h = await git(racine, env, ['rev-parse', 'HEAD']);
    const sha = h.out.trim();
    if (!shaValide(sha)) return { statut: 500, corps: { error: 'git_echec' } };
    return { statut: 200, corps: { sha } };
}

/** Derniers commits du projet, du plus récent au plus ancien. */
export async function historique(racine: string, env: NodeJS.ProcessEnv): Promise<ResultatGit> {
    if (!existsSync(path.join(racine, '.git'))) return { statut: 200, corps: { commits: [] } };
    const r = await git(racine, env, ['log', '-n', '30', '--format=%H%x09%s%x09%cI']);
    if (r.code !== 0) return { statut: 200, corps: { commits: [] } };
    const commits = r.out
        .split('\n')
        .filter(Boolean)
        .map((l) => {
            const [sha = '', sujet = '', date = ''] = l.split('\t');
            return { sha, sujet, date };
        });
    return { statut: 200, corps: { commits } };
}

/** Fichiers modifiés entre deux commits (`de` exclu, `a` inclus). */
export async function fichiers(racine: string, env: NodeJS.ProcessEnv, corps: Record<string, unknown>): Promise<ResultatGit> {
    const de = shaValide(corps.de);
    const a = shaValide(corps.a);
    if (!de || !a) return { statut: 400, corps: { error: 'sha_invalide' } };
    const r = await git(racine, env, ['diff', '--name-only', de, a, '--', '.', ...EXCLUS]);
    if (r.code !== 0) return { statut: 400, corps: { error: 'sha_inconnu' } };
    return { statut: 200, corps: { fichiers: r.out.split('\n').filter(Boolean).slice(0, 500) } };
}

/** Annule un commit par un commit inverse (`git revert`). Conflit : abandon propre, rien n'est laissé à moitié. */
export async function restaurer(racine: string, env: NodeJS.ProcessEnv, corps: Record<string, unknown>): Promise<ResultatGit> {
    const sha = shaValide(corps.sha);
    if (!sha) return { statut: 400, corps: { error: 'sha_invalide' } };
    const r = await git(racine, env, ['revert', '--no-edit', sha]);
    if (r.code !== 0) {
        await git(racine, env, ['revert', '--abort']);
        return { statut: 409, corps: { error: 'conflit' } };
    }
    const h = await git(racine, env, ['rev-parse', 'HEAD']);
    return { statut: 200, corps: { sha: h.out.trim() } };
}
