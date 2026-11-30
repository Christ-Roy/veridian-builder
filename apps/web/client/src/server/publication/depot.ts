import { and, eq, isNotNull, notInArray, sql } from 'drizzle-orm';
import { publicationFichiers, publications, type DrizzleDb, type PublicationEtat } from '@onlook/db';

export interface PublicationLigne {
    id: string;
    projetId: string;
    slug: string;
    version: number;
    versionPrecedente: number | null;
    etat: PublicationEtat;
    auteurId: string | null;
    publieLe: Date;
}

export interface FichierPublie {
    chemin: string;
    typeMime: string;
    contenu: Buffer;
    taille: number;
    empreinte: string;
}

export interface NouvelleVersion {
    projetId: string;
    slug: string;
    auteurId: string;
    fichiers: FichierPublie[];
}

/**
 * Accès aux publications. `publierVersion` est atomique : tout (fichiers, bascule, ménage) réussit ou rien ne change.
 * Deux versions sont gardées : la servie et la précédente. Une bascule est une seule mise à jour de ligne.
 */
export interface DepotPublication {
    trouverParProjet(projetId: string): Promise<PublicationLigne | null>;
    trouverParSlug(slug: string): Promise<PublicationLigne | null>;
    publierVersion(nouvelle: NouvelleVersion): Promise<PublicationLigne>;
    /** Échange la version servie et la précédente. Rend null s'il n'y a pas de précédente. */
    revenirVersionPrecedente(projetId: string): Promise<PublicationLigne | null>;
    changerEtat(projetId: string, etat: PublicationEtat): Promise<PublicationLigne | null>;
    lireFichier(publicationId: string, version: number, chemin: string): Promise<FichierPublie | null>;
}

export class ErreurDepot extends Error {
    constructor(readonly code: 'slug_pris' | 'fichier_en_double', message: string) {
        super(message);
        this.name = 'ErreurDepot';
    }
}

/** Numéro de la prochaine version : au-delà de toute version connue, même après un retour arrière. */
export function prochaineVersion(p: Pick<PublicationLigne, 'version' | 'versionPrecedente'>): number {
    return Math.max(p.version, p.versionPrecedente ?? 0) + 1;
}

const TAILLE_LOT = 100;

function ligne(r: {
    id: string;
    projetId: string;
    slug: string;
    version: number;
    versionPrecedente: number | null;
    etat: PublicationEtat;
    auteurId: string | null;
    publieLe: Date;
}): PublicationLigne {
    return {
        id: r.id,
        projetId: r.projetId,
        slug: r.slug,
        version: r.version,
        versionPrecedente: r.versionPrecedente,
        etat: r.etat,
        auteurId: r.auteurId,
        publieLe: r.publieLe,
    };
}

function estViolationUnique(e: unknown): boolean {
    const code = (e as { code?: string; cause?: { code?: string } })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;
    return code === '23505';
}

/** Dépôt Postgres (Drizzle). La publication tient en une transaction, la ligne du projet verrouillée. */
export class DepotDrizzle implements DepotPublication {
    constructor(private readonly db: DrizzleDb) {}

    async trouverParProjet(projetId: string): Promise<PublicationLigne | null> {
        const [r] = await this.db.select().from(publications).where(eq(publications.projetId, projetId)).limit(1);
        return r ? ligne(r) : null;
    }

    async trouverParSlug(slug: string): Promise<PublicationLigne | null> {
        const [r] = await this.db.select().from(publications).where(eq(publications.slug, slug)).limit(1);
        return r ? ligne(r) : null;
    }

    async publierVersion(nouvelle: NouvelleVersion): Promise<PublicationLigne> {
        try {
            return await this.db.transaction(async (tx) => {
                const [existante] = await tx.select().from(publications)
                    .where(eq(publications.projetId, nouvelle.projetId)).for('update').limit(1);
                const version = existante ? prochaineVersion(existante) : 1;

                let publicationId: string;
                if (existante) {
                    publicationId = existante.id;
                } else {
                    const [creee] = await tx.insert(publications).values({
                        projetId: nouvelle.projetId,
                        slug: nouvelle.slug,
                        version,
                        versionPrecedente: null,
                        etat: 'en_ligne',
                        auteurId: nouvelle.auteurId,
                    }).returning({ id: publications.id });
                    publicationId = creee!.id;
                }

                for (let i = 0; i < nouvelle.fichiers.length; i += TAILLE_LOT) {
                    const lot = nouvelle.fichiers.slice(i, i + TAILLE_LOT);
                    await tx.insert(publicationFichiers).values(lot.map((f) => ({
                        publicationId,
                        version,
                        chemin: f.chemin,
                        typeMime: f.typeMime,
                        contenu: f.contenu,
                        taille: f.taille,
                        empreinte: f.empreinte,
                    })));
                }

                if (existante) {
                    await tx.update(publications).set({
                        slug: nouvelle.slug,
                        version,
                        versionPrecedente: existante.version,
                        etat: 'en_ligne',
                        auteurId: nouvelle.auteurId,
                        publieLe: new Date(),
                        updatedAt: new Date(),
                    }).where(eq(publications.id, publicationId));
                    // ménage : on ne garde que la nouvelle version et la précédente
                    await tx.delete(publicationFichiers).where(and(
                        eq(publicationFichiers.publicationId, publicationId),
                        notInArray(publicationFichiers.version, [version, existante.version]),
                    ));
                }

                const [finale] = await tx.select().from(publications).where(eq(publications.id, publicationId)).limit(1);
                return ligne(finale!);
            });
        } catch (e) {
            if (estViolationUnique(e)) {
                // soit le slug est pris, soit un chemin est en double : on distingue par le nom de contrainte
                const msg = String((e as { detail?: string; cause?: { detail?: string } })?.detail ?? (e as { cause?: { detail?: string } })?.cause?.detail ?? '');
                if (msg.includes('slug')) throw new ErreurDepot('slug_pris', 'slug déjà utilisé');
                throw new ErreurDepot('fichier_en_double', 'chemin en double');
            }
            throw e;
        }
    }

