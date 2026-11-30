/**
 * Fournisseur « atelier » : le navigateur parle directement au démon du projet (HTTP + WebSocket), par l'URL et le jeton
 * court que le serveur Builder renvoie à `sandbox.start`. Le serveur ne touche jamais aux fichiers.
 *
 * Le démon (apps/atelier) vérifie chaque requête par un jeton signé pour ce projet. À l'expiration, `reconnect()` redemande
 * une session au serveur via `getSession`.
 */
import {
    Provider,
    ProviderBackgroundCommand,
    ProviderFileWatcher,
    ProviderTask,
    ProviderTerminal,
    type CopyFileOutput,
    type CopyFilesInput,
    type CreateDirectoryInput,
    type CreateDirectoryOutput,
    type CreateProjectInput,
    type CreateProjectOutput,
    type CreateSessionInput,
    type CreateSessionOutput,
    type CreateTerminalInput,
    type CreateTerminalOutput,
    type DeleteFilesInput,
    type DeleteFilesOutput,
    type DownloadFilesInput,
    type DownloadFilesOutput,
    type GetTaskInput,
    type GetTaskOutput,
    type GitStatusInput,
    type GitStatusOutput,
    type InitializeInput,
    type InitializeOutput,
    type ListFilesInput,
    type ListFilesOutput,
    type ListProjectsInput,
    type ListProjectsOutput,
    type PauseProjectInput,
    type PauseProjectOutput,
    type ProviderTerminalShellSize,
    type ReadFileInput,
    type ReadFileOutput,
    type RenameFileInput,
    type RenameFileOutput,
    type SetupInput,
    type SetupOutput,
    type StatFileInput,
    type StatFileOutput,
    type StopProjectInput,
    type StopProjectOutput,
    type TerminalBackgroundCommandInput,
    type TerminalBackgroundCommandOutput,
    type TerminalCommandInput,
    type TerminalCommandOutput,
    type WatchEvent,
    type WatchFilesInput,
    type WatchFilesOutput,
    type WriteFileInput,
    type WriteFileOutput,
} from '../../types';

/** Ce que le serveur Builder renvoie pour une session (sandbox.start). */
export interface AtelierSession {
    /** base du démon, ex. https://a-<id>.<APERCU_DOMAINE> */
    agentUrl: string;
    /** base de l'aperçu, ex. https://p-<id>.<APERCU_DOMAINE> */
    apercuUrl: string;
    /** jeton court signé pour ce projet */
    jeton: string;
    /** expiration du jeton, en millisecondes Unix */
    expiration: number;
}

export interface AtelierProviderOptions {
    projectId?: string;
    /** appelé à l'ouverture et à chaque reconnect : redonne une session fraîche */
    getSession?: (projectId: string) => Promise<AtelierSession | null>;
    /** session déjà connue (ouverture immédiate sans passer par getSession) */
    session?: AtelierSession;
    /** attente maximale du démon à l'ouverture (défaut ATTENTE_PRET_MS) ; injectée par les tests */
    attentePretMs?: number;
    /** attentes entre deux sondes de /health (défaut DELAIS_PRET_MS) ; injectées par les tests */
    delaisPretMs?: number[];
}

export type AtelierCreateSessionOutput = CreateSessionOutput & AtelierSession;

const DELAI_RENOUVELLEMENT_MS = 60_000;
/**
 * Un atelier neuf met une à deux minutes à répondre (image, runtime isolé, copie du gabarit) ; avant, le relais rend 503.
 * Le 30/11, l'éditeur appelait le démon tout de suite : synchronisation en échec, préchargement jamais posé, éditeur voilé.
 */
const ATTENTE_PRET_MS = 240_000;
const DELAIS_PRET_MS = [1000, 2000, 3000, 5000];

class DemonErreur extends Error {
    constructor(
        readonly statut: number,
        message: string,
    ) {
        super(message);
    }
}

type Message = { type: string; [k: string]: unknown };

/** Attentes entre deux essais de connexion (ms) : 0,5 s, 1 s, 2 s, 4 s, 8 s, puis plafond de 10 s. */
const DELAIS_RECONNEXION_MS = [500, 1000, 2000, 4000, 8000];
const DELAI_MAX_RECONNEXION_MS = 10_000;
/** Durée d'essais infructueux avant abandon avec une erreur claire */
const DUREE_MAX_ESSAIS_MS = 60_000;

