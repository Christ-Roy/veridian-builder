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
