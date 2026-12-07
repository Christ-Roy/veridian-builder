import { DELAI_CONSTRUCTION_MS, MAX_OCTETS_ARCHIVE } from './limites';
import { cleDuProjet, signerJeton } from './jeton';

export interface ResultatConstruction {
    /** tar.gz du dossier `out/` produit par l'export statique Next */
    archive: Buffer;
    /** journal de construction, pour l'éditeur (jamais d'adresse interne dedans) */
    journaux: string;
}

/** Construit le site d'un projet et rend l'archive de son dossier `out/`. */
export interface Constructeur {
    construire(projetId: string): Promise<ResultatConstruction>;
}

export class ErreurConstruction extends Error {
    constructor(readonly code: string, message: string) {
        super(message);
        this.name = 'ErreurConstruction';
    }
}

/** Constructeur de test : rend toujours la même archive, sans démon. Jamais branché hors des tests. */
export class ConstructeurDeTest implements Constructeur {
    constructor(
        private readonly archive: Buffer,
        private readonly journaux: string = 'construction de test',
    ) {}

    async construire(): Promise<ResultatConstruction> {
        return { archive: this.archive, journaux: this.journaux };
    }
}

export interface DemonAtelier {
    /** base du démon de l'atelier, sans slash final */
    url: string;
    /** clé de l'atelier (jamais le secret maître) */
    cle: string;
    /**
     * Identifiant de l'atelier, celui que le démon attend dans le jeton. C'est l'atelier de la branche par défaut,
     * PAS l'identifiant du projet Builder : le 07/12, la publication appelait a-<projet> (aucun démon, 503).
     */
    atelier: string;
}

export type ResolveurDemon = (projetId: string) => Promise<DemonAtelier>;

type Recuperer = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Construction dans l'atelier du projet, par son démon :
 *   POST /v1/construire  -> lance le build Next statique, produit out/, renvoie { journaux }
 *   GET  /v1/export      -> renvoie out/ en tar.gz (corps binaire)
 * Les deux appels portent un jeton court signé pour ce projet, comme les autres appels au démon.
 */
export class ConstructeurAtelier implements Constructeur {
    constructor(
        private readonly resoudre: ResolveurDemon,
        private readonly recuperer: Recuperer = (url, init) => fetch(url, init),
        private readonly delaiMs: number = DELAI_CONSTRUCTION_MS,
    ) {}

    async construire(projetId: string): Promise<ResultatConstruction> {
        const { url, cle, atelier } = await this.resoudre(projetId);
        const base = url.replace(/\/+$/, '');
        const auth = { Authorization: `Bearer ${signerJeton(cle, atelier, 300)}` };

        const build = await this.recuperer(`${base}/v1/construire`, {
            method: 'POST',
            headers: { ...auth, 'Content-Type': 'application/json' },
            body: JSON.stringify({ dossier: 'out' }),
            signal: AbortSignal.timeout(this.delaiMs),
        });
        if (!build.ok) {
            throw new ErreurConstruction('construction_echouee', `construction refusée (${build.status})`);
        }
        const corpsBuild = (await build.json().catch(() => ({}))) as { journaux?: unknown };
        const journaux = typeof corpsBuild.journaux === 'string' ? corpsBuild.journaux : '';

        const exp = await this.recuperer(`${base}/v1/export`, {
            method: 'GET',
            headers: auth,
            signal: AbortSignal.timeout(this.delaiMs),
        });
        if (!exp.ok) {
            throw new ErreurConstruction('export_echoue', `export refusé (${exp.status})`);
        }
        const taille = Number(exp.headers.get('content-length') ?? '0');
        if (taille > MAX_OCTETS_ARCHIVE) {
            throw new ErreurConstruction('archive_trop_grosse', 'archive trop grosse');
        }
        const archive = Buffer.from(await exp.arrayBuffer());
        if (archive.length > MAX_OCTETS_ARCHIVE) {
            throw new ErreurConstruction('archive_trop_grosse', 'archive trop grosse');
        }
        return { archive, journaux };
    }
}

/**
 * Résolveur par variables d'environnement : ATELIER_SECRET (secret maître) et ATELIER_DEMON_URL_MODELE, où
 * `{projet}` est remplacé par l'identifiant de l'ATELIER du projet, rendu par `atelierDe` (branche par défaut, voir
 * server/atelier/rattachement.ts). Le secret ne sort pas de ce module.
 */
export function resolveurDemonDepuisEnv(
    atelierDe: (projetId: string) => Promise<string | null>,
    env: NodeJS.ProcessEnv = process.env,
): ResolveurDemon {
    return async (projetId: string) => {
        const secret = env.ATELIER_SECRET;
        const modele = env.ATELIER_DEMON_URL_MODELE;
        if (!secret || !modele) {
            throw new ErreurConstruction('atelier_non_configure', 'ATELIER_SECRET ou ATELIER_DEMON_URL_MODELE absent');
        }
        const atelier = await atelierDe(projetId);
        if (!atelier) throw new ErreurConstruction('atelier_absent', "ce projet n'a pas encore d'atelier : ouvrez-le dans l'éditeur");
        return { url: modele.replaceAll('{projet}', encodeURIComponent(atelier)), cle: cleDuProjet(secret, atelier), atelier };
    };
}
