/**
 * Chemin d'une adresse d'aperçu, sans jamais lever d'exception. Une frame sans bac à sable a une adresse vide :
 * `new URL('')` levait « Failed to construct 'URL': Invalid URL » et faisait tomber tout l'éditeur (mesuré en prod le
 * 30/11 : « This page couldn't load » à l'ouverture d'un projet neuf).
 */
export function cheminDeUrl(url: string | null | undefined): string {
    if (!url) return '/';
    try {
        return new URL(url).pathname;
    } catch {
        return '/';
    }
}

/** Origine d'une adresse d'aperçu, ou `null` si elle est vide ou invalide. */
export function origineDeUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    try {
        return new URL(url).origin;
    } catch {
        return null;
    }
}
