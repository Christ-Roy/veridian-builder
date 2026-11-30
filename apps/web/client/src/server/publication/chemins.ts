import { MAX_LONGUEUR_CHEMIN } from './limites';

/**
 * Normalise un chemin de fichier d'archive ou d'URL en chemin relatif sûr (« a/b.html »).
 * Refuse (null) : absolu, `..`, antislash, octet nul, lettre de lecteur, segment vide, contrôle, trop long.
 * Un préfixe `./` est accepté (c'est ce que produit tar).
 */
export function normaliserChemin(brut: string): string | null {
    if (typeof brut !== 'string' || brut.length === 0 || brut.length > MAX_LONGUEUR_CHEMIN) return null;
    if (/[\0\\\x00-\x1f\x7f]/.test(brut)) return null;
    if (brut.startsWith('/')) return null;
    let c = brut;
    while (c.startsWith('./')) c = c.slice(2);
    if (c.endsWith('/')) c = c.slice(0, -1);
    if (c.length === 0 || c === '.') return null;
    const segments = c.split('/');
    for (const s of segments) {
        if (s === '' || s === '.' || s === '..') return null;
        if (s.length > 255) return null;
    }
    if (/^[a-zA-Z]:/.test(segments[0]!)) return null;
    return segments.join('/');
}

const TYPES: Record<string, string> = {
    html: 'text/html; charset=utf-8',
    htm: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'text/javascript; charset=utf-8',
    mjs: 'text/javascript; charset=utf-8',
    json: 'application/json; charset=utf-8',
    webmanifest: 'application/manifest+json; charset=utf-8',
    txt: 'text/plain; charset=utf-8',
    xml: 'application/xml; charset=utf-8',
    map: 'application/json; charset=utf-8',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    ico: 'image/x-icon',
    woff: 'font/woff',
    woff2: 'font/woff2',
    ttf: 'font/ttf',
    otf: 'font/otf',
    pdf: 'application/pdf',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
};

/** Type MIME d'après l'extension. Inconnu : octets bruts, jamais interprétés par le navigateur. */
export function typeMime(chemin: string): string {
    const point = chemin.lastIndexOf('.');
    const ext = point >= 0 ? chemin.slice(point + 1).toLowerCase() : '';
    return TYPES[ext] ?? 'application/octet-stream';
}
