/**
 * Serveur du démon : HTTP (fichiers, exécution, git, tâches) et WebSocket (watch, terminaux, journal des tâches).
 * Chaque requête porte un jeton court (Authorization: Bearer, ou ?token= pour le WebSocket du navigateur) signé pour ce projet.
 *
 * Règles de sécurité (testées dans test/securite.test.ts) :
 *  - aucune commande construite à partir d'une entrée : tout passe en argv, sans shell ; la commande de la tâche dev est fixe ;
 *  - les verbes destructeurs (/fermer, /purger, fs/delete) exigent un en-tête X-Nonce unique par jeton (anti-rejeu) ;
 *  - bornes : taille de fichier, taille des messages WebSocket, débit, nombre de connexions et de terminaux.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { WebSocketServer, type WebSocket } from 'ws';

import { Constructeur, ErreurConstruction } from './construire.ts';
import * as git from './git.ts';
import { Fichiers, MAX_ECRITURE_OCTETS } from './fsops.ts';
import { PathError } from './paths.ts';
import { GestionnaireTaches, verifierArgv } from './tasks.ts';
import { GestionnaireTerminaux, MAX_TERMINAUX } from './terminals.ts';
import { verifyToken } from './token.ts';
import { type EvenementFichier, SurveillanceFichiers } from './watch.ts';

export const VERSION_DEMON = '1';
const CORPS_MAX = MAX_ECRITURE_OCTETS + 1024 * 1024;
const SORTIE_MAX = 2 * 1024 * 1024;
export const WS_MESSAGE_MAX = 1024 * 1024;
export const WS_MESSAGES_PAR_SECONDE = 200;
export const WS_CONNEXIONS_MAX = 8;
/** exécutions /v1/exec simultanées : au-delà, 429 (un déluge de processus ne doit pas saturer le conteneur) */
export const EXEC_SIMULTANEES_MAX = 4;

export interface ConfigDemon {
    projectId: string;
    /** clé dérivée du projet (jamais le secret maître) */
    cle: string;
    racine: string;
    taches: { nom: string; argv: string[] }[];
    /** tâches lancées dès la création du démon (ATELIER_AUTOSTART : `dev`) */
    autostart?: string[];
    env?: NodeJS.ProcessEnv;
    /** sortie du processus après /fermer ou /purger (process.exit par défaut ; injectée par les tests) */
    sortie?: (code: number) => void;
    /**
     * Origines du navigateur autorisées (CORS) : l'éditeur Builder appelle le démon depuis son propre domaine, avec
     * l'en-tête Authorization (donc un preflight). Sans elles, aucune réponse lisible par le navigateur.
     */
    origines?: string[];
}

export interface Demon {
    server: Server;
    dernierAppel: () => number;
    socketsOuverts: () => number;
    fermer: () => Promise<void>;
}

class ErreurHttp extends Error {
    readonly statut: number;
    readonly code: string;
    constructor(statut: number, code: string) {
        super(code);
        this.statut = statut;
        this.code = code;
    }
}

async function lireCorps(req: IncomingMessage): Promise<unknown> {
    let taille = 0;
    const morceaux: Buffer[] = [];
    for await (const m of req) {
        const b = m as Buffer;
        taille += b.length;
        if (taille > CORPS_MAX) throw new ErreurHttp(413, 'corps_trop_grand');
        morceaux.push(b);
    }
    if (morceaux.length === 0) return {};
    try {
        return JSON.parse(Buffer.concat(morceaux).toString('utf8'));
    } catch {
        throw new ErreurHttp(400, 'json_invalide');
    }
}

function envoyer(res: ServerResponse, statut: number, corps: unknown): void {
    const texte = JSON.stringify(corps);
    res.writeHead(statut, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(texte) });
    res.end(texte);
}

function jetonDe(req: IncomingMessage, url: URL): string | null {
    const h = req.headers.authorization;
    if (h?.startsWith('Bearer ')) return h.slice(7);
    return url.searchParams.get('token');
}

