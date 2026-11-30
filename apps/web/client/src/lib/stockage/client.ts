/** Côté navigateur : l'URL d'un fichier de l'app, servie par /api/fichiers (contrôle d'accès côté serveur). */
export const getFileUrlFromStorage = (bucket: string, path: string): string => {
    const segments = [bucket, ...path.split('/')].map((s) => encodeURIComponent(s));
    return `/api/fichiers/${segments.join('/')}`;
};
