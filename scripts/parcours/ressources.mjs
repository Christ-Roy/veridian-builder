// Ressources d'une page publiée : chaque feuille de style et chaque script référencés doivent répondre 200 avec le bon
// type. 11/12 : la vitrine du POC répondait 200 mais ses /_next/static/* tombaient en 404 (text/plain) ; la page
// s'affichait en HTML brut et le parcours ne l'avait pas vu.
// Seul : node scripts/parcours/ressources.mjs <url> [titre attendu]  (sortie 0 vrai, 1 faux, 2 non abouti)

const TYPES = { css: /text\/css/, js: /javascript/ };

/** Rend { ok, titre, total, fautes[] } ; lève si la page elle-même ne se lit pas. */
export async function verifierRessources(url, lire = fetch) {
    const page = await lire(url, { redirect: 'follow' });
    if (!page.ok) throw new Error(`page ${url} : ${page.status}`);
    const html = await page.text();
    const titre = (/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '').replace(/&amp;/g, '&').trim();
    const refs = [];
    for (const m of html.matchAll(/<link\b[^>]*>/g)) {
        if (!/rel="stylesheet"/.test(m[0])) continue;
        const href = /href="([^"]+)"/.exec(m[0])?.[1];
        if (href) refs.push({ type: 'css', href });
    }
    for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)) refs.push({ type: 'js', href: m[1] });
    const fautes = [];
    for (const r of refs) {
        const cible = new URL(r.href, url).toString();
        const rep = await lire(cible, { redirect: 'follow' }).catch((e) => ({ ok: false, status: String(e), headers: new Headers() }));
        const type = rep.headers.get('content-type') ?? '';
        if (!rep.ok || !TYPES[r.type].test(type)) fautes.push(`${r.type} ${new URL(cible).pathname} : ${rep.status} ${type}`);
    }
    return { ok: refs.length > 0 && fautes.length === 0, titre, total: refs.length, fautes };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const [url, titreAttendu] = process.argv.slice(2);
    try {
        const r = await verifierRessources(url);
        const titreOk = !titreAttendu || r.titre === titreAttendu;
        console.log(`${r.ok && titreOk ? 'VRAI' : 'FAUX'} : ${r.total} ressource(s), ${r.fautes.length} en faute, titre « ${r.titre} »`);
        for (const f of r.fautes.slice(0, 10)) console.log(`  - ${f}`);
        process.exit(r.ok && titreOk ? 0 : 1);
    } catch (e) {
        console.log(`NON ABOUTI : ${e.message}`);
        process.exit(2);
    }
}
