'use client';

/**
 * Côté navigateur : lancer la connexion (le Hub décide de la porte) et la déconnexion (formulaire POST, car la fin de
 * session du Hub est une redirection que le navigateur doit suivre lui-même).
 */
export function lancerConnexion(retour: string | null): void {
    const query = retour ? `?retour=${encodeURIComponent(retour)}` : '';
    window.location.href = `/api/auth/login${query}`;
}

export function seDeconnecter(): void {
    const formulaire = document.createElement('form');
    formulaire.method = 'post';
    formulaire.action = '/api/auth/logout';
    document.body.appendChild(formulaire);
    formulaire.submit();
}