export interface OptionsCanal {
    delaisMs?: number[];
    dureeMaxMs?: number;
}

/**
 * Un canal WebSocket partagé par toutes les fonctionnalités (watch, terminaux, journal des tâches).
 * Un refus ou une coupure est réessayé à attente croissante ; après reconnexion, les abonnements (`souscrire`) sont
 * renvoyés au démon. Abandon après `dureeMaxMs` d'essais infructueux, avec une erreur explicite.
 */
export class Canal {
    private ws: WebSocket | null = null;
    private ouverture: Promise<WebSocket> | null = null;
    private auditeurs = new Set<(m: Message) => void>();
    private rejouables = new Map<string, unknown>();
    private volontaire = false;
    private readonly delais: number[];
    private readonly dureeMax: number;

    constructor(
        private readonly url: () => string,
        options: OptionsCanal = {},
    ) {
        this.delais = options.delaisMs ?? DELAIS_RECONNEXION_MS;
        this.dureeMax = options.dureeMaxMs ?? DUREE_MAX_ESSAIS_MS;
    }

    private delaiPour(n: number): number {
        if (n < this.delais.length) return this.delais[n]!;
        return Math.min(
            this.delais[this.delais.length - 1] ?? DELAI_MAX_RECONNEXION_MS,
            DELAI_MAX_RECONNEXION_MS,
        );
    }

    async ouvrir(): Promise<WebSocket> {
        this.volontaire = false;
        if (this.ws && this.ws.readyState === WebSocket.OPEN) return this.ws;
        if (this.ouverture) return this.ouverture;
        this.ouverture = this.connecter();
        return this.ouverture;
    }

    /** Une tentative, puis les suivantes à attente croissante, jusqu'à l'ouverture ou l'abandon. */
    private connecter(): Promise<WebSocket> {
        const debut = Date.now();
        return new Promise<WebSocket>((resolve, reject) => {
            let n = 0;
            const essayer = () => {
                if (this.volontaire) {
                    reject(new DemonErreur(0, 'canal fermé volontairement'));
                    return;
                }
                const ws = new WebSocket(this.url());
                let ouvert = false;
                ws.onmessage = (ev) => {
                    let m: Message;
                    try {
                        m = JSON.parse(String(ev.data)) as Message;
                    } catch {
                        return;
                    }
                    for (const a of this.auditeurs) a(m);
                };
                ws.onopen = () => {
                    ouvert = true;
                    this.ws = ws;
                    this.ouverture = null;
                    for (const obj of this.rejouables.values()) ws.send(JSON.stringify(obj));
                    resolve(ws);
                };
                ws.onerror = () => {
                    // le onclose suit toujours : la reprise se fait là
                };
                ws.onclose = () => {
                    if (this.ws === ws) this.ws = null;
                    if (this.volontaire) return;
                    if (ouvert) {
                        // coupure après ouverture : reconnexion en arrière-plan ; les appels attendent la nouvelle ouverture
                        this.ouverture = this.connecter();
                        this.ouverture.catch(() => undefined);
                        return;
                    }
                    if (Date.now() - debut >= this.dureeMax) {
                        this.ouverture = null;
                        const secondes = Math.round(this.dureeMax / 1000);
                        reject(new DemonErreur(0, `websocket injoignable : abandon après ${secondes} s d'essais`));
                        return;
                    }
                    const attente = this.delaiPour(n);
                    n += 1;
                    setTimeout(essayer, attente);
                };
            };
            essayer();
        });
    }

    /** Un abonnement (watch, journal de tâche…) : renvoyé après chaque reconnexion ; `cle` le remplace s'il existe. */
    async souscrire(cle: string, obj: unknown): Promise<void> {
        this.rejouables.set(cle, obj);
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(obj));
            return;
        }
        // pas encore ouvert : l'envoi se fait au rejeu de l'ouverture (pas de doublon)
        await this.ouvrir();
    }

    async envoyer(obj: unknown): Promise<void> {
        const ws = await this.ouvrir();
        ws.send(JSON.stringify(obj));
    }

    ecouter(cb: (m: Message) => void): () => void {
        this.auditeurs.add(cb);
        return () => this.auditeurs.delete(cb);
    }

    /** Nouvelle session (jeton renouvelé) : la connexion se rouvre à la nouvelle adresse, abonnements conservés. */
    relancer(): void {
        const ws = this.ws;
        if (!ws) return;
        this.ws = null;
        ws.close();
    }

    fermer(): void {
        this.volontaire = true;
        this.rejouables.clear();
        this.ws?.close();
        this.ws = null;
    }
}

