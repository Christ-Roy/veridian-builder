/**
 * Terminaux PTY (node-pty). Chaque terminal a un identifiant, une sortie diffusée à tous les abonnés et un tampon borné
 * pour qu'un reconnect récupère le début de la session.
 */
import { randomUUID } from 'node:crypto';

// @lydell/node-pty : même API que node-pty, binaires précompilés linux-x64 (aucun node-gyp à l'installation)
import * as pty from '@lydell/node-pty';

export const TAMPON_MAX = 200_000;
export const MAX_TERMINAUX = 4;

/** Dimensions bornées : un client ne peut pas demander un terminal géant ni négatif. */
export function dimensionsValides(cols: unknown, rows: unknown): { cols: number; rows: number } {
    const borne = (v: unknown, min: number, max: number, defaut: number) => {
        const n = Number(v);
        return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : defaut;
    };
    return { cols: borne(cols, 2, 500, 80), rows: borne(rows, 2, 200, 24) };
}

export interface Terminal {
    id: string;
    ecrire(donnees: string): void;
    redimensionner(cols: number, rows: number): void;
    tuer(): void;
    abonner(cb: (donnees: string) => void): () => void;
    tampon(): string;
}

export class GestionnaireTerminaux {
    private terminaux = new Map<string, { term: pty.IPty; sortie: string; abonnes: Set<(d: string) => void> }>();

    private readonly cwd: string;

    constructor(cwd: string) {
        this.cwd = cwd;
    }

    ouvrir(cols = 80, rows = 24, shell = process.env.SHELL || '/bin/sh'): Terminal {
        if (this.terminaux.size >= MAX_TERMINAUX) throw new Error('trop_de_terminaux');
        const id = randomUUID();
        const d = dimensionsValides(cols, rows);
        // le terminal est le shell volontaire de l'utilisateur : cwd et environnement sont FIXES côté serveur
        const term = pty.spawn(shell, [], {
            name: 'xterm-256color',
            cols: d.cols,
            rows: d.rows,
            cwd: this.cwd,
            env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: this.cwd, TERM: 'xterm-256color' } as Record<string, string>,
        });
        const entree = { term, sortie: '', abonnes: new Set<(d: string) => void>() };
        this.terminaux.set(id, entree);
        term.onData((d) => {
            entree.sortie = (entree.sortie + d).slice(-TAMPON_MAX);
            for (const cb of entree.abonnes) cb(d);
        });
        term.onExit(() => this.terminaux.delete(id));
        return this.vue(id)!;
    }

    vue(id: string): Terminal | undefined {
        const e = this.terminaux.get(id);
        if (!e) return undefined;
        return {
            id,
            ecrire: (d) => e.term.write(d),
            redimensionner: (c, r) => {
                const d = dimensionsValides(c, r);
                e.term.resize(d.cols, d.rows);
            },
            tuer: () => {
                e.term.kill();
                this.terminaux.delete(id);
            },
            abonner: (cb) => {
                e.abonnes.add(cb);
                return () => e.abonnes.delete(cb);
            },
            tampon: () => e.sortie,
        };
    }

    tuerTout(): void {
        for (const [id, e] of this.terminaux) {
            e.term.kill();
            this.terminaux.delete(id);
        }
    }

    get nombre(): number {
        return this.terminaux.size;
    }
}
