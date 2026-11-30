/**
 * Purge des ateliers d'un projet supprimé. La ligne en base part toujours (la suppression ne dépend jamais de Nomad) ;
 * chaque dossier d'atelier est ensuite effacé par le job `builder-purge` de l'infra. Un échec ne se tait pas : une
 * ligne JSON `{"tag":"atelier-purge","code":"echec",...}` par projet, à rejouer (la purge est idempotente).
 */
import type { Orchestrateur } from './orchestrateur';

const PROJET_VALIDE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface LignePurge {
    tag: 'atelier-purge';
    code: 'dispatche' | 'echec';
    projet: string;
    job?: string;
    msg?: string;
}

/** Identifiants d'atelier distincts et bien formés ; les vides (projets sans atelier) et les autres formes sont écartés. */
export function ateliersAPurger(ids: readonly (string | null | undefined)[]): string[] {
    return [
        ...new Set(
            ids.filter((id): id is string => typeof id === 'string' && PROJET_VALIDE.test(id)),
        ),
    ];
}

export async function purgerAteliers(
    orchestrateur: Pick<Orchestrateur, 'purger'> | null,
    ids: readonly (string | null | undefined)[],
    journal: (ligne: LignePurge) => void = (l) => console.log(JSON.stringify(l)),
): Promise<LignePurge[]> {
    if (!orchestrateur) return [];
    const lignes: LignePurge[] = [];
    for (const projet of ateliersAPurger(ids)) {
        let ligne: LignePurge;
        try {
            ligne = {
                tag: 'atelier-purge',
                code: 'dispatche',
                projet,
                job: await orchestrateur.purger(projet),
            };
        } catch (e) {
            ligne = {
                tag: 'atelier-purge',
                code: 'echec',
                projet,
                msg: e instanceof Error ? e.message : String(e),
            };
        }
        journal(ligne);
        lignes.push(ligne);
    }
    return lignes;
}
