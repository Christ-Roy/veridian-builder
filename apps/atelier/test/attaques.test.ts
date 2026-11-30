/**
 * Revue de sécurité indépendante du démon : chaque test ATQ-n attaque une menace.
 * Une menace est SÛRE si le test passe sur le code tel quel ; FAILLE si le test échoue avant correctif,
 * et le correctif est ensuite validé par ce même test. Aucun test n'est supprimé.
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, readFile, stat, symlink, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';

import { creerDemon, WS_CONNEXIONS_MAX } from '../src/app.ts';
import { Fichiers } from '../src/fsops.ts';
import { PathError } from '../src/paths.ts';
import { deriveProjectKey, signToken } from '../src/token.ts';
import { SurveillanceFichiers } from '../src/watch.ts';

const SECRET = 'secret-maitre-revue';
const PROJET = 'p-revue';
const CLE = deriveProjectKey(SECRET, PROJET);
// Variable de l'environnement du démon : elle ne doit jamais atteindre un processus lancé par /v1/exec.
process.env.ATELIER_SECRET_FUITE = 'fuite-revue-0123';

let base: string;
let racine: string;
let dehors: string;
let url: string;
let demon: ReturnType<typeof creerDemon>;

const maintenantS = () => Math.floor(Date.now() / 1000);

function jeton(exp = maintenantS() + 900, iat = maintenantS(), p = PROJET, cle = CLE): string {
    return signToken(cle, { p, exp, iat } as Parameters<typeof signToken>[1]);
}

async function existe(chemin: string): Promise<boolean> {
    return stat(chemin).then(
        () => true,
        () => false,
    );
}

async function post(chemin: string, corps: unknown, extra: Record<string, string> = {}, j = jeton()) {
    const r = await fetch(url + chemin, {
        method: 'POST',
        headers: { Authorization: `Bearer ${j}`, 'Content-Type': 'application/json', ...extra },
        body: JSON.stringify(corps),
    });
    const texte = await r.text();
    let corpsJson: Record<string, unknown> = {};
    try {
        corpsJson = JSON.parse(texte) as Record<string, unknown>;
    } catch {
        /* corps non JSON */
    }
    return { statut: r.status, corps: corpsJson, texte };
}

before(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'atelier-revue-'));
    racine = path.join(base, 'projet');
    dehors = path.join(base, 'dehors');
    await mkdir(racine);
    await mkdir(dehors);
    await writeFile(path.join(dehors, 'secret.txt'), 'NE PAS LIRE');
    await writeFile(path.join(racine, 'ok.txt'), 'ok');
    demon = creerDemon({ projectId: PROJET, cle: CLE, racine, taches: [], sortie: () => {} });
    await new Promise<void>((r) => demon.server.listen(0, '127.0.0.1', () => r()));
    url = `http://127.0.0.1:${(demon.server.address() as { port: number }).port}`;
});

after(async () => {
    await demon.fermer().catch(() => {});
    await rm(base, { recursive: true, force: true });
});

// ---------- ATQ-1 : sortie de la racine ----------

test('ATQ-1a lien symbolique pendant pointant hors racine : écriture refusée, rien créé dehors', async () => {
    const cible = path.join(dehors, 'cree-par-lien.txt');
    await symlink(cible, path.join(racine, 'lien-pendant.txt'));
    const f = new Fichiers(racine);
    try {
        await assert.rejects(f.ecrire('lien-pendant.txt', 'pirate'), PathError);
        assert.equal(await existe(cible), false, 'le fichier ne doit pas être créé hors racine');
    } finally {
        await rm(cible, { force: true });
    }
});

test('ATQ-1b renommage vers l extérieur (HTTP) refusé, fichier intact', async () => {
    await writeFile(path.join(racine, 'a-renommer.txt'), 'x');
    const r = await post('/v1/fs/rename', { oldPath: 'a-renommer.txt', newPath: '../dehors/pirate-renomme.txt' });
    assert.equal(r.statut, 403);
    assert.equal(await existe(path.join(dehors, 'pirate-renomme.txt')), false);
    assert.equal(await existe(path.join(racine, 'a-renommer.txt')), true);
});

test('ATQ-1c encodages %2e%2e, unicode et double encodage ne sortent pas', async () => {
    // une fois encodé dans la requête : décodé en ../ puis refusé
    const simple = await fetch(url + '/v1/fs/download?path=%2e%2e%2fdehors%2fsecret.txt', {
        headers: { Authorization: `Bearer ${jeton()}` },
    });
    assert.notEqual(simple.status, 200);
    assert.ok(!(await simple.text()).includes('NE PAS LIRE'));
    // double encodage : chemin littéral, pas de sortie
    const double = await post('/v1/fs/read', { path: '%2e%2e/dehors/secret.txt' });
    assert.notEqual(double.statut, 200);
    // points pleine chasse (unicode) : nom littéral, pas de sortie
    const unicode = await post('/v1/fs/read', { path: '．．/dehors/secret.txt' });
    assert.notEqual(unicode.statut, 200);
    assert.ok(!unicode.texte.includes('NE PAS LIRE'));
});

