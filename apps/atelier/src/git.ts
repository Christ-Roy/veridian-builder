/**
 * Historique git du projet, pour les tours de l'IA (apps/web : tours_ia). Argv FIXE, jamais d'entrée client dans une
 * commande : seuls des SHA validés et un message court (sans contrôle) entrent dans les arguments. Aucune réécriture
 * d'historique : l'annulation d'un tour est un `git revert`.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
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
}

function git(cwd: string, env: NodeJS.ProcessEnv, args: string[]): Promise<Sortie> {
    return new Promise((resolve) => {
        const p = spawn('git', [...IDENTITE, ...args], { cwd, env, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        p.stdout.on('data', (b: Buffer) => {
            if (out.length < 256 * 1024) out += b.toString('utf8');
        });
        p.stderr.on('data', () => undefined);
        p.on('error', () => resolve({ code: null, out: '' }));
        p.on('close', (code) => resolve({ code, out }));
    });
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

async function assurerDepot(racine: string, env: NodeJS.ProcessEnv): Promise<void> {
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
