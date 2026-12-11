/**
 * Nom de la boutique dans l'en-tête posé par le panneau Données (components/boutique/cadre.tsx) : le texte du premier
 * lien du fichier. Quand on l'édite sur place, le titre de l'onglet de l'accueil le suit (11/12 : la vitrine publiée
 * gardait « Nouveau projet » dans l'onglet).
 */
export const CHEMIN_CADRE = 'components/boutique/cadre.tsx';

export function marqueDuCadre(contenu: string): string | null {
    const m = /<a\b[^>]*>([^<{]+)<\/a>/.exec(contenu);
    const texte = m?.[1]?.trim();
    return texte ? texte : null;
}

/** Le texte édité est-il le nom de la boutique ? (fichier du cadre, et texte égal à la marque avant ou après écriture) */
export function estEditionDeLaMarque(chemin: string, contenu: string, avant: string, apres: string): boolean {
    if (!chemin.replace(/\\/g, '/').endsWith(CHEMIN_CADRE)) return false;
    const marque = marqueDuCadre(contenu);
    if (!marque || !apres.trim()) return false;
    return marque === avant.trim() || marque === apres.trim();
}
