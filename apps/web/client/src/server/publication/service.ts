import { createHash } from 'node:crypto';
import { lireArchive, ErreurArchive } from './archive';
import { typeMime } from './chemins';
import { ErreurConstruction, type Constructeur } from './constructeur';
import { ErreurDepot, type DepotPublication, type FichierPublie } from './depot';
import { urlDuSite, slugPublicable } from './hote';
import { LIMITES_PAR_DEFAUT, type LimitesSite } from './limites';
import type { VerdictPublication } from './plans';

/** Pas de plan ici : la limite est posée par le routeur (verdictPublication), seul point d'entrée. */
const peutPublierParDefaut = async (): Promise<VerdictPublication> => ({ autorise: true });

export type CodeErreurPublication =
    | 'plan_insuffisant'
    | 'slug_invalide'
    | 'slug_pris'
    | 'domaine_non_configure'
    | 'construction_echouee'
    | 'index_absent'
    | 'pas_de_publication'
    | 'pas_de_precedente'
    | 'trop_gros'
    | 'trop_de_fichiers'
    | 'chemin_refuse'
    | 'type_refuse'
    | 'doublon'
    | 'format'
    | 'fichier_en_double';

export class ErreurPublication extends Error {
    constructor(readonly code: CodeErreurPublication, message: string) {
        super(message);
        this.name = 'ErreurPublication';
    }
}

export interface ResultatPublication {
    slug: string;
    version: number;
    url: string;
    fichiers: number;
    octets: number;
    journaux: string;
}

export interface EtatPublication {
    slug: string;
    etat: 'en_ligne' | 'depubliee';
    version: number;
    versionPrecedente: number | null;
    publieLe: Date;
    url: string;
}

export interface OptionsService {
    depot: DepotPublication;
    constructeur: Constructeur;
    /** domaine des sites, lu depuis SITES_DOMAINE par l'appelant */
    domaine: string | null | undefined;
    peutPublier?: (utilisateurId: string) => Promise<VerdictPublication>;
    limites?: LimitesSite;
}

function empreinte(contenu: Buffer): string {
    return createHash('sha256').update(contenu).digest('hex');
}

/**
 * Publication d'un projet : construction dans l'atelier, lecture de l'archive, bascule de version, retour, dépublication.
 * Rien n'est écrit en base avant que l'archive ait passé tous les contrôles.
 */
export class ServicePublication {
    constructor(private readonly options: OptionsService) {}

    async publier(params: { projetId: string; slug: string; auteurId: string }): Promise<ResultatPublication> {
        const { projetId, slug, auteurId } = params;
        const verdict = await (this.options.peutPublier ?? peutPublierParDefaut)(auteurId);
        if (!verdict.autorise) throw new ErreurPublication('plan_insuffisant', verdict.raison ?? 'plan insuffisant');
        if (!slugPublicable(slug)) throw new ErreurPublication('slug_invalide', 'slug invalide ou réservé');
        if (!this.options.domaine) throw new ErreurPublication('domaine_non_configure', 'SITES_DOMAINE non configuré');

        let construit;
        try {
            construit = await this.options.constructeur.construire(projetId);
        } catch (e) {
            if (e instanceof ErreurConstruction) throw new ErreurPublication('construction_echouee', e.message);
            throw e;
        }

        let entrees;
        try {
            entrees = lireArchive(construit.archive, this.options.limites ?? LIMITES_PAR_DEFAUT);
        } catch (e) {
            if (e instanceof ErreurArchive) throw new ErreurPublication(e.code, e.message);
            throw e;
        }
        if (!entrees.some((f) => f.chemin === 'index.html')) {
            throw new ErreurPublication('index_absent', 'index.html absent du site');
        }

        const fichiers: FichierPublie[] = entrees.map((f) => ({
            chemin: f.chemin,
            typeMime: typeMime(f.chemin),
            contenu: f.contenu,
            taille: f.contenu.length,
            empreinte: empreinte(f.contenu),
        }));
        const octets = fichiers.reduce((s, f) => s + f.taille, 0);

        let ligne;
        try {
            ligne = await this.options.depot.publierVersion({ projetId, slug, auteurId, fichiers });
        } catch (e) {
            if (e instanceof ErreurDepot) {
                throw new ErreurPublication(e.code === 'slug_pris' ? 'slug_pris' : 'fichier_en_double', e.message);
            }
            throw e;
        }

        return {
            slug: ligne.slug,
            version: ligne.version,
            url: urlDuSite(ligne.slug, this.options.domaine),
            fichiers: fichiers.length,
            octets,
            journaux: construit.journaux,
        };
    }

    async etat(projetId: string): Promise<EtatPublication | null> {
        const p = await this.options.depot.trouverParProjet(projetId);
        if (!p) return null;
        return {
            slug: p.slug,
            etat: p.etat,
            version: p.version,
            versionPrecedente: p.versionPrecedente,
            publieLe: p.publieLe,
            url: urlDuSite(p.slug, this.options.domaine),
        };
    }

    async revenir(projetId: string): Promise<{ version: number }> {
        const p = await this.options.depot.revenirVersionPrecedente(projetId);
        if (!p) throw new ErreurPublication('pas_de_precedente', 'aucune version précédente à rétablir');
        return { version: p.version };
    }

    async depublier(projetId: string): Promise<void> {
        const p = await this.options.depot.changerEtat(projetId, 'depubliee');
        if (!p) throw new ErreurPublication('pas_de_publication', 'ce projet n’est pas publié');
    }
}
