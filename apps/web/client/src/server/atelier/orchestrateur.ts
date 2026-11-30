/**
 * Orchestrateur de l'atelier : démarre, retrouve et arrête le bac à sable d'un projet en dispatchant le job paramétré
 * `builder-projet` (namespace `builder`) par la Task API. Un projet = un atelier vivant au plus.
 *
 * Sans configuration complète, aucune session n'existe : l'éditeur reste en « aperçu bientôt disponible ».
 */
import { cleDuProjet, signerJeton } from '../publication/jeton';

export const JOB_ATELIER = 'builder-projet';
/** Job de l'infra qui efface /opt/builder-ateliers/<projet> (meta `projet`, sans payload ; refuse si l'atelier vit). */
export const JOB_PURGE = 'builder-purge';
const PREFIXE_DISPATCH = `${JOB_ATELIER}/dispatch-`;
/** 15 min au plus : signerJeton plafonne aussi à DUREE_JETON_MAX_S. Le client renouvelle la session avant l'expiration. */
const DUREE_JETON_S = 900;
// Même forme que le relais (apps/relais/src/hote.mts) : un UUID en minuscules, colonne projects.id.
const PROJET_VALIDE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class AtelierIndisponible extends Error {
    readonly nom = 'AtelierIndisponible';
}
export class AtelierRefuse extends Error {
    readonly nom = 'AtelierRefuse';
}
export class ProjetInvalide extends Error {
    readonly nom = 'ProjetInvalide';
}

export interface ReponseNomad {
    statut: number;
    corps: unknown;
}

/** Transport vers la Task API. Lève AtelierIndisponible quand Nomad ne répond pas. */
export interface ClientNomad {
    requete(
        methode: 'GET' | 'POST' | 'DELETE',
        chemin: string,
        corps?: unknown,
    ): Promise<ReponseNomad>;
}

export interface ConfigOrchestrateur {
    /** secret maître : jamais transmis au job, seule sa dérivation par projet l'est */
    secretMaitre: string;
    /** adresse du démon, `{projet}` remplacé par l'identifiant du projet */
    modeleDemon: string;
    /** domaine de l'aperçu : p-<projet>.<domaine> */
    domaineApercu: string;
    /** espace de noms Nomad du job builder-projet */
    namespace: string;
}

export interface ConfigAtelier extends ConfigOrchestrateur {
    /** socket de la Task API */
    socket: string;
    /** jeton de tâche Nomad (identité de tâche) */
    jeton: string;
}

export interface SessionAtelier {
    agentUrl: string;
    apercuUrl: string;
    jeton: string;
    expiration: number;
}

type Env = Record<string, string | undefined>;

/** Configuration complète ou rien : sans l'une des variables, l'atelier est désactivé. */
export function configAtelierDepuisEnv(env: Env): ConfigAtelier | null {
    // Interrupteur : éteint par défaut, même configuré. Seul ATELIER_ACTIF=1 l'allume.
    if (env.ATELIER_ACTIF !== '1') return null;
    const {
        NOMAD_SECRETS_DIR,
        NOMAD_TOKEN,
        ATELIER_SECRET,
        ATELIER_DEMON_URL_MODELE,
        APERCU_DOMAINE,
    } = env;
    if (
        !NOMAD_SECRETS_DIR ||
        !NOMAD_TOKEN ||
        !ATELIER_SECRET ||
        !ATELIER_DEMON_URL_MODELE ||
        !APERCU_DOMAINE
    ) {
        return null;
    }
    return {
        socket: `${NOMAD_SECRETS_DIR.replace(/\/+$/, '')}/api.sock`,
        jeton: NOMAD_TOKEN,
        secretMaitre: ATELIER_SECRET,
        modeleDemon: ATELIER_DEMON_URL_MODELE,
        domaineApercu: APERCU_DOMAINE,
        namespace: env.ATELIER_NAMESPACE || 'builder',
    };
}