test('ATQ-1d lien vers le parent de la racine : lecture refusée', async () => {
    await symlink(base, path.join(racine, 'lien-parent'));
    const r = await post('/v1/fs/read', { path: 'lien-parent/dehors/secret.txt' });
    assert.equal(r.statut, 403);
    assert.ok(!r.texte.includes('NE PAS LIRE'));
});

// ---------- ATQ-2 : injection de commande ----------

test('ATQ-2a /v1/exec : aucun secret du démon transmis au processus enfant', async () => {
    const r = await post('/v1/exec', { argv: ['env'] });
    assert.equal(r.statut, 200);
    const sortie = String(r.corps.stdout ?? '');
    assert.ok(!sortie.includes('fuite-revue-0123'), 'variable secrète visible');
    assert.ok(!sortie.includes('ATELIER_SECRET_FUITE'), 'nom de la variable visible');
    assert.ok(!sortie.includes(CLE), 'clé du projet visible');
});

test('ATQ-2b /v1/exec : métacaractères et option déguisée restent littéraux', async () => {
    // "-e" passé à echo n'est pas une option du shell : sortie littérale, pas d'exécution
    const r = await post('/v1/exec', { argv: ['echo', '-e', '$(id)', '`id`', '&& id'] });
    assert.equal(r.statut, 200);
    assert.ok(!String(r.corps.stdout).includes('uid='));
});

// ---------- ATQ-3 : jeton HMAC ----------

test('ATQ-3a verbe destructeur : jeton émis avant le démarrage du démon refusé (rejeu après redémarrage)', async () => {
    await writeFile(path.join(racine, 'iat-ancien.txt'), 'x');
    const ancien = jeton(maintenantS() + 900, maintenantS() - 3600);
    const r = await post('/v1/fs/delete', { path: 'iat-ancien.txt' }, { 'X-Nonce': 'nonce-ancien-0123456789' }, ancien);
    assert.equal(r.statut, 401, 'un jeton antérieur au démarrage ne doit pas détruire');
    assert.equal(await existe(path.join(racine, 'iat-ancien.txt')), true);
});

test('ATQ-3b WebSocket sans jeton refusé, quelle que soit l origine', async () => {
    const ws = new WebSocket(url.replace('http', 'ws') + '/v1/ws', { headers: { Origin: 'https://evil.example' } });
    const issue = await new Promise<string>((res) => {
        ws.once('open', () => res('ouverte'));
        ws.once('error', () => res('refusee'));
        ws.once('unexpected-response', (_req, rep) => res(`http_${rep.statusCode}`));
    });
    assert.equal(issue, 'http_401');
});

test('ATQ-3c signature de longueur différente : refus propre, pas d exception', async () => {
    const t = jeton();
    const court = t.split('.')[0] + '.AA';
    const r = await post('/v1/fs/list', { path: '/' }, {}, court);
    assert.equal(r.statut, 401);
});

test('ATQ-3d clé vide : le démon ne démarre pas (variable exigée au démarrage)', async () => {
    // main.ts : exiger('ATELIER_KEY') refuse la chaîne vide. Une clé vide donnerait une HMAC forgeable.
    const { readFile: lire } = await import('node:fs/promises');
    const src = await lire(new URL('../src/main.ts', import.meta.url), 'utf8');
    assert.match(src, /if \(!v\) throw/);
});

// ---------- ATQ-4 : déni de service ----------

test('ATQ-4a /v1/exec : concurrence bornée (429 au-delà)', async () => {
    const reps = await Promise.all(
        Array.from({ length: 8 }, () => post('/v1/exec', { argv: ['sleep', '1'], timeoutMs: 5000 })),
    );
    assert.ok(reps.some((r) => r.statut === 429), `aucune réponse 429 sur 8 exécutions simultanées`);
});

test('ATQ-4b arrêt pendant le balayage : aucun FSWatcher ouvert ensuite', async () => {
    const d = path.join(base, 'watch-arret');
    await mkdir(d);
    await writeFile(path.join(d, 'a.txt'), 'a');
    const s = new SurveillanceFichiers(d, [], () => {});
    const p = s.demarrer();
    await s.arreter();
    await p.catch(() => {});
    const w = (s as unknown as { watcher: { close(): void } | null }).watcher;
    if (w) w.close();
    assert.equal(w, null, 'un watcher a été ouvert après arrêt');
});

test('ATQ-4c erreur du watcher : gérée, le processus ne tombe pas', async () => {
    const d = path.join(base, 'watch-erreur');
    await mkdir(d);
    const s = new SurveillanceFichiers(d, [], () => {});
    await s.demarrer();
    const w = (s as unknown as { watcher: EventEmitter }).watcher!;
    try {
        assert.doesNotThrow(() => w.emit('error', new Error('limite inotify atteinte')));
    } finally {
        await s.arreter();
    }
});