/** Exécution SANS shell : argv seulement. Le répertoire est fixe (racine du projet), l'environnement aussi. */
function executer(
    cwd: string,
    argv: string[],
    env: NodeJS.ProcessEnv,
    delaiMs: number,
): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }> {
    return new Promise((resolve) => {
        const [exe, ...args] = argv as [string, ...string[]];
        const p = spawn(exe, args, { cwd, env, shell: false, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        let expire = false;
        p.stdout.on('data', (b: Buffer) => {
            if (out.length < SORTIE_MAX) out += b.toString('utf8');
        });
        p.stderr.on('data', (b: Buffer) => {
            if (err.length < SORTIE_MAX) err += b.toString('utf8');
        });
        const minuterie = setTimeout(() => {
            expire = true;
            try {
                process.kill(-p.pid!, 'SIGKILL');
            } catch {
                /* déjà fini */
            }
        }, delaiMs);
        p.on('error', (e) => {
            clearTimeout(minuterie);
            resolve({ exitCode: null, stdout: out, stderr: String(e.message), timedOut: false });
        });
        p.on('close', (code) => {
            clearTimeout(minuterie);
            resolve({ exitCode: code, stdout: out, stderr: err, timedOut: expire });
        });
    });
}

/** Le client envoie un argv (tableau de chaînes). Une chaîne seule est refusée : pas de découpage, pas de shell. */
export function argvDeRequete(v: unknown): string[] | null {
    if (!Array.isArray(v)) return null;
    return verifierArgv(v) ? (v as string[]) : null;
}

export function creerDemon(cfg: ConfigDemon): Demon {
    const env: NodeJS.ProcessEnv = {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: cfg.racine,
        CI: '1',
        NODE_ENV: 'development',
        // Next.js n'envoie plus de télémétrie vers l'extérieur (le relais refusait ces appels : 30/11, mesure infra).
        NEXT_TELEMETRY_DISABLED: '1',
        // Cache npm HORS du projet : HOME est la racine du projet, le cache (.npm, des milliers de fichiers) y atterrissait
        // et l'éditeur le synchronisait (30/11, atelier-11).
        npm_config_cache: path.join(tmpdir(), 'atelier-npm-cache'),
    };
    const fichiers = new Fichiers(cfg.racine);
    const terminaux = new GestionnaireTerminaux(cfg.racine);
    const taches = new GestionnaireTaches(cfg.racine, env, cfg.taches);
    const constructeur = new Constructeur(cfg.racine, executer, env);
    for (const nom of cfg.autostart ?? []) taches.get(nom)?.demarrer();
    const sortie = cfg.sortie ?? ((code: number) => process.exit(code));
    const demon: { fermer: () => Promise<void> } = { fermer: async () => {} };
    let dernier = Date.now();
    let sockets = 0;
    let execEnCours = 0;
    const toucher = () => {
        dernier = Date.now();
    };
    // registre des nonces : repart vide à chaque démarrage, d'où la règle sur iat ci-dessous
    const demarrage = Date.now();

    // nonces déjà consommés, par valeur, jusqu'à l'expiration du jeton qui les a portés
    const nonces = new Map<string, number>();
    type Identite = { exp: number; iat?: number };
    const consommerNonce = (nonce: string | undefined, id: Identite): void => {
        if (!nonce || nonce.length < 16 || nonce.length > 128) throw new ErreurHttp(400, 'nonce_absent');
        // jeton émis avant le démarrage de CE démon : refusé. Le registre ayant été vidé au démarrage,
        // un tel jeton rejouerait une destruction déjà faite (ou une purge qui a suivi).
        if (typeof id.iat !== 'number' || id.iat < Math.floor(demarrage / 1000)) throw new ErreurHttp(401, 'jeton_anterieur');
        const maintenant = Date.now();
        for (const [k, jusque] of nonces) if (jusque <= maintenant) nonces.delete(k);
        if (nonces.has(nonce)) throw new ErreurHttp(409, 'nonce_rejoue');
        nonces.set(nonce, id.exp * 1000);
    };

    const surveillances = new Set<SurveillanceFichiers>();

    const verifier = (req: IncomingMessage, url: URL): Identite => {
        const jeton = jetonDe(req, url);
        if (!jeton) throw new ErreurHttp(401, 'jeton_absent');
        const r = verifyToken(cfg.cle, cfg.projectId, jeton);
        if (!r.ok) throw new ErreurHttp(401, `jeton_${r.reason}`);
        return { exp: r.payload.exp, iat: r.payload.iat };
    };

    const routeFichier = async (op: string, corps: Record<string, unknown>, url: URL, req: IncomingMessage, res: ServerResponse, id: Identite) => {
        if (req.method === 'GET' && op === 'download') {
            const buf = await fichiers.brut(String(url.searchParams.get('path') ?? ''));
            res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': buf.length });
            res.end(buf);
            return;
        }
        const p = String(corps.path ?? '');
        switch (op) {
            case 'read':
                return envoyer(res, 200, await fichiers.lire(p, corps.encoding === 'base64' ? 'base64' : 'utf8'));
            case 'write':
                await fichiers.ecrire(p, String(corps.content ?? ''), corps.encoding === 'base64' ? 'base64' : 'utf8', corps.overwrite !== false);
                return envoyer(res, 200, { success: true });
            case 'stat':
                return envoyer(res, 200, await fichiers.statistiques(p));
            case 'list':
                return envoyer(res, 200, await fichiers.lister(p));
            case 'rename':
                await fichiers.renommer(String(corps.oldPath), String(corps.newPath));
                return envoyer(res, 200, {});
            case 'delete':
                consommerNonce(req.headers['x-nonce'] as string | undefined, id);
                await fichiers.supprimer(p, corps.recursive === true);
                return envoyer(res, 200, {});
            case 'copy':
                await fichiers.copier(String(corps.sourcePath), String(corps.targetPath), corps.recursive !== false, corps.overwrite !== false);
                return envoyer(res, 200, {});
            case 'mkdir':
                await fichiers.creerDossier(p);
                return envoyer(res, 200, {});
            default:
                throw new ErreurHttp(404, 'operation_inconnue');
        }
    };

    const gerer = async (req: IncomingMessage, res: ServerResponse) => {
        const url = new URL(req.url ?? '/', 'http://d');
        // /health n'est PAS une activité : la sonde de Nomad l'appelle toutes les 15 s, et le 30/11 aucun atelier ne
        // s'arrêtait jamais sur inactivité (réservations gardées indéfiniment sur le nœud).
        if (req.method === 'GET' && url.pathname === '/health') {
            return envoyer(res, 200, { ok: true, version: VERSION_DEMON, projet: cfg.projectId, taches: taches.listeNoms() });
        }
        toucher();
        const id = verifier(req, url);
        const corps = req.method === 'POST' ? ((await lireCorps(req)) as Record<string, unknown>) : {};

        const m = /^\/v1\/fs\/([a-z]+)$/.exec(url.pathname);
        if (m) return routeFichier(m[1]!, corps, url, req, res, id);
        if (req.method === 'GET' && url.pathname === '/v1/fs/download') return routeFichier('download', {}, url, req, res, id);

        // mise en veille : nonce obligatoire, sortie 0 après réponse
        if (req.method === 'POST' && url.pathname === '/v1/fermer') {
            consommerNonce(req.headers['x-nonce'] as string | undefined, id);
            envoyer(res, 200, { closing: true });
            setTimeout(() => void demon.fermer().finally(() => sortie(0)), 100);
            return;
        }
        // suppression du projet : nonce obligatoire, purge limitée à la racine, sortie 0
        if (req.method === 'POST' && url.pathname === '/v1/purger') {
            consommerNonce(req.headers['x-nonce'] as string | undefined, id);
            await fichiers.purgerRacine();
            envoyer(res, 200, { purged: true });
            setTimeout(() => void demon.fermer().finally(() => sortie(0)), 100);
            return;
        }
        if (req.method === 'POST' && url.pathname === '/v1/exec') {
            const argv = argvDeRequete(corps.argv);
            if (!argv) throw new ErreurHttp(400, 'argv_invalide');
            if (execEnCours >= EXEC_SIMULTANEES_MAX) throw new ErreurHttp(429, 'trop_d_executions');
            const delai = Math.min(Number(corps.timeoutMs) || 120_000, 600_000);
            execEnCours++;
            try {
                return envoyer(res, 200, await executer(cfg.racine, argv, env, delai));
            } finally {
                execEnCours--;
            }
        }
        // publication : construction statique dans une copie, puis archive de out/ (voir construire.ts)
        if (req.method === 'POST' && url.pathname === '/v1/construire') {
            try {
                return envoyer(res, 200, await constructeur.construire());
            } catch (e) {
                if (e instanceof ErreurConstruction) return envoyer(res, e.statut, { error: e.code, journaux: e.message });
                throw e;
            }
        }
        if (req.method === 'GET' && url.pathname === '/v1/export') {
            const sortie = constructeur.sortie;
            if (!sortie) throw new ErreurHttp(404, 'aucune_construction');
            const tar = spawn('tar', ['-czf', '-', '-C', sortie, '.'], { stdio: ['ignore', 'pipe', 'ignore'] });
            res.writeHead(200, { 'Content-Type': 'application/gzip' });
            tar.stdout.pipe(res);
            tar.on('error', () => res.destroy());
            return;
        }
        if (req.method === 'POST' && url.pathname === '/v1/git/status') {
            if (!existsSync(path.join(cfg.racine, '.git'))) return envoyer(res, 200, { changedFiles: [] });
            const r = await executer(cfg.racine, ['git', 'status', '--porcelain'], env, 60_000);
            const changedFiles = r.stdout
                .split('\n')
                .filter(Boolean)
                .map((l) => l.slice(3));
            return envoyer(res, 200, { changedFiles });
        }
        // historique du tour : commit, liste, fichiers modifiés, annulation par revert (argv fixe, voir git.ts)
        const g = /^\/v1\/git\/(commit|historique|fichiers|restaurer)$/.exec(url.pathname);
        if (req.method === 'POST' && g) {
            const op = g[1];
            const r =
                op === 'commit'
                    ? await git.commit(cfg.racine, env, corps)
                    : op === 'historique'
                      ? await git.historique(cfg.racine, env)
                      : op === 'fichiers'
                        ? await git.fichiers(cfg.racine, env, corps)
                        : await git.restaurer(cfg.racine, env, corps);
            return envoyer(res, r.statut, r.corps);
        }
        const t = /^\/v1\/tasks\/([^/]+)\/(start|restart|stop)$/.exec(url.pathname);
        if (req.method === 'POST' && t) {
            const tache = taches.get(decodeURIComponent(t[1]!));
            if (!tache) throw new ErreurHttp(404, 'tache_inconnue');
            if (t[2] === 'start') tache.demarrer();
            if (t[2] === 'restart') await tache.relancer();
            if (t[2] === 'stop') await tache.arreter();
            return envoyer(res, 200, { running: tache.enCours });
        }
        throw new ErreurHttp(404, 'introuvable');
    };

    const origines = new Set(cfg.origines ?? []);
    const http = createServer((req, res) => {
        // CORS : seulement les origines configurées, sur toutes les réponses (erreurs comprises : un 401 doit rester
        // lisible par le navigateur, pas devenir un « échec CORS »). Pas de cookies : le jeton suffit.
        const origine = typeof req.headers.origin === 'string' ? req.headers.origin : '';
        const autorisee = origine !== '' && origines.has(origine);
        if (autorisee) {
            res.setHeader('Access-Control-Allow-Origin', origine);
            res.setHeader('Vary', 'Origin');
        }
        if (req.method === 'OPTIONS') {
            res.writeHead(autorisee ? 204 : 403, autorisee ? {
                'Access-Control-Allow-Methods': 'GET, POST',
                'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Nonce',
                'Access-Control-Max-Age': '600',
            } : {});
            return res.end();
        }
        gerer(req, res).catch((e: unknown) => {
            if (res.headersSent) return res.end();
            if (e instanceof ErreurHttp) {
                const statut = e.code === 'corps_trop_grand' ? 413 : e.statut;
                return envoyer(res, statut, { error: e.code });
            }
            if (e instanceof PathError) return envoyer(res, 403, { error: e.code, message: e.message });
            const code = (e as NodeJS.ErrnoException)?.code;
            if (code === 'ENOENT') return envoyer(res, 404, { error: 'introuvable' });
            if (code === 'EEXIST') return envoyer(res, 409, { error: 'existe_deja' });
            if (code === 'EFBIG') return envoyer(res, 413, { error: 'fichier_trop_grand' });
            return envoyer(res, 500, { error: 'interne' });
        });
    });

    // WebSocket : /v1/ws?token=...
    const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MESSAGE_MAX });
    http.on('upgrade', (req, socket, head) => {
        const url = new URL(req.url ?? '/', 'http://d');
        if (url.pathname !== '/v1/ws') return socket.destroy();
        const jeton = jetonDe(req, url);
        const r = jeton ? verifyToken(cfg.cle, cfg.projectId, jeton) : { ok: false as const, reason: 'absent' };
        if (!r.ok) {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            return socket.destroy();
        }
        if (sockets >= WS_CONNEXIONS_MAX) {
            socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
            return socket.destroy();
        }
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
    });

    wss.on('connection', (ws: WebSocket) => {
        sockets++;
        toucher();
        const liberations: (() => void)[] = [];
        const envoi = (obj: unknown) => {
            if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
        };
        const surv = { watcher: null as SurveillanceFichiers | null };
        // terminaux ouverts par CETTE connexion : fermés avec elle (pas de PTY orphelin)
        const mesTerminaux: string[] = [];
        const ferme = async () => {
            for (const id of mesTerminaux.splice(0)) terminaux.vue(id)?.tuer();
            for (const l of liberations.splice(0)) l();
            if (surv.watcher) {
                surveillances.delete(surv.watcher);
                await surv.watcher.arreter();
            }
        };
        const battement = setInterval(toucher, 20_000);
        // débit : fenêtre d'une seconde, au-delà la connexion est fermée (1008 : violation de politique)
        let fenetre = Date.now();
        let nombre = 0;
        // une erreur de réception (message trop gros, trame invalide) ferme la connexion, jamais le démon
        ws.on('error', () => {
            ws.terminate();
        });
        ws.on('close', () => {
            sockets--;
            clearInterval(battement);
            void ferme();
        });
        ws.on('message', (data) => {
            toucher();
            const maintenant = Date.now();
            if (maintenant - fenetre >= 1000) {
                fenetre = maintenant;
                nombre = 0;
            }
            nombre++;
            if (nombre > WS_MESSAGES_PAR_SECONDE) {
                ws.close(1008, 'debit_depasse');
                return;
            }
            let msg: { type?: string; [k: string]: unknown };
            try {
                msg = JSON.parse(data.toString());
            } catch {
                return envoi({ type: 'error', error: 'json_invalide' });
            }
            void (async () => {
                try {
                    switch (msg.type) {
                        case 'watch.start': {
                            if (surv.watcher) {
                                surveillances.delete(surv.watcher);
                                await surv.watcher.arreter();
                            }
                            // exclusions : fixes côté serveur, le client ne peut qu'en ajouter
                            const excl = ['node_modules', '.next', '.git'];
                            const s = new SurveillanceFichiers(cfg.racine, excl, (e: EvenementFichier) =>
                                envoi({ type: 'watch.event', evt: e.type, paths: e.paths }),
                            );
                            surv.watcher = s;
                            surveillances.add(s);
                            await s.demarrer();
                            return envoi({ type: 'watch.ready' });
                        }
                        case 'term.open': {
                            const t = terminaux.ouvrir(Number(msg.cols) || 80, Number(msg.rows) || 24);
                            const libUnsub = t.abonner((d) => envoi({ type: 'term.output', id: t.id, data: d }));
                            liberations.push(libUnsub);
                            mesTerminaux.push(t.id);
                            return envoi({ type: 'term.opened', id: t.id });
                        }
                        case 'term.input': {
                            const data = String(msg.data ?? '');
                            if (data.length > 64 * 1024) return envoi({ type: 'error', error: 'entree_trop_grande' });
                            terminaux.vue(String(msg.id))?.ecrire(data);
                            return;
                        }
                        case 'term.resize': {
                            terminaux.vue(String(msg.id))?.redimensionner(Number(msg.cols), Number(msg.rows));
                            return;
                        }
                        case 'term.kill': {
                            terminaux.vue(String(msg.id))?.tuer();
                            return;
                        }
                        case 'task.logs': {
                            const tache = taches.get(String(msg.name));
                            if (!tache) return envoi({ type: 'error', error: 'tache_inconnue' });
                            envoi({ type: 'task.log', name: tache.nom, data: tache.journal, snapshot: true });
                            const off = tache.abonner((d) => envoi({ type: 'task.log', name: tache.nom, data: d }));
                            liberations.push(off);
                            return;
                        }
                        default:
                            return envoi({ type: 'error', error: 'type_inconnu' });
                    }
                } catch (e) {
                    const connu = e instanceof Error && (e.message === 'trop_de_terminaux' || e.message === 'arbre_trop_grand');
                    envoi({ type: 'error', error: connu ? (e as Error).message : 'erreur' });
                }
            })();
        });
        envoi({ type: 'hello', version: VERSION_DEMON, projet: cfg.projectId, terminauxMax: MAX_TERMINAUX });
    });

    const fermer = async () => {
        terminaux.tuerTout();
        await taches.arreterTout();
        for (const s of surveillances) await s.arreter();
        wss.close();
        await new Promise<void>((resolve) => http.close(() => resolve()));
    };
    demon.fermer = fermer;
    return {
        server: http,
        dernierAppel: () => dernier,
        socketsOuverts: () => sockets,
        fermer,
    };
}