class AtelierFileWatcher extends ProviderFileWatcher {
    private desabonnement: (() => void) | null = null;
    private callbacks: ((e: WatchEvent) => Promise<void>)[] = [];

    constructor(private readonly canal: Canal) {
        super();
    }

    async start(input: WatchFilesInput): Promise<void> {
        this.desabonnement = this.canal.ecouter((m) => {
            if (m.type !== 'watch.event') return;
            const e: WatchEvent = { type: m.evt as WatchEvent['type'], paths: m.paths as string[] };
            for (const cb of this.callbacks) void cb(e);
        });
        await this.canal.souscrire('watch', {
            type: 'watch.start',
            path: input.args.path,
            excludes: input.args.excludes,
        });
    }

    registerEventCallback(callback: (event: WatchEvent) => Promise<void>): void {
        this.callbacks.push(callback);
    }

    async stop(): Promise<void> {
        this.desabonnement?.();
        this.desabonnement = null;
        this.callbacks = [];
    }
}

class AtelierTerminal extends ProviderTerminal {
    private _id: string;
    constructor(
        private readonly canal: Canal,
        id: string,
        private readonly nom = 'shell',
    ) {
        super();
        this._id = id;
    }
    get id(): string {
        return this._id;
    }
    get name(): string {
        return this.nom;
    }
    async open(dimensions?: ProviderTerminalShellSize): Promise<string> {
        return this._id;
    }
    async write(input: string, dimensions?: ProviderTerminalShellSize): Promise<void> {
        if (dimensions) await this.canal.envoyer({ type: 'term.resize', id: this._id, cols: dimensions.cols, rows: dimensions.rows });
        await this.canal.envoyer({ type: 'term.input', id: this._id, data: input });
    }
    async run(input: string, dimensions?: ProviderTerminalShellSize): Promise<void> {
        await this.write(input.endsWith('\n') ? input : `${input}\n`, dimensions);
    }
    async kill(): Promise<void> {
        await this.canal.envoyer({ type: 'term.kill', id: this._id });
    }
    onOutput(callback: (data: string) => void): () => void {
        return this.canal.ecouter((m) => {
            if (m.type === 'term.output' && m.id === this._id) callback(String(m.data));
        });
    }
}

class AtelierTask extends ProviderTask {
    constructor(
        private readonly fournisseur: AtelierProvider,
        private readonly nomTache: string,
        private readonly canal: Canal,
    ) {
        super();
    }
    get id(): string {
        return this.nomTache;
    }
    get name(): string {
        return this.nomTache;
    }
    get command(): string {
        return this.nomTache;
    }
    async open(dimensions?: ProviderTerminalShellSize): Promise<string> {
        await this.canal.souscrire(`task.logs:${this.nomTache}`, {
            type: 'task.logs',
            name: this.nomTache,
        });
        void dimensions;
        return this.nomTache;
    }
    async run(): Promise<void> {
        await this.fournisseur.postTache(this.nomTache, 'start');
    }
    async restart(): Promise<void> {
        await this.fournisseur.postTache(this.nomTache, 'restart');
    }
    async stop(): Promise<void> {
        await this.fournisseur.postTache(this.nomTache, 'stop');
    }
    onOutput(callback: (data: string) => void): () => void {
        return this.canal.ecouter((m) => {
            if (m.type === 'task.log' && m.name === this.nomTache) callback(String(m.data));
        });
    }
}

class AtelierBackgroundCommand extends ProviderBackgroundCommand {
    constructor(private readonly cmd: string) {
        super();
    }
    get name(): string | undefined {
        return undefined;
    }
    get command(): string {
        return this.cmd;
    }
    async open(): Promise<string> {
        return this.cmd;
    }
    async restart(): Promise<void> {}
    async kill(): Promise<void> {}
    onOutput(): () => void {
        return () => {};
    }
}

export class AtelierProvider extends Provider {
    private session: AtelierSession | null;
    private readonly options: AtelierProviderOptions;
    private readonly canal: Canal;

    constructor(options: AtelierProviderOptions) {
        super();
        this.options = options;
        this.session = options.session ?? null;
        this.canal = new Canal(() => this.urlWs());
    }

    private urlWs(): string {
        const s = this.requireSession();
        const base = s.agentUrl.replace(/^http/, 'ws').replace(/\/+$/, '');
        return `${base}/v1/ws?token=${encodeURIComponent(s.jeton)}`;
    }

