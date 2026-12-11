/**
 * Surveillance récursive de la racine : événements add / change / remove, chemins relatifs à la racine.
 * Exclusions par défaut : node_modules, .next, .git (les dossiers entiers, pas seulement leur nom en feuille).
 */
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

import { assertNoEscape } from './paths.ts';

export type TypeEvenement = 'add' | 'change' | 'remove';
export interface EvenementFichier {
    type: TypeEvenement;
    paths: string[];
}

export const EXCLUSIONS_PAR_DEFAUT = ['node_modules', '.next', '.git'];

/** Fichier temporaire d'une écriture atomique du démon (fsops.ecrire) : jamais annoncé à l'éditeur. */
export const SUFFIXE_TEMPORAIRE = '.veridian-tmp';

export function estExclu(relatif: string, exclusions: string[]): boolean {
    const segments = relatif.split(path.sep).filter(Boolean);
    if (segments.at(-1)?.endsWith(SUFFIXE_TEMPORAIRE)) return true;
    return segments.some((s) => exclusions.includes(s));
}

export class SurveillanceFichiers {
    private watcher: FSWatcher | null = null;
    private connus = new Set<string>();
    private minuteries = new Map<string, NodeJS.Timeout>();
    private arret = false;

    private readonly racine: string;
    private readonly exclusions: string[];
    private readonly surEvenement: (e: EvenementFichier) => void;
    private readonly delaiMs: number;
    private readonly maxEntrees: number;

    constructor(
        racine: string,
        exclusions: string[] = EXCLUSIONS_PAR_DEFAUT,
        surEvenement: (e: EvenementFichier) => void,
        delaiMs = 30,
        maxEntrees = 100_000,
    ) {
        this.racine = racine;
        this.exclusions = exclusions;
        this.surEvenement = surEvenement;
        this.delaiMs = delaiMs;
        this.maxEntrees = maxEntrees;
    }

    /** Balayage initial (hors exclusions) pour distinguer un ajout d'une modification. Borné : arbre trop grand = refus. */
    private async balayer(dossier: string): Promise<void> {
        const entrees = await readdir(dossier, { withFileTypes: true }).catch(() => []);
        for (const e of entrees) {
            // un lien symbolique n'est jamais suivi ni signalé : il pourrait pointer hors du projet
            if (e.isSymbolicLink()) continue;
            const abs = path.join(dossier, e.name);
            const rel = path.relative(this.racine, abs);
            if (estExclu(rel, this.exclusions)) continue;
            this.connus.add(rel);
            if (this.connus.size > this.maxEntrees) throw Object.assign(new Error('arbre_trop_grand'), { code: 'arbre_trop_grand' });
            if (e.isDirectory()) await this.balayer(abs);
            if (this.arret) return;
        }
    }

    async demarrer(): Promise<void> {
        await this.balayer(this.racine);
        // arrêté pendant le balayage : on ne crée aucun watcher (sinon il resterait ouvert sans propriétaire)
        if (this.arret) return;
        const w = watch(this.racine, { recursive: true, persistent: true }, (_type, nom) => {
            if (!nom || this.arret) return;
            const rel = String(nom);
            if (estExclu(rel, this.exclusions)) return;
            // regroupe les rafales (une écriture = plusieurs événements inotify)
            const prec = this.minuteries.get(rel);
            if (prec) clearTimeout(prec);
            this.minuteries.set(
                rel,
                setTimeout(() => {
                    this.minuteries.delete(rel);
                    void this.traiter(rel);
                }, this.delaiMs),
            );
        });
        // erreur du watcher (limite inotify, dossier disparu) : arrêt propre, jamais une exception non gérée
        w.on('error', () => void this.arreter());
        this.watcher = w;
    }

    private async traiter(rel: string): Promise<void> {
        const abs = path.join(this.racine, rel);
        // un chemin qui passe par un lien vers l'extérieur n'est jamais signalé
        try {
            await assertNoEscape(this.racine, abs);
        } catch {
            return;
        }
        const existe = existsSync(abs);
        if (!existe) {
            if (this.connus.delete(rel)) this.surEvenement({ type: 'remove', paths: [rel] });
            return;
        }
        const s = await lstat(abs).catch(() => null);
        if (!s || s.isSymbolicLink()) return;
        if (s.isDirectory()) {
            if (!this.connus.has(rel)) {
                this.connus.add(rel);
                this.surEvenement({ type: 'add', paths: [rel] });
            }
            return;
        }
        if (this.connus.has(rel)) {
            this.surEvenement({ type: 'change', paths: [rel] });
        } else {
            this.connus.add(rel);
            this.surEvenement({ type: 'add', paths: [rel] });
        }
    }

    async arreter(): Promise<void> {
        this.arret = true;
        this.watcher?.close();
        this.watcher = null;
        for (const t of this.minuteries.values()) clearTimeout(t);
        this.minuteries.clear();
    }
}
