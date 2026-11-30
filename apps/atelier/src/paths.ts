/**
 * Résolution sûre des chemins : tout chemin reste sous la racine du projet, symlinks compris.
 */
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';

export class PathError extends Error {
    readonly code: 'outside' | 'invalid';
    constructor(message: string, code: 'outside' | 'invalid') {
        super(message);
        this.code = code;
    }
}

/** Chemin relatif ou absolu fourni par le client -> chemin absolu, lexicalement sous `root`. */
export function resolveInRoot(root: string, input: string): string {
    if (typeof input !== 'string' || input.includes('\0')) throw new PathError('chemin invalide', 'invalid');
    const clean = input.startsWith('/') ? input.slice(1) : input;
    const abs = path.resolve(root, clean);
    if (abs !== root && !abs.startsWith(root + path.sep)) throw new PathError(`hors du projet : ${input}`, 'outside');
    return abs;
}

/**
 * Vérifie aussi les symlinks : le chemin réel du parent (ou de la cible, si elle existe) doit rester sous la racine.
 * Un lien symbolique qui pointe hors du projet est refusé.
 */
export async function assertNoEscape(root: string, abs: string): Promise<void> {
    const realRoot = await realpath(root);
    let probe = abs;
    // remonte jusqu'à un ancêtre existant
    for (;;) {
        try {
            await lstat(probe);
            break;
        } catch {
            const parent = path.dirname(probe);
            if (parent === probe) break;
            probe = parent;
        }
    }
    const real = await realpath(probe).catch(async () => {
        // lien pendant (cible absente) ou boucle de liens : écrire à travers le lien créerait la cible où qu'elle soit.
        const s = await lstat(probe).catch(() => null);
        if (s?.isSymbolicLink()) throw new PathError(`lien non résoluble : ${abs}`, 'outside');
        return probe;
    });
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
        throw new PathError(`lien hors du projet : ${abs}`, 'outside');
    }
}