    private requireSession(): AtelierSession {
        if (!this.session) throw new Error('Atelier: session non initialisée');
        return this.session;
    }

    /** Un jeton proche de l'expiration est renouvelé par le serveur avant l'appel. */
    private async assurerSession(): Promise<AtelierSession> {
        const s = this.requireSession();
        if (s.expiration - Date.now() > DELAI_RENOUVELLEMENT_MS || !this.options.getSession || !this.options.projectId) return s;
        return this.renouveler();
    }

    private async renouveler(): Promise<AtelierSession> {
        if (!this.options.getSession || !this.options.projectId) throw new Error('Atelier: pas de moyen de renouveler la session');
        const fraiche = await this.options.getSession(this.options.projectId);
        if (!fraiche) throw new Error('Atelier: session refusée');
        this.session = fraiche;
        // Pas `fermer()` : il oubliait les abonnements (watch, journaux) à chaque renouvellement du jeton (≈ 15 min).
        this.canal.relancer();
        return fraiche;
    }

    /**
     * Appel au démon. `destructif` ajoute un nonce unique (X-Nonce) : le démon refuse un rejeu.
     */
    private async appel<T>(
        methode: 'GET' | 'POST',
        chemin: string,
        corps?: unknown,
        destructif = false,
    ): Promise<T> {
        const s = await this.assurerSession();
        const reponse = await fetch(`${s.agentUrl.replace(/\/+$/, '')}${chemin}`, {
            method: methode,
            headers: {
                Authorization: `Bearer ${s.jeton}`,
                ...(corps !== undefined ? { 'Content-Type': 'application/json' } : {}),
                ...(destructif ? { 'X-Nonce': nonceAleatoire() } : {}),
            },
            body: corps !== undefined ? JSON.stringify(corps) : undefined,
        });
        if (!reponse.ok) {
            let code = `http_${reponse.status}`;
            try {
                code = ((await reponse.json()) as { error?: string }).error ?? code;
            } catch {
                /* corps non JSON */
            }
            throw new DemonErreur(reponse.status, code);
        }
        return (await reponse.json()) as T;
    }

    private async fs<T = Record<string, unknown>>(op: string, corps: Record<string, unknown>, destructif = false): Promise<T> {
        return this.appel<T>('POST', `/v1/fs/${op}`, corps, destructif);
    }

    async postTache(nom: string, action: 'start' | 'restart' | 'stop'): Promise<void> {
        await this.appel('POST', `/v1/tasks/${encodeURIComponent(nom)}/${action}`, {});
    }

    async initialize(input: InitializeInput): Promise<InitializeOutput> {
        if (!this.session && this.options.getSession && this.options.projectId) {
            await this.renouveler();
        }
        if (this.session) await this.attendrePret();
        return {};
    }

    /** Attend que le démon réponde `/health` 200 : avant, aucun appel (fichiers, canal) n'est tenté. */
    private async attendrePret(): Promise<void> {
        const url = `${this.requireSession().agentUrl.replace(/\/+$/, '')}/health`;
        const max = this.options.attentePretMs ?? ATTENTE_PRET_MS;
        const delais = this.options.delaisPretMs ?? DELAIS_PRET_MS;
        const debut = Date.now();
        for (let n = 0; ; n++) {
            try {
                const r = await fetch(url, { cache: 'no-store' });
                if (r.ok) return;
            } catch {
                // 503 du relais sans CORS, connexion refusée : pas encore prêt
            }
            if (Date.now() - debut >= max) {
                throw new DemonErreur(0, `atelier injoignable : aucune réponse après ${Math.round(max / 1000)} s`);
            }
            await new Promise((r) => setTimeout(r, delais[Math.min(n, delais.length - 1)] ?? 1000));
        }
    }

    async reload(): Promise<boolean> {
        await this.postTache('dev', 'restart');
        return true;
    }

    async reconnect(): Promise<void> {
        await this.renouveler();
    }

    async ping(): Promise<boolean> {
        try {
            const s = this.requireSession();
            const r = await fetch(`${s.agentUrl.replace(/\/+$/, '')}/health`);
            return r.ok;
        } catch {
            return false;
        }
    }