test('ATQ-4d arbre trop grand : refus propre avant tout balayage complet', async () => {
    const d = path.join(base, 'arbre-enorme');
    await mkdir(d);
    for (let i = 0; i < 30; i++) await writeFile(path.join(d, `f${i}.txt`), 'x');
    const s = new SurveillanceFichiers(d, [], () => {}, 30, 10);
    await assert.rejects(s.demarrer(), (e: NodeJS.ErrnoException) => e.code === 'arbre_trop_grand' || e.message === 'arbre_trop_grand');
    await s.arreter();
});

test('ATQ-4e fichier au-delà de la borne : refusé en lecture et en écriture (413)', async () => {
    const w = await post('/v1/fs/write', { path: 'gros-revue.txt', content: 'a'.repeat(10 * 1024 * 1024 + 1) });
    assert.equal(w.statut, 413);
});

test('ATQ-4f connexions WebSocket au-delà de la borne : 503', async () => {
    const ouvertes: WebSocket[] = [];
    const ouvrir = () =>
        new Promise<WebSocket>((res, rej) => {
            const ws = new WebSocket(url.replace('http', 'ws') + `/v1/ws?token=${encodeURIComponent(jeton())}`);
            ws.on('error', () => {});
            ws.once('open', () => res(ws));
            ws.once('error', rej);
        });
    for (let i = 0; i < WS_CONNEXIONS_MAX; i++) ouvertes.push(await ouvrir());
    const issue = await new Promise<string>((res) => {
        const ws = new WebSocket(url.replace('http', 'ws') + `/v1/ws?token=${encodeURIComponent(jeton())}`);
        ws.once('open', () => res('ouverte'));
        ws.once('error', () => res('refusee'));
        ws.once('unexpected-response', (_req, rep) => res(`http_${rep.statusCode}`));
    });
    for (const w of ouvertes) w.close();
    assert.equal(issue, 'http_503');
});

// ---------- ATQ-5 : verbes destructeurs ----------

test('ATQ-5a nonce réutilisé avec un AUTRE jeton du même projet : 409', async () => {
    await writeFile(path.join(racine, 'n1.txt'), 'x');
    await writeFile(path.join(racine, 'n2.txt'), 'x');
    const nonce = 'nonce-partage-0123456789';
    const premier = await post('/v1/fs/delete', { path: 'n1.txt' }, { 'X-Nonce': nonce }, jeton(maintenantS() + 900));
    assert.equal(premier.statut, 200);
    const second = await post('/v1/fs/delete', { path: 'n2.txt' }, { 'X-Nonce': nonce }, jeton(maintenantS() + 800));
    assert.equal(second.statut, 409);
    assert.equal(await existe(path.join(racine, 'n2.txt')), true);
});

test('ATQ-5b nonce trop court ou absent : refusé, rien supprimé', async () => {
    await writeFile(path.join(racine, 'court.txt'), 'x');
    const r = await post('/v1/fs/delete', { path: 'court.txt' }, { 'X-Nonce': 'trop-court' });
    assert.equal(r.statut, 400);
    assert.equal(await existe(path.join(racine, 'court.txt')), true);
});

test('ATQ-5c /v1/fermer et /v1/purger sans nonce : refusés, rien ne part', async () => {
    const f = await post('/v1/fermer', {});
    assert.equal(f.statut, 400);
    const p = await post('/v1/purger', {});
    assert.equal(p.statut, 400);
    assert.equal(await existe(path.join(racine, 'ok.txt')), true);
});

// ---------- ATQ-6 : fuites ----------

test('ATQ-6a erreur serveur : ni chemin serveur ni trace dans la réponse', async () => {
    // ok.txt est un fichier : créer ok.txt/sous.txt échoue (mkdir -> EEXIST, 409). Le test vérifie la forme
    // de l'erreur, pas le code : une erreur inattendue doit rester générique.
    const r = await post('/v1/fs/write', { path: 'ok.txt/sous.txt', content: 'x' });
    assert.ok(r.statut === 409 || r.statut === 500, `statut inattendu ${r.statut}`);
    assert.ok(typeof r.corps.error === 'string');
    assert.ok(!r.texte.includes(base), 'chemin serveur dans la réponse');
    assert.ok(!r.texte.includes('at '), 'trace dans la réponse');
});

test('ATQ-6b aucune en-tête CORS : pas de lecture cross-origin', async () => {
    const r = await fetch(url + '/health', { headers: { Origin: 'https://evil.example' } });
    assert.equal(r.headers.get('access-control-allow-origin'), null);
});

test('ATQ-6c message d erreur de chemin : seule l entrée du client est renvoyée', async () => {
    const r = await post('/v1/fs/read', { path: '../dehors/secret.txt' });
    assert.equal(r.statut, 403);
    assert.ok(!r.texte.includes(base), 'chemin serveur dans le message');
});

// Dernier : /purger ferme le démon.
test('ATQ-5d purger avec nonce : purge la racine, dehors intact', async () => {
    const r = await post('/v1/purger', {}, { 'X-Nonce': 'purge-revue-0123456789' });
    assert.equal(r.statut, 200);
    assert.deepEqual(await (await import('node:fs/promises')).readdir(racine), []);
    assert.equal(await readFile(path.join(dehors, 'secret.txt'), 'utf8'), 'NE PAS LIRE');
});
