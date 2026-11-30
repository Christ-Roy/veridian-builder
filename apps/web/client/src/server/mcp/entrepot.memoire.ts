/**
 * Entrepôt en mémoire pour les tests des outils MCP. Suit les mêmes règles que entrepotDrizzle (espace, appartenance,
 * tour lié au propriétaire, à l'espace et au projet, expiration). Les requêtes Drizzle elles-mêmes ne sont pas couvertes
 * ici : elles sont relues et vérifiées en prod.
 */
import type { Entrepot, ProjetMcp, TourMcp } from './entrepot';

interface TourStocke {
    id: string;
    sub: string;
    projetId: string;
    tenantId: string;
    expireLe: Date;
    fermeLe: Date | null;
    commitDebut: string | null;
    commitFin: string | null;
    ouvertLe: Date;
}

export interface EtatMemoire {
    /** espaces reliés à Builder */
    espaces: Set<string>;
    /** utilisateur -> espaces dont il est membre */
    membres: Map<string, Set<string>>;
    /** projets : id -> données, plus membres (sub) */
    projets: Map<string, { nom: string; hubTenantId: string | null; membres: Set<string> }>;
    tours: TourStocke[];
    ecritures: { tourId: string; chemin: string }[];
    compteur: number;
}

export function etatInitial(): EtatMemoire {
    return {
        espaces: new Set(),
        membres: new Map(),
        projets: new Map(),
        tours: [],
        ecritures: [],
        compteur: 0,
    };
}

export function entrepotMemoire(etat: EtatMemoire): Entrepot {
    const tourVue = (t: TourStocke): TourMcp => ({
        id: t.id,
        commitDebut: t.commitDebut,
        expireLe: t.expireLe,
    });
    return {
        async espaceRelie(tenantId) {
            return etat.espaces.has(tenantId);
        },
        async estMembreEspace(sub, tenantId) {
            return etat.membres.get(sub)?.has(tenantId) ?? false;
        },
        async projetsDe(sub, tenantId) {
            const rendus: ProjetMcp[] = [];
            for (const [id, p] of etat.projets) {
                if (!p.membres.has(sub)) continue;
                if (tenantId !== undefined && p.hubTenantId !== tenantId) continue;
                rendus.push({ id, nom: p.nom, hubTenantId: p.hubTenantId });
            }
            return rendus;
        },
        async projet(sub, projetId) {
            const p = etat.projets.get(projetId);
            if (!p?.membres.has(sub)) return null;
            return { id: projetId, nom: p.nom, hubTenantId: p.hubTenantId };
        },
        async tourOuvert(sub, projetId, tenantId, maintenant) {
            const t = etat.tours
                .filter(
                    (x) =>
                        x.sub === sub &&
                        x.projetId === projetId &&
                        x.tenantId === tenantId &&
                        x.fermeLe === null &&
                        x.expireLe > maintenant,
                )
                .sort((a, b) => b.ouvertLe.getTime() - a.ouvertLe.getTime())[0];
            return t ? tourVue(t) : null;
        },
        async ouvrirTour(sub, projetId, tenantId, maintenant, expireLe) {
            const t: TourStocke = {
                id: `tour-${++etat.compteur}`,
                sub,
                projetId,
                tenantId,
                expireLe,
                fermeLe: null,
                commitDebut: null,
                commitFin: null,
                ouvertLe: maintenant,
            };
            etat.tours.push(t);
            return tourVue(t);
        },
        async fermerToursOuverts(sub, projetId, maintenant) {
            const ids: string[] = [];
            for (const t of etat.tours) {
                if (t.sub === sub && t.projetId === projetId && t.fermeLe === null) {
                    t.fermeLe = maintenant;
                    ids.push(t.id);
                }
            }
            return ids;
        },
        async fixerCommitDebut(tourId, sha) {
            const t = etat.tours.find((x) => x.id === tourId);
            if (t) t.commitDebut = sha;
        },
        async fixerCommitFin(tourId, sha) {
            const t = etat.tours.find((x) => x.id === tourId);
            if (t) t.commitFin = sha;
        },
        async dernierTourFerme(sub, projetId) {
            const t = etat.tours
                .filter((x) => x.sub === sub && x.projetId === projetId && x.fermeLe !== null)
                .sort((a, b) => b.ouvertLe.getTime() - a.ouvertLe.getTime())[0];
            return t ? { id: t.id, commitDebut: t.commitDebut, commitFin: t.commitFin } : null;
        },
        async prolonger(tourId, expireLe) {
            const t = etat.tours.find((x) => x.id === tourId);
            if (t) t.expireLe = expireLe;
        },
        async enregistrerEcriture(tourId, chemin) {
            etat.ecritures.push({ tourId, chemin });
        },
        async poserEspaceSiVide(projetId, tenantId) {
            const p = etat.projets.get(projetId);
            if (p?.hubTenantId === null) p.hubTenantId = tenantId;
        },
    };
}