    async writeFile(input: WriteFileInput): Promise<WriteFileOutput> {
        const { path, content, overwrite } = input.args;
        const estBinaire = content instanceof Uint8Array;
        const texte = estBinaire ? bytesVersBase64(content) : (content as string);
        const r = await this.fs<{ success: boolean }>('write', {
            path,
            content: texte,
            encoding: estBinaire ? 'base64' : 'utf8',
            overwrite: overwrite !== false,
        });
        return { success: r.success };
    }

    async renameFile(input: RenameFileInput): Promise<RenameFileOutput> {
        await this.fs('rename', { oldPath: input.args.oldPath, newPath: input.args.newPath });
        return {};
    }

    async statFile(input: StatFileInput): Promise<StatFileOutput> {
        const r = await this.fs<{ type: 'file' | 'directory'; size: number; mtime: number; ctime: number; atime: number }>('stat', {
            path: input.args.path,
        });
        return { type: r.type, size: r.size, mtime: r.mtime, ctime: r.ctime, atime: r.atime, isSymlink: false };
    }

    async deleteFiles(input: DeleteFilesInput): Promise<DeleteFilesOutput> {
        await this.fs('delete', { path: input.args.path, recursive: input.args.recursive === true }, true);
        return {};
    }

    async listFiles(input: ListFilesInput): Promise<ListFilesOutput> {
        return this.fs<ListFilesOutput>('list', { path: input.args.path });
    }

    async readFile(input: ReadFileInput): Promise<ReadFileOutput> {
        const r = await this.fs<{ content: string; encoding: 'utf8' | 'base64' }>('read', { path: input.args.path, encoding: 'utf8' });
        const contenu = r.content;
        const file = {
            type: 'text' as const,
            content: contenu,
            toString: () => contenu,
        };
        return { file: file as unknown as ReadFileOutput['file'] };
    }

    async downloadFiles(input: DownloadFilesInput): Promise<DownloadFilesOutput> {
        const s = await this.assurerSession();
        return { url: `${s.agentUrl.replace(/\/+$/, '')}/v1/fs/download?path=${encodeURIComponent(input.args.path)}&token=${encodeURIComponent(s.jeton)}` };
    }

    async copyFiles(input: CopyFilesInput): Promise<CopyFileOutput> {
        await this.fs('copy', {
            sourcePath: input.args.sourcePath,
            targetPath: input.args.targetPath,
            recursive: input.args.recursive !== false,
            overwrite: input.args.overwrite !== false,
        });
        return {};
    }

    async createDirectory(input: CreateDirectoryInput): Promise<CreateDirectoryOutput> {
        await this.fs('mkdir', { path: input.args.path });
        return {};
    }

    async watchFiles(input: WatchFilesInput): Promise<WatchFilesOutput> {
        await this.assurerSession();
        const watcher = new AtelierFileWatcher(this.canal);
        if (input.onFileChange) watcher.registerEventCallback(input.onFileChange);
        await watcher.start(input);
        return { watcher };
    }

    async createTerminal(input: CreateTerminalInput): Promise<CreateTerminalOutput> {
        await this.assurerSession();
        const ouverture = new Promise<string>((resolve) => {
            const off = this.canal.ecouter((m) => {
                if (m.type === 'term.opened') {
                    off();
                    resolve(String(m.id));
                }
            });
        });
        await this.canal.envoyer({ type: 'term.open', cols: 80, rows: 24 });
        const id = await ouverture;
        return { terminal: new AtelierTerminal(this.canal, id) };
    }

    async getTask(input: GetTaskInput): Promise<GetTaskOutput> {
        await this.assurerSession();
        return { task: new AtelierTask(this, input.args.id, this.canal) };
    }

    async runCommand({ args }: TerminalCommandInput): Promise<TerminalCommandOutput> {
        const argv = argvDeCommande(args.command);
        const r = await this.appel<{ stdout: string; stderr: string }>('POST', '/v1/exec', { argv });
        return { output: r.stdout + r.stderr };
    }

    async runBackgroundCommand(input: TerminalBackgroundCommandInput): Promise<TerminalBackgroundCommandOutput> {
        await this.assurerSession();
        return { command: new AtelierBackgroundCommand(input.args.command) };
    }

    async gitStatus(input: GitStatusInput): Promise<GitStatusOutput> {
        return this.appel<GitStatusOutput>('POST', '/v1/git/status', {});
    }

    async createSession(input: CreateSessionInput): Promise<CreateSessionOutput> {
        // côté serveur uniquement : la session est renvoyée par le serveur Builder, pas créée ici
        throw new Error('Atelier: createSession est appelé par le serveur Builder (sandbox.start)');
    }

