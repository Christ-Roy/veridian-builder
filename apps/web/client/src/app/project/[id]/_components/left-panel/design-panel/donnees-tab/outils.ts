/** Outils purs du panneau Données (testés sans l'interface). */

/** « 12,50 », « 12.5 » ou « 12 € » → centimes ; null si ce n'est pas un montant net (jamais d'arrondi silencieux). */
export function enCentimes(saisie: string): number | null {
    const net = saisie.trim().replace(/\s|€/g, '').replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(net)) return null;
    return Math.round(Number(net) * 100);
}

/** Adresse de produit proposée depuis son nom : minuscules, sans accents, tirets simples, 80 caractères au plus. */
export function slugDe(nom: string): string {
    return nom
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80)
        .replace(/-+$/g, '');
}

/**
 * Page d'accueil encore vierge (gabarit de projet de l'atelier, apps/atelier/template/app/page.tsx) : seule celle-là est
 * remplacée par l'accueil de boutique. Toute page d'accueil travaillée, même un peu, appartient à l'utilisateur.
 */
export function estAccueilVierge(contenu: string): boolean {
    return contenu.includes('Votre projet est prêt') && contenu.includes("Modifiez ce fichier dans l'éditeur pour commencer.");
}

/**
 * Attend qu'une image soit réellement servie par l'aperçu avant d'ouvrir la fiche qui l'affiche : juste après l'envoi,
 * le serveur de dev de l'atelier répond 404 quelques secondes sur un fichier neuf de public/ (mesuré le 11/12 : chaque
 * fiche ouverte après enregistrement montrait une photo cassée, que l'accueil chargeait ensuite). Rend true si elle est
 * servie, false au délai dépassé (on ouvre la fiche quand même : jamais de blocage de l'utilisateur).
 */
export async function attendreImageServie(
    url: string,
    charger: (url: string) => Promise<boolean>,
    { delaiMs = 20_000, pasMs = 1_000, maintenant = () => Date.now(), dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) } = {},
): Promise<boolean> {
    const fin = maintenant() + delaiMs;
    for (let essai = 0; ; essai++) {
        // Paramètre neuf à chaque essai : un 404 mis en cache par le navigateur ne doit pas se resservir.
        const sep = url.includes('?') ? '&' : '?';
        if (await charger(`${url}${sep}essai=${essai}`)) return true;
        if (maintenant() + pasMs > fin) return false;
        await dormir(pasMs);
    }
}

/** Adresse absolue d'une image du projet (« /produits/x.jpg ») sur l'origine de l'aperçu ; null si rien à attendre. */
export function urlImageApercu(urlCadre: string, image: string | null | undefined): string | null {
    if (!image || !image.startsWith('/')) return null;
    try {
        return new URL(image, new URL(urlCadre).origin).toString();
    } catch {
        return null;
    }
}

/**
 * Adresse de la photo d'un produit, versionnée à chaque envoi (« /produits/x.jpg?v=… »). 11/12 : une adresse fixe
 * restait cassée dans le cadre. La grille l'avait demandée avant l'envoi (404) ; la fiche s'ouvre ensuite par une
 * navigation dans le même document, et le navigateur ressert l'image en échec de son cache mémoire sans la redemander.
 * Même cause pour une photo remplacée sous le même nom de fichier (l'ancienne restait affichée). Le service des sites
 * publiés ignore la query (servir.ts lit le seul chemin).
 */
export function cheminPhoto(nomFichier: string, maintenant: number = Date.now()): string {
    return `/produits/${nomFichier}?v=${maintenant.toString(36)}`;
}
