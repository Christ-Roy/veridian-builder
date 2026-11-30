/** Plafonds d'un site publié. Un dépassement refuse la publication avant toute écriture en base. */
export const MAX_OCTETS_SITE = 50 * 1024 * 1024;
export const MAX_FICHIERS_SITE = 5000;
/** Archive compressée reçue de l'atelier. */
export const MAX_OCTETS_ARCHIVE = 50 * 1024 * 1024;
/** Délai maximal d'une construction dans l'atelier. */
export const DELAI_CONSTRUCTION_MS = 10 * 60 * 1000;
/** Longueur maximale d'un chemin de fichier. */
export const MAX_LONGUEUR_CHEMIN = 1024;

export interface LimitesSite {
    octets: number;
    fichiers: number;
}

export const LIMITES_PAR_DEFAUT: LimitesSite = {
    octets: MAX_OCTETS_SITE,
    fichiers: MAX_FICHIERS_SITE,
};