    async revenirVersionPrecedente(projetId: string): Promise<PublicationLigne | null> {
        // une seule instruction : les valeurs de droite sont lues avant la mise à jour, l'échange est atomique
        const [r] = await this.db.update(publications).set({
            version: sql`${publications.versionPrecedente}`,
            versionPrecedente: sql`${publications.version}`,
            publieLe: new Date(),
            updatedAt: new Date(),
        }).where(and(eq(publications.projetId, projetId), isNotNull(publications.versionPrecedente))).returning();
        return r ? ligne(r) : null;
    }

    async changerEtat(projetId: string, etat: PublicationEtat): Promise<PublicationLigne | null> {
        const [r] = await this.db.update(publications).set({ etat, updatedAt: new Date() })
            .where(eq(publications.projetId, projetId)).returning();
        return r ? ligne(r) : null;
    }

    async lireFichier(publicationId: string, version: number, chemin: string): Promise<FichierPublie | null> {
        const [r] = await this.db.select().from(publicationFichiers).where(and(
            eq(publicationFichiers.publicationId, publicationId),
            eq(publicationFichiers.version, version),
            eq(publicationFichiers.chemin, chemin),
        )).limit(1);
        if (!r) return null;
        return { chemin: r.chemin, typeMime: r.typeMime, contenu: r.contenu, taille: r.taille, empreinte: r.empreinte };
    }
}

/**
 * Dépôt en mémoire, même contrat. Sert aux tests. `echecAvantValidation` simule une panne au milieu d'une publication :
 * l'état doit rester celui d'avant (atomicité).
 */
export class DepotMemoire implements DepotPublication {
    private publications = new Map<string, PublicationLigne>();
    private fichiers = new Map<string, FichierPublie & { publicationId: string; version: number }>();
    private compteur = 0;

    constructor(public echecAvantValidation: boolean = false) {}

    private cle(publicationId: string, version: number, chemin: string): string {
        return `${publicationId}\u0000${version}\u0000${chemin}`;
    }

    async trouverParProjet(projetId: string): Promise<PublicationLigne | null> {
        return this.publications.get(projetId) ?? null;
    }

    async trouverParSlug(slug: string): Promise<PublicationLigne | null> {
        for (const p of this.publications.values()) if (p.slug === slug) return p;
        return null;
    }

    async publierVersion(nouvelle: NouvelleVersion): Promise<PublicationLigne> {
        const existante = this.publications.get(nouvelle.projetId);
        const autre = await this.trouverParSlug(nouvelle.slug);
        if (autre && autre.projetId !== nouvelle.projetId) {
            throw new ErreurDepot('slug_pris', 'slug déjà utilisé');
        }
        const version = existante ? prochaineVersion(existante) : 1;
        const id = existante?.id ?? `pub-${++this.compteur}`;

        // tout est calculé dans des variables locales ; rien n'est visible avant la validation finale
        const nouveaux = new Map<string, FichierPublie & { publicationId: string; version: number }>();
        for (const f of nouvelle.fichiers) {
            const k = this.cle(id, version, f.chemin);
            if (nouveaux.has(k)) throw new ErreurDepot('fichier_en_double', 'chemin en double');
            nouveaux.set(k, { ...f, publicationId: id, version });
        }
        if (this.echecAvantValidation) throw new Error('panne simulée');

        const ligneNouvelle: PublicationLigne = {
            id,
            projetId: nouvelle.projetId,
            slug: nouvelle.slug,
            version,
            versionPrecedente: existante ? existante.version : null,
            etat: 'en_ligne',
            auteurId: nouvelle.auteurId,
            publieLe: new Date(),
        };
        // validation : écriture de l'ensemble
        for (const [k, v] of nouveaux) this.fichiers.set(k, v);
        this.publications.set(nouvelle.projetId, ligneNouvelle);
        if (existante) {
            for (const [k, v] of [...this.fichiers]) {
                if (v.publicationId === id && v.version !== version && v.version !== existante.version) this.fichiers.delete(k);
            }
        }
        return { ...ligneNouvelle };
    }

    async revenirVersionPrecedente(projetId: string): Promise<PublicationLigne | null> {
        const p = this.publications.get(projetId);
        if (!p || p.versionPrecedente === null) return null;
        const apres = { ...p, version: p.versionPrecedente, versionPrecedente: p.version, publieLe: new Date() };
        this.publications.set(projetId, apres);
        return { ...apres };
    }

    async changerEtat(projetId: string, etat: PublicationEtat): Promise<PublicationLigne | null> {
        const p = this.publications.get(projetId);
        if (!p) return null;
        const apres = { ...p, etat };
        this.publications.set(projetId, apres);
        return { ...apres };
    }

    async lireFichier(publicationId: string, version: number, chemin: string): Promise<FichierPublie | null> {
        const f = this.fichiers.get(this.cle(publicationId, version, chemin));
        if (!f) return null;
        return { chemin: f.chemin, typeMime: f.typeMime, contenu: f.contenu, taille: f.taille, empreinte: f.empreinte };
    }

    /** Versions présentes en mémoire pour une publication (tests). */
    versionsPresentes(publicationId: string): number[] {
        const s = new Set<number>();
        for (const v of this.fichiers.values()) if (v.publicationId === publicationId) s.add(v.version);
        return [...s].sort((a, b) => a - b);
    }
}
