/**
 * Le contrat commun d'une boutique, côté Builder (docs/CONTRAT-BOUTIQUE.md fait autorité).
 * Ces schémas valident ce que l'utilisateur envoie ET ce que la boutique répond : une réponse hors contrat est une
 * panne de la boutique, jamais une donnée qu'on affiche telle quelle.
 */
import { z } from 'zod';

export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** https://… ou chemin du site (`/…` mais pas `//hôte`) ; jamais javascript:, data:, ni un hôte implicite. */
export const imageUrl = z
    .string()
    .max(2048)
    .refine(
        (v) =>
            (v.startsWith('/') && !v.startsWith('//')) ||
            /^https:\/\/[^\s/]+\.[^\s/]+(\/\S*)?$/.test(v),
        {
            message: 'image_url : https://… ou chemin commençant par /',
        },
    );

export const statutProduit = z.enum(['brouillon', 'publie']);

export const produit = z.object({
    id: z.string().min(1).max(100),
    /** null seulement pour un produit ancien venu du CMS sans adresse : listé en gestion, jamais publié */
    slug: z.string().regex(SLUG).max(80).nullable(),
    nom: z.string().min(1).max(200),
    description: z.string().max(5000).default(''),
    prix_cents: z.number().int().min(0),
    devise: z.string().regex(/^[a-z]{3}$/),
    vendable: z.boolean(),
    image_url: imageUrl.nullable(),
    statut: statutProduit,
    cree_le: z.string().optional(),
    maj_le: z.string(),
});
export type Produit = z.infer<typeof produit>;

/** Ce qu'un utilisateur peut écrire : tout sauf ce que la boutique pose (id, dates). Champs inconnus refusés. */
export const produitCreation = z
    .object({
        slug: z.string().trim().toLowerCase().regex(SLUG).max(80),
        nom: z.string().trim().min(1).max(200),
        description: z.string().max(5000).default(''),
        prix_cents: z.number().int().min(0).max(100_000_000),
        devise: z
            .string()
            .regex(/^[a-z]{3}$/)
            .default('eur'),
        vendable: z.boolean().default(false),
        image_url: imageUrl.nullable().default(null),
        statut: statutProduit.default('brouillon'),
    })
    .strict();
export type ProduitCreation = z.infer<typeof produitCreation>;

export const produitModification = produitCreation
    .partial()
    .extend({ si_maj_le: z.string().min(1) })
    .strict();
export type ProduitModification = z.infer<typeof produitModification>;

export const listeProduits = z.object({
    produits: z.array(produit),
    suivant: z.string().nullable().optional(),
});

export const commande = z
    .object({
        reference: z.string(),
        etat: z.string(),
        total_cents: z.number(),
        devise: z.string(),
        client_email: z.string().nullable().optional(),
        client_nom: z.string().nullable().optional(),
        cree_le: z.string(),
        paye_le: z.string().nullable().optional(),
    })
    .passthrough();
export const listeCommandes = z.object({
    commandes: z.array(commande),
    suivant: z.string().nullable().optional(),
});

export const client = z
    .object({
        adresse: z.string(),
        nom: z.string().nullable(),
        nombre_commandes: z.number().int(),
        nombre_demandes: z.number().int(),
        derniere_date: z.string(),
    })
    .passthrough();
export const listeClients = z.object({
    clients: z.array(client),
    suivant: z.string().nullable().optional(),
});

export const utilisateur = z
    .object({
        email: z.string(),
        autorise: z.boolean(),
        derniere_session: z.string().nullable(),
    })
    .passthrough();
export const listeUtilisateurs = z.object({
    utilisateurs: z.array(utilisateur),
});

/** Instantané d'affichage écrit dans le projet (data/produits.json) : publiés seulement, sans dates internes. */
export interface ProduitAffiche {
    id: string;
    slug: string;
    nom: string;
    description: string;
    prix_cents: number;
    devise: string;
    vendable: boolean;
    image_url: string | null;
}

export function pourAffichage(produits: Produit[]): ProduitAffiche[] {
    return produits
        .filter((p): p is Produit & { slug: string } => p.statut === 'publie' && p.slug !== null)
        .map(({ id, slug, nom, description, prix_cents, devise, vendable, image_url }) => ({
            id,
            slug,
            nom,
            description,
            prix_cents,
            devise,
            vendable,
            image_url,
        }))
        .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}
