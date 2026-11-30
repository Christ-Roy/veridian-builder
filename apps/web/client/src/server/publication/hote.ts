/** Slug d'un site : une seule étiquette DNS, minuscules, chiffres et tirets, 2 à 63 caractères. */
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Noms réservés : jamais publiables, même libres. */
const SLUGS_RESERVES = new Set([
    'www', 'api', 'app', 'admin', 'builder', 'mail', 'ftp', 'static', 'cdn', 'site-publie', 'assets',
    'smtp', 'imap', 'pop', 'certif', 'autodiscover', 'webmail', 'ns',
]);

/** Préfixes des aperçus (`p-<projet>` et `a-<projet>` sous le domaine des sites) : jamais des sites publiés. */
const PREFIXES_APERCU = ['p-', 'a-'];

function estApercu(etiquette: string): boolean {
    return PREFIXES_APERCU.some((p) => etiquette.startsWith(p));
}

export function slugValide(slug: string): boolean {
    return SLUG_RE.test(slug);
}

/** Vrai si le slug peut être choisi par un utilisateur. */
export function slugPublicable(slug: string): boolean {
    return slugValide(slug) && !SLUGS_RESERVES.has(slug) && !estApercu(slug);
}

export type Hote =
    | { type: 'site'; slug: string }
    /** sous le domaine des sites, mais étiquette invalide ou imbriquée : 404 */
    | { type: 'inconnu' }
    /** hors domaine des sites (ou domaine non configuré) : c'est Builder lui-même */
    | { type: 'hors' };

/**
 * Lit l'en-tête Host. `<slug>.<SITES_DOMAINE>` donne un site ; l'apex et tout autre hôte restent à Builder.
 * Pas de domaine configuré = aucun site servi (tout reste à Builder).
 */
export function resoudreHote(hote: string | null | undefined, domaine: string | null | undefined): Hote {
    const d = (domaine ?? '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
    if (!d) return { type: 'hors' };
    const h = (hote ?? '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
    const suffixe = `.${d}`;
    if (!h.endsWith(suffixe)) return { type: 'hors' };
    const etiquette = h.slice(0, -suffixe.length);
    if (!slugValide(etiquette)) return { type: 'inconnu' };
    // Aperçus et noms de service : Builder ou le relais de messagerie, jamais un site publié.
    if (estApercu(etiquette) || SLUGS_RESERVES.has(etiquette)) return { type: 'hors' };
    return { type: 'site', slug: etiquette };
}

/** URL publique d'un site. Le domaine vient de SITES_DOMAINE, jamais d'une valeur en dur. */
export function urlDuSite(slug: string, domaine: string | null | undefined): string {
    const d = (domaine ?? '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
    if (!d) throw new Error('SITES_DOMAINE non configuré');
    return `https://${slug}.${d}`;
}