    async setup(input: SetupInput): Promise<SetupOutput> {
        return {};
    }

    static async createProject(input: CreateProjectInput): Promise<CreateProjectOutput> {
        throw new Error('Atelier: la création de projet passe par le serveur Builder (gabarit), pas par le navigateur');
    }

    async pauseProject(input: PauseProjectInput): Promise<PauseProjectOutput> {
        await this.appel('POST', '/v1/fermer', {}, true);
        this.canal.fermer();
        return {};
    }

    async stopProject(input: StopProjectInput): Promise<StopProjectOutput> {
        await this.appel('POST', '/v1/fermer', {}, true);
        this.canal.fermer();
        return {};
    }

    async listProjects(input: ListProjectsInput): Promise<ListProjectsOutput> {
        return {};
    }

    async destroy(): Promise<void> {
        this.canal.fermer();
    }
}

/** Nonce de 128 bits, unique par appel destructif. */
export function nonceAleatoire(): string {
    const octets = new Uint8Array(16);
    crypto.getRandomValues(octets);
    return Array.from(octets, (o) => o.toString(16).padStart(2, '0')).join('');
}

/** Hors guillemets : tout caractère qui aurait un sens pour un shell (enchaînement, redirection, substitution…). */
const METACARACTERES_SHELL = /[;&|`$<>()\\*?[\]{}~#!]/;

/**
 * Découpe une commande en argv, SANS shell (le démon exécute l'argv directement). Les guillemets simples ou doubles
 * groupent un argument et rien d'autre : leur contenu reste littéral (aucune expansion, puisqu'aucun shell ne tourne).
 * Le 30/11, ils étaient refusés : `git config user.name "Veridian Builder"`, `git commit -m "…"` de l'éditeur échouaient.
 * Hors guillemets, tout métacaractère de shell est refusé ; un retour à la ligne aussi, partout.
 */
export function commandeEnArgv(commande: string): string[] {
    const refus = () => new Error('Atelier: caractère de shell refusé dans la commande');
    const argv: string[] = [];
    let courant = '';
    let enMot = false;
    let guillemet: '"' | "'" | null = null;
    let echappe = false;
    for (const c of commande) {
        if (c === '\n' || c === '\r' || c === '\0') throw refus();
        // Barre oblique (hors guillemets simples) : le caractère suivant est littéral. C'est ainsi que l'éditeur
        // échappe une apostrophe (`'l'\''aperçu'`, utils/git) ; refusée le 30/11, chaque message français échouait.
        if (echappe) {
            courant += c;
            enMot = true;
            echappe = false;
            continue;
        }
        if (c === '\\' && guillemet !== "'") {
            echappe = true;
            continue;
        }
        if (guillemet) {
            if (c === guillemet) guillemet = null;
            else courant += c;
            continue;
        }
        if (c === '"' || c === "'") {
            guillemet = c;
            enMot = true;
            continue;
        }
        if (/\s/.test(c)) {
            if (enMot) argv.push(courant);
            courant = '';
            enMot = false;
            continue;
        }
        if (METACARACTERES_SHELL.test(c)) throw refus();
        courant += c;
        enMot = true;
    }
    if (guillemet || echappe) throw new Error('Atelier: guillemet non fermé dans la commande');
    if (enMot) argv.push(courant);
    if (argv.length === 0) throw new Error('Atelier: commande vide');
    return argv;
}

/**
 * Argv d'une commande de l'éditeur ou de ses outils d'IA. Commande simple : argv direct (sans shell). Commande composée
 * (tube, redirection, enchaînement : grep | head, find … 2>/dev/null, les outils grep/glob/fichiers de l'IA) : `sh -c`
 * DANS l'atelier. Le 30/11, ces commandes étaient refusées (« caractère de shell refusé ») et l'IA ne pouvait ni
 * chercher ni lister. Un shell n'ouvre rien de plus : l'atelier est un conteneur isolé qui offre déjà un terminal à
 * l'utilisateur, et le démon exécute l'argv sans shell de son côté.
 */
export function argvDeCommande(commande: string): string[] {
    try {
        return commandeEnArgv(commande);
    } catch (e) {
        if (commande.trim() === '') throw e;
        return ['sh', '-c', commande];
    }
}

function bytesVersBase64(octets: Uint8Array): string {
    let s = '';
    for (const o of octets) s += String.fromCharCode(o);
    return btoa(s);
}