interface JobNomad {
    ID: string;
    Status: string;
}

export interface OptionsOrchestrateur {
    /** fetch vers le démon (arrêt par le démon) ; injecté par les tests */
    f?: typeof fetch;
    pause?: (ms: number) => Promise<void>;
    /** attente maximale de la mort de l'atelier avant la purge (défaut 90 s) */
    attenteArretMs?: number;
}

export class Orchestrateur {
    /** un démarrage à la fois par projet : deux clics ne dispatchent pas deux ateliers */
    private readonly verrous = new Map<string, Promise<unknown>>();
    private readonly f: typeof fetch;
    private readonly pause: (ms: number) => Promise<void>;
    private readonly attenteArretMs: number;

    constructor(
        private readonly config: ConfigOrchestrateur,
        private readonly nomad: ClientNomad,
        private readonly maintenant: () => number = Date.now,
        options: OptionsOrchestrateur = {},
    ) {
        this.f = options.f ?? fetch;
        this.pause = options.pause ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
        this.attenteArretMs = options.attenteArretMs ?? 90_000;
    }

    /** Démarre l'atelier du projet (ou réutilise le vivant) et rend la session. */
    async demarrer(projet: string): Promise<SessionAtelier> {
        verifierProjet(projet);
        return this.enSerie(projet, async () => {
            if (!(await this.trouver(projet))) {
                await this.dispatcher(projet);
            }
            return this.session(projet);
        });
    }

    /** Arrête l'atelier vivant du projet. Rend false s'il n'y en avait pas. */
    async arreter(projet: string): Promise<boolean> {
        verifierProjet(projet);
        return this.enSerie(projet, async () => {
            const vivant = await this.trouver(projet);
            if (!vivant) return false;
            const r = await this.appel(
                'DELETE',
                `/v1/job/${encodeURIComponent(vivant)}?purge=true`,
            );
            if (r.statut < 300 || r.statut === 404) return true;
            // Le jeton de l'app peut dispatcher, pas désinscrire un job (403 mesuré en prod le 30/11) : l'atelier est
            // arrêté par son démon (/v1/fermer, jeton signé du projet et nonce), le job batch se termine seul.
            if (r.statut === 403 && (await this.fermerParDemon(projet))) return true;
            throw erreurStatut(r.statut, 'arrêt');
        });
    }

