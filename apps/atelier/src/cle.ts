/**
 * Clé du projet : ATELIER_KEY si posée, sinon le contenu du fichier ATELIER_KEY_FILE (payload de dispatch Nomad,
 * local/atelier-cle). Pas de shell : l'entrypoint de l'image reste celui du démon. Un fichier absent ou vide refuse.
 */
import { readFile } from 'node:fs/promises';

export async function lireCle(env: Record<string, string | undefined>): Promise<string> {
    if (env.ATELIER_KEY) return env.ATELIER_KEY;
    if (!env.ATELIER_KEY_FILE) throw new Error('variable manquante : ATELIER_KEY (ou ATELIER_KEY_FILE)');
    const cle = (await readFile(env.ATELIER_KEY_FILE, 'utf8')).trim();
    if (!cle) throw new Error(`clé vide dans ${env.ATELIER_KEY_FILE}`);
    return cle;
}
