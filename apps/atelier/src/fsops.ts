/**
 * Opérations de fichiers sous la racine du projet. Toutes passent par resolveInRoot + assertNoEscape.
 */
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { assertNoEscape, resolveInRoot } from './paths.ts';

export type Encodage = 'utf8' | 'base64';

/** Bornes de taille : au-delà, refus propre (code EFBIG, HTTP 413). */
export const MAX_LECTURE_OCTETS = 10 * 1024 * 1024;
export const MAX_ECRITURE_OCTETS = 10 * 1024 * 1024;

function tropGros(): NodeJS.ErrnoException {
    return Object.assign(new Error('fichier trop volumineux'), { code: 'EFBIG' });
}

export interface StatResultat {
    type: 'file' | 'directory';
    size: number;
    mtime: number;
    ctime: number;
    atime: number;
    isSymlink: boolean;
}

export class Fichiers {
    readonly racine: string;
    constructor(racine: string) {
        this.racine = racine;
    }

    private async abs(chemin: string): Promise<string> {
        const a = resolveInRoot(this.racine, chemin);
        await assertNoEscape(this.racine, a);
        return a;
    }

    async lire(chemin: string, encodage: Encodage = 'utf8'): Promise<{ content: string; encoding: Encodage }> {
        const a = await this.abs(chemin);
        const s = await stat(a);
        if (s.size > MAX_LECTURE_OCTETS) throw tropGros();
        const buf = await readFile(a);
        return { content: encodage === 'base64' ? buf.toString('base64') : buf.toString('utf8'), encoding: encodage };
    }

    async ecrire(chemin: string, contenu: string, encodage: Encodage = 'utf8', ecraser = true): Promise<void> {
        const a = await this.abs(chemin);
        const octets = encodage === 'base64' ? Buffer.from(contenu, 'base64') : Buffer.from(contenu, 'utf8');
        if (octets.length > MAX_ECRITURE_OCTETS) throw tropGros();
        if (!ecraser) {
            const existe = await stat(a).then(
                () => true,
                () => false,
            );
            if (existe) throw Object.assign(new Error('existe déjà'), { code: 'EEXIST' });
        }
        await mkdir(path.dirname(a), { recursive: true });
        // Écriture atomique : fichier caché voisin puis renommage. 11/12 : écrit en place, un fichier édité sur place était
        // relu à moitié écrit par le serveur de dev (« Unexpected eof » sur app/page.tsx, page cassée le temps d'une
        // compilation, remplacement d'image perdu derrière).
        const tmp = path.join(path.dirname(a), `.${path.basename(a)}.${process.pid}.${Date.now().toString(36)}.veridian-tmp`);
        try {
            await writeFile(tmp, octets);
            await rename(tmp, a);
        } catch (e) {
            await rm(tmp, { force: true }).catch(() => undefined);
            throw e;
        }
    }

    async statistiques(chemin: string): Promise<StatResultat> {
        const s = await stat(await this.abs(chemin));
        return {
            type: s.isDirectory() ? 'directory' : 'file',
            size: s.size,
            mtime: s.mtimeMs,
            ctime: s.ctimeMs,
            atime: s.atimeMs,
            isSymlink: false,
        };
    }

    async lister(chemin: string): Promise<{ files: { name: string; type: 'file' | 'directory'; isSymlink: boolean }[] }> {
        const dossier = await this.abs(chemin);
        const entrees = await readdir(dossier, { withFileTypes: true });
        return {
            files: entrees
                .filter((e) => e.name !== '.git' && e.name !== 'node_modules')
                .map((e) => ({
                    name: e.name,
                    type: e.isDirectory() ? ('directory' as const) : ('file' as const),
                    isSymlink: e.isSymbolicLink(),
                })),
        };
    }

    async renommer(ancien: string, nouveau: string): Promise<void> {
        await rename(await this.abs(ancien), await this.abs(nouveau));
    }

    async supprimer(chemin: string, recursif = false): Promise<void> {
        const a = await this.abs(chemin);
        if (a === this.racine) throw new Error('suppression de la racine refusée');
        await rm(a, { recursive: recursif, force: false });
    }

    async copier(source: string, cible: string, recursif = true, ecraser = true): Promise<void> {
        const s = await this.abs(source);
        const c = await this.abs(cible);
        await cp(s, c, { recursive: recursif, force: ecraser, errorOnExist: !ecraser });
    }

    async creerDossier(chemin: string): Promise<void> {
        await mkdir(await this.abs(chemin), { recursive: true });
    }

    /** Vide la racine (le dossier reste, son contenu part). Pour la suppression du projet. */
    async purgerRacine(): Promise<void> {
        const entrees = await readdir(this.racine);
        for (const e of entrees) await rm(path.join(this.racine, e), { recursive: true, force: true });
    }

    /** Contenu brut d'un fichier, pour le téléchargement. */
    async brut(chemin: string): Promise<Buffer> {
        const a = await this.abs(chemin);
        const s = await stat(a);
        if (s.size > MAX_LECTURE_OCTETS) throw tropGros();
        return readFile(a);
    }
}