    /** Arrêt demandé au démon du projet lui-même. true si le démon a accepté. */
    private async fermerParDemon(projet: string): Promise<boolean> {
        const s = this.session(projet);
        const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (o) =>
            o.toString(16).padStart(2, '0'),
        ).join('');
        try {
            const r = await this.f(`${s.agentUrl.replace(/\/+$/, '')}/v1/fermer`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${s.jeton}`,
                    'X-Nonce': nonce,
                    'Content-Type': 'application/json',
                },
                body: '{}',
                signal: AbortSignal.timeout(10_000),
            });
            return r.ok;
        } catch {
            return false;
        }
    }

    /**
     * Efface le dossier du projet sur le nœud : arrête d'abord l'atelier vivant (la purge refuse sinon), puis dispatche
     * `builder-purge`. Rejouable sans risque (« rien a effacer » si le dossier est absent). Rend l'identifiant dispatché.
     */
    async purger(projet: string): Promise<string> {
        verifierProjet(projet);
        await this.arreter(projet);
        // La purge refuse un atelier vivant : on attend que Nomad le voie mort (arrêt par le démon : quelques secondes).
        const debut = this.maintenant();
        while (await this.trouver(projet)) {
            if (this.maintenant() - debut >= this.attenteArretMs) {
                throw new AtelierIndisponible(
                    'atelier encore vivant après l arrêt : purge reportée',
                );
            }
            await this.pause(2000);
        }
        return this.enSerie(projet, async () => {
            const r = await this.appel('POST', `/v1/job/${JOB_PURGE}/dispatch`, {
                Meta: { projet },
            });
            if (r.statut >= 300) throw erreurStatut(r.statut, 'purge');
            const id = (r.corps as { DispatchedJobID?: unknown } | null)?.DispatchedJobID;
            return typeof id === 'string' ? id : '';
        });
    }

    /** Identifiant du job dispatché vivant pour ce projet, ou null. */
    async trouver(projet: string): Promise<string | null> {
        for await (const { id, atelier } of this.jobsVivants()) if (atelier === projet) return id;
        return null;
    }

    /** Ateliers allumés (job dispatché en attente ou en marche), tous comptes confondus : base du plafond par plan. */
    async vivants(): Promise<string[]> {
        const ateliers: string[] = [];
        for await (const { atelier } of this.jobsVivants()) ateliers.push(atelier);
        return ateliers;
    }

    private async *jobsVivants(): AsyncGenerator<{ id: string; atelier: string }> {
        const r = await this.appel(
            'GET',
            `/v1/jobs?prefix=${encodeURIComponent(PREFIXE_DISPATCH)}`,
        );
        if (r.statut !== 200) throw erreurStatut(r.statut, 'lecture des jobs');
        const jobs = (Array.isArray(r.corps) ? r.corps : []) as JobNomad[];
        for (const job of jobs) {
            if (job.Status !== 'pending' && job.Status !== 'running') continue;
            const d = await this.appel('GET', `/v1/job/${encodeURIComponent(job.ID)}`);
            if (d.statut !== 200) continue;
            const meta = (d.corps as { Meta?: Record<string, string> } | null)?.Meta;
            if (meta?.projet) yield { id: job.ID, atelier: meta.projet };
        }
    }

    session(projet: string): SessionAtelier {
        const maintenantMs = this.maintenant();
        const cle = cleDuProjet(this.config.secretMaitre, projet);
        return {
            agentUrl: this.config.modeleDemon.replaceAll('{projet}', projet),
            apercuUrl: `https://p-${projet}.${this.config.domaineApercu}`,
            jeton: signerJeton(cle, projet, DUREE_JETON_S, maintenantMs),
            expiration: maintenantMs + DUREE_JETON_S * 1000,
        };
    }

    private async dispatcher(projet: string): Promise<void> {
        const cle = cleDuProjet(this.config.secretMaitre, projet);
        const r = await this.appel('POST', `/v1/job/${JOB_ATELIER}/dispatch`, {
            Meta: { projet },
            Payload: Buffer.from(cle, 'utf8').toString('base64'),
        });
        if (r.statut >= 300) throw erreurStatut(r.statut, 'dispatch');
    }

    private appel(
        methode: 'GET' | 'POST' | 'DELETE',
        chemin: string,
        corps?: unknown,
    ): Promise<ReponseNomad> {
        const sep = chemin.includes('?') ? '&' : '?';
        const cheminNs = `${chemin}${sep}namespace=${encodeURIComponent(this.config.namespace)}`;
        return this.nomad.requete(methode, cheminNs, corps).catch((e: unknown) => {
            if (e instanceof AtelierIndisponible) throw e;
            throw new AtelierIndisponible(e instanceof Error ? e.message : String(e));
        });
    }

    private enSerie<T>(projet: string, tache: () => Promise<T>): Promise<T> {
        const precedent = this.verrous.get(projet) ?? Promise.resolve();
        const suivant = precedent.catch(() => undefined).then(tache);
        this.verrous.set(projet, suivant);
        return suivant;
    }
}

function verifierProjet(projet: string): void {
    if (!PROJET_VALIDE.test(projet)) throw new ProjetInvalide('identifiant de projet invalide');
}

function erreurStatut(statut: number, etape: string): Error {
    if (statut === 403) return new AtelierRefuse(`Nomad refuse ${etape} (403)`);
    return new AtelierIndisponible(`Nomad : ${etape} a répondu ${statut}`);
}
