/**
 * Banc de bout en bout contre un démon réel déjà lancé.
 * Variables : ATELIER_URL (ex. http://127.0.0.1:8080), ATELIER_PROJECT_ID, ATELIER_KEY, APERCU_URL (serveur de dev, port 3000).
 * Sortie : une ligne JSON par étape, code 0 si tout est vrai, 1 sinon.
 */
import { signToken } from '../src/token.ts';

const url = process.env.ATELIER_URL ?? 'http://127.0.0.1:8080';
const projet = process.env.ATELIER_PROJECT_ID ?? 'p-test';
const cle = process.env.ATELIER_KEY ?? '';
const apercu = process.env.APERCU_URL ?? 'http://127.0.0.1:3000';

const resultats: { etape: string; ok: boolean; detail?: string }[] = [];
const etape = (nom: string, ok: boolean, detail?: string) => {
    resultats.push({ etape: nom, ok, detail });
    console.log(JSON.stringify({ etape: nom, ok, detail }));
};

const jeton = signToken(cle, { p: projet, exp: Math.floor(Date.now() / 1000) + 900 });
const auth = { Authorization: `Bearer ${jeton}`, 'Content-Type': 'application/json' };

async function post(chemin: string, corps: unknown) {
    const r = await fetch(url + chemin, { method: 'POST', headers: auth, body: JSON.stringify(corps) });
    return { statut: r.status, corps: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

async function attendreWatch(declencheur: () => Promise<void>, chemin: string, delaiMs = 8000): Promise<{ type: string; paths: string[] } | null> {
    const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/v1/ws?token=${encodeURIComponent(jeton)}`);
    await new Promise<void>((res, rej) => {
        ws.onopen = () => res();
        ws.onerror = () => rej(new Error('ws'));
    });
    const vu = new Promise<{ type: string; paths: string[] } | null>((res) => {
        const t = setTimeout(() => res(null), delaiMs);
        ws.onmessage = (ev) => {
            const m = JSON.parse(String(ev.data));
            if (m.type === 'watch.event' && m.paths.includes(chemin)) {
                clearTimeout(t);
                res({ type: m.evt, paths: m.paths });
            }
        };
    });
    ws.send(JSON.stringify({ type: 'watch.start', path: '/' }));
    await new Promise((r) => setTimeout(r, 400));
    await declencheur();
    const r = await vu;
    ws.close();
    return r;
}

async function main() {
    // 1. santé et jeton refusé sans jeton
    const h = await fetch(url + '/health');
    etape('health', h.status === 200);
    const sansJeton = await fetch(url + '/v1/fs/list', { method: 'POST', body: '{"path":"/"}' });
    etape('jeton absent refusé', sansJeton.status === 401, String(sansJeton.status));
    const mauvais = await fetch(url + '/v1/fs/list', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + jeton.slice(0, -3) + 'xxx' },
        body: '{"path":"/"}',
    });
    etape('signature altérée refusée', mauvais.status === 401, String(mauvais.status));

    // 2. écriture, lecture, liste
    const w = await post('/v1/fs/write', { path: 'src/essai.txt', content: 'bonjour atelier' });
    etape('écriture fichier', w.statut === 200);
    const lu = await post('/v1/fs/read', { path: 'src/essai.txt' });
    etape('lecture fichier', lu.corps.content === 'bonjour atelier', String(lu.corps.content));
    const li = await post('/v1/fs/list', { path: 'src' });
    etape('liste', JSON.stringify(li.corps).includes('essai.txt'));

    // 3. évasion de racine refusée
    const evasion = await post('/v1/fs/read', { path: '../../etc/passwd' });
    etape('évasion de racine refusée', evasion.statut === 403, String(evasion.statut));

    // 4. événement watch sur écriture réelle
    const ev = await attendreWatch(async () => {
        await post('/v1/fs/write', { path: 'src/surveille.txt', content: 'x' });
    }, 'src/surveille.txt');
    etape('watch reçoit add', ev?.type === 'add', JSON.stringify(ev));

    // 5. terminal : une commande, sa sortie revient
    const term = await new Promise<string | null>((res) => {
        const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/v1/ws?token=${encodeURIComponent(jeton)}`);
        let id: string | null = null;
        let sortie = '';
        const t = setTimeout(() => {
            ws.close();
            res(null);
        }, 8000);
        ws.onopen = () => ws.send(JSON.stringify({ type: 'term.open', cols: 80, rows: 24 }));
        ws.onmessage = (e) => {
            const m = JSON.parse(String(e.data));
            if (m.type === 'term.opened') {
                id = m.id;
                ws.send(JSON.stringify({ type: 'term.input', id, data: 'echo ATELIER_OK_$((6*7))\n' }));
            }
            if (m.type === 'term.output') sortie += m.data;
            if (sortie.includes('ATELIER_OK_42')) {
                clearTimeout(t);
                ws.close();
                res('ATELIER_OK_42');
            }
        };
    });
    etape('terminal PTY répond', term === 'ATELIER_OK_42');

    // 6. injection du script preload (simulée ici : l'éditeur fait la même écriture via writeFile)
    const layout = await post('/v1/fs/read', { path: 'app/layout.tsx' });
    const avec = String(layout.corps.content ?? '').replace('<body', '<body suppressHydrationWarning').replace('</body>', '<script src="/onlook-preload-script.js"></script></body>');
    await post('/v1/fs/write', { path: 'app/layout.tsx', content: avec });
    await post('/v1/fs/write', { path: 'public/onlook-preload-script.js', content: 'window.__onlookPreload = true;' });

    // 7. tâche dev : relance puis serveur de dev qui répond
    const relance = await post('/v1/tasks/dev/restart', {});
    etape('tâche dev relancée', relance.statut === 200, JSON.stringify(relance.corps));
    let code = 0;
    for (let i = 0; i < 120 && code !== 200; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        try {
            const r = await fetch(apercu + '/', { redirect: 'manual' });
            code = r.status;
            if (code === 200) {
                const html = await r.text();
                etape('aperçu 200', true, `taille ${html.length}`);
                etape('script preload injecté', html.includes('onlook-preload-script'));
            }
        } catch {
            /* serveur pas encore prêt */
        }
    }
    etape('serveur de dev répond 200', code === 200, String(code));

    const echecs = resultats.filter((r) => !r.ok);
    console.log(JSON.stringify({ bilan: echecs.length === 0 ? 'vrai' : 'faux', echecs: echecs.length }));
    process.exit(echecs.length === 0 ? 0 : 1);
}

main().catch((e) => {
    console.log(JSON.stringify({ bilan: 'non abouti', erreur: e instanceof Error ? e.message : String(e) }));
    process.exit(2);
});
