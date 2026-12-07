/**
 * Session révoquée en cours d'édition (déconnexion ailleurs, back-channel du Hub) : jamais d'écran noir
 * « UNAUTHORIZED » (passage donnees-1, 07/12). Toute requête tRPC refusée pour session absente renvoie à la connexion
 * par le Hub, en silencieux d'abord (`prompt=none` : si la session Hub vit encore, retour sans écran), puis au chemin
 * ouvert (`retour`). Une seule redirection par chargement : pas de boucle.
 */
export function estSessionPerdue(erreur: unknown): boolean {
    const e = erreur as { data?: { code?: unknown; httpStatus?: unknown }; message?: unknown } | null;
    return e?.data?.code === 'UNAUTHORIZED' || e?.data?.httpStatus === 401 || e?.message === 'UNAUTHORIZED';
}

/** Adresse de reconnexion qui ramène au chemin courant (même forme que la garde serveur, lib/auth/garde.ts). */
export function urlReconnexion(chemin: string, recherche = ''): string {
    const retour = chemin.startsWith('/') && !chemin.startsWith('//') ? `${chemin}${recherche}` : '/projects';
    return `/api/auth/login?silencieux=1&retour=${encodeURIComponent(retour)}`;
}

let redirige = false;

/** À brancher sur les caches de requêtes et de mutations, côté navigateur seulement. */
export function reconnecterSiSessionPerdue(erreur: unknown): void {
    if (redirige || typeof window === 'undefined' || !estSessionPerdue(erreur)) return;
    redirige = true;
    window.location.assign(urlReconnexion(window.location.pathname, window.location.search));
}
