/**
 * Tâches de longue durée (la tâche `dev` : le serveur de développement). Démarrage, relance, arrêt, journal en flux.
 * Commande FIXE en argv (jamais de shell, jamais d'entrée client). Le processus tourne dans son propre groupe,
 * pour qu'une relance tue aussi ses enfants.
 */
import { spawn, type ChildProcess } from 'node:child_process';

const TAMPON_MAX = 200_000;

export interface DefinitionTache {
    nom: string;
    /** argv : premier élément = exécutable, le reste = arguments. Aucun passage par un shell. */
    argv: string[];
}

export function verifierArgv(argv: unknown): argv is string[] {
    return (
        Array.isArray(argv) &&
        argv.length > 0 &&
        argv.every((a) => typeof a === 'string' && a.length > 0 && !a.includes('\0')) &&
        !(argv[0] as string).includes(' ')
    );
}

export class TacheLongue {
    private proc: ChildProcess | null = null;
    private sortie = '';
    private abonnes = new Set<(d: string) => void>();
    private arretVolontaire = false;

    readonly def: DefinitionTache;
    private readonly cwd: string;
    private readonly env: NodeJS.ProcessEnv;
    private readonly journaliser: (ligne: Record<string, unknown>) => void;

    constructor(
        def: DefinitionTache,
        cwd: string,
        env: NodeJS.ProcessEnv,
        journaliser: (ligne: Record<string, unknown>) => void = (l) => console.log(JSON.stringify(l)),
    ) {
        this.def = def;
        this.cwd = cwd;
        this.env = env;
        this.journaliser = journaliser;
        if (!verifierArgv(def.argv)) throw new Error(`argv invalide pour ${def.nom}`);
    }

    get nom(): string {
        return this.def.nom;
    }

    get enCours(): boolean {
        return this.proc !== null && this.proc.exitCode === null && this.proc.signalCode === null;
    }

    get journal(): string {
        return this.sortie;
    }

    abonner(cb: (d: string) => void): () => void {
        this.abonnes.add(cb);
        return () => this.abonnes.delete(cb);
    }

    /** une ligne JSON sur stdout : démarrage et arrêt de la tâche ; sur arrêt non volontaire, les 20 dernières lignes */
    private evenement(etat: 'demarree' | 'arretee', code: number | string | null, lignes?: string[]): void {
        this.journaliser({
            tag: 'atelier',
            evenement: 'tache',
            nom: this.def.nom,
            etat,
            code,
            ...(lignes ? { lignes } : {}),
        });
    }

    private emettre(d: string): void {
        this.sortie = (this.sortie + d).slice(-TAMPON_MAX);
        for (const cb of this.abonnes) cb(d);
    }

    demarrer(): void {
        if (this.enCours) return;
        this.arretVolontaire = false;
        const [exe, ...args] = this.def.argv as [string, ...string[]];
        const p = spawn(exe, args, {
            cwd: this.cwd,
            env: this.env,
            shell: false,
            detached: true,
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        this.proc = p;
        this.evenement('demarree', null);
        p.stdout?.on('data', (b: Buffer) => this.emettre(b.toString('utf8')));
        p.stderr?.on('data', (b: Buffer) => this.emettre(b.toString('utf8')));
        p.on('error', (e) => this.emettre(`\n[${this.def.nom}] échec au lancement : ${e.message}\n`));
        p.on('exit', (code, signal) => {
            if (!this.arretVolontaire) {
                this.emettre(`\n[${this.def.nom}] arrêté (code ${code ?? '-'}, signal ${signal ?? '-'})\n`);
                this.evenement('arretee', code ?? signal, this.sortie.split('\n').slice(-20));
            } else {
                this.evenement('arretee', code ?? signal);
            }
        });
    }

    private async tuerGroupe(): Promise<void> {
        const p = this.proc;
        if (!p || p.pid === undefined || p.exitCode !== null || p.signalCode !== null) return;
        this.arretVolontaire = true;
        await new Promise<void>((resolve) => {
            const minuterie = setTimeout(() => {
                try {
                    process.kill(-p.pid!, 'SIGKILL');
                } catch {
                    /* déjà mort */
                }
                resolve();
            }, 3000);
            p.once('exit', () => {
                clearTimeout(minuterie);
                resolve();
            });
            try {
                process.kill(-p.pid!, 'SIGTERM');
            } catch {
                clearTimeout(minuterie);
                resolve();
            }
        });
    }

    async arreter(): Promise<void> {
        await this.tuerGroupe();
    }

    async relancer(): Promise<void> {
        await this.tuerGroupe();
        this.demarrer();
    }
}

/** Ensemble des tâches du projet, indexées par nom. */
export class GestionnaireTaches {
    private taches = new Map<string, TacheLongue>();

    constructor(cwd: string, env: NodeJS.ProcessEnv, defs: DefinitionTache[]) {
        for (const d of defs) this.taches.set(d.nom, new TacheLongue(d, cwd, env));
    }

    get(nom: string): TacheLongue | undefined {
        return this.taches.get(nom);
    }

    listeNoms(): string[] {
        return [...this.taches.keys()];
    }

    async arreterTout(): Promise<void> {
        await Promise.all([...this.taches.values()].map((t) => t.arreter()));
    }
}
