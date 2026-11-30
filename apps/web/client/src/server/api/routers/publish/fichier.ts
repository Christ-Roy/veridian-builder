// Fichier d'un site à publier (contenu texte ou base64). Remplace le type de l'ancien client d'hébergement.
export interface FichierPublication {
    content: string;
    encoding?: 'utf-8' | 'base64';
}
