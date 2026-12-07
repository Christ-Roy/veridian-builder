/**
 * Démarrage du serveur Next (hook officiel `register`). Journalise la source de la clé maîtresse des boutiques,
 * jamais sa valeur : en prod, « BOUTIQUES_CLE » est attendu ; « repli ATELIER_SECRET » est une alerte.
 */
export async function register(): Promise<void> {
    // Seul le runtime Node porte les secrets ; le runtime edge ne lit rien ici.
    // eslint-disable-next-line no-restricted-properties
    if (process.env.NEXT_RUNTIME !== 'nodejs') return;
    const { env } = await import('@/env');
    const { sourceCleMaitre } = await import('@/server/boutique/chiffre');
    const source = sourceCleMaitre(env);
    const ligne = `[boutiques] clé maîtresse : ${source}`;
    if (source === 'BOUTIQUES_CLE') console.info(ligne);
    else console.warn(ligne);
}
