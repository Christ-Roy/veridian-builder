/**
 * Fichiers qu'une boutique reliée ajoute au projet (docs/CONTRAT-BOUTIQUE.md, « Côté Builder »).
 *
 * L'atelier ne sort que vers npm et le Hub, et la publication est un export statique construit dans l'atelier : la
 * fiche produit ne peut donc pas appeler la boutique au build. Comme le modèle edge (catalogue d'affichage embarqué
 * au build), Builder écrit à chaque modification un instantané `data/produits.json` ; la boutique reste la source
 * des prix qui engagent. La fiche est UN gabarit branché sur cet instantané, jamais une page par produit.
 *
 * Les gabarits ne sont écrits que s'ils manquent : une fois dans le projet, ils appartiennent à l'utilisateur, qui
 * les édite dans le canevas comme n'importe quelle page.
 */
import type { ProduitAffiche } from './contrat';

export const CHEMIN_DONNEES = 'data/produits.json';

export function instantane(produits: ProduitAffiche[]): string {
    return `${JSON.stringify({ produits }, null, 2)}\n`;
}

const LIB = `import donnees from '../data/produits.json';

export interface Produit {
    id: string;
    slug: string;
    nom: string;
    description: string;
    prix_cents: number;
    devise: string;
    vendable: boolean;
    image_url: string | null;
}

/** Catalogue publié de la boutique, écrit par Veridian Builder (panneau Données). Ne pas éditer à la main. */
export const produits: Produit[] = (donnees as { produits: Produit[] }).produits;

export function produitParSlug(slug: string): Produit | undefined {
    return produits.find((p) => p.slug === slug);
}

export function prix(p: Pick<Produit, 'prix_cents' | 'devise'>): string {
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: p.devise.toUpperCase() }).format(p.prix_cents / 100);
}
`;

const FICHE = `import { notFound } from 'next/navigation';

import { prix, produitParSlug, produits } from '../../../lib/produits';

export const dynamicParams = false;

export function generateStaticParams() {
    return produits.map((p) => ({ slug: p.slug }));
}

export default async function FicheProduit({ params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params;
    const produit = produitParSlug(slug);
    if (!produit) notFound();
    return (
        <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-10 p-8 md:flex-row md:items-start">
            {produit.image_url ? (
                <img src={produit.image_url} alt={produit.nom} className="w-full max-w-md rounded-2xl object-cover" />
            ) : null}
            <section className="flex flex-col gap-4">
                <h1 className="text-4xl font-semibold tracking-tight">{produit.nom}</h1>
                <p className="text-2xl text-slate-900">{prix(produit)}</p>
                <p className="whitespace-pre-line text-slate-600">{produit.description}</p>
                <p className="text-sm text-slate-500">{produit.vendable ? 'Disponible' : 'Bientôt disponible'}</p>
            </section>
        </main>
    );
}
`;

const LISTE = `import { prix, produits } from '../../lib/produits';

export default function Boutique() {
    return (
        <main className="mx-auto max-w-5xl p-8">
            <h1 className="mb-8 text-4xl font-semibold tracking-tight">Boutique</h1>
            <ul className="grid gap-6 sm:grid-cols-2 md:grid-cols-3">
                {produits.map((p) => (
                    <li key={p.id}>
                        <a href={\`/produit/\${p.slug}/\`} className="flex flex-col gap-2">
                            {p.image_url ? <img src={p.image_url} alt={p.nom} className="aspect-square w-full rounded-xl object-cover" /> : null}
                            <span className="font-medium">{p.nom}</span>
                            <span className="text-slate-600">{prix(p)}</span>
                        </a>
                    </li>
                ))}
            </ul>
        </main>
    );
}
`;

/** Gabarits ajoutés au projet s'ils manquent (chemin → contenu). L'instantané, lui, est toujours réécrit. */
export const GABARITS: Record<string, string> = {
    'lib/produits.ts': LIB,
    'app/produit/[slug]/page.tsx': FICHE,
    'app/boutique/page.tsx': LISTE,
};

export function cheminFiche(slug: string): string {
    return `/produit/${slug}`;
}
