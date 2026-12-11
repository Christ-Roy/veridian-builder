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

const CADRE = `/** En-tête et pied de la boutique : textes et liens éditables sur place dans Veridian Builder. */
export function Cadre({ children }: { children: React.ReactNode }) {
    return (
        <div className="flex min-h-screen flex-col bg-stone-50 text-stone-900">
            <header className="border-b border-stone-200 bg-white/80 backdrop-blur">
                <nav className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-5">
                    <a href="/" className="whitespace-nowrap font-serif text-xl tracking-tight md:text-2xl">Ma boutique</a>
                    <div className="flex shrink-0 items-center gap-4 text-sm text-stone-600 md:gap-8">
                        <a href="/" className="hidden hover:text-stone-900 sm:inline">Accueil</a>
                        <a href="/boutique" className="hover:text-stone-900">Tous les produits</a>
                    </div>
                </nav>
            </header>
            <div className="flex-1">{children}</div>
            <footer className="border-t border-stone-200 bg-white">
                <div className="mx-auto flex max-w-6xl flex-col gap-2 px-6 py-10 text-sm text-stone-500 md:flex-row md:justify-between">
                    <p>Livraison soignée partout en France.</p>
                    <p>Paiement sécurisé · Retours sous 30 jours</p>
                </div>
            </footer>
        </div>
    );
}
`;

const GRILLE = `import { prix, type Produit } from '../../lib/produits';

/** Grille des produits publiés de la boutique (catalogue lu dans data/produits.json). */
export function GrilleProduits({ produits }: { produits: Produit[] }) {
    if (produits.length === 0) {
        return <p className="text-stone-500">Les produits publiés de la boutique apparaîtront ici.</p>;
    }
    return (
        <ul className="grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
            {produits.map((p) => (
                <li key={p.id}>
                    <a href={\`/produit/\${p.slug}\`} className="group flex flex-col gap-4">
                        <div className="aspect-[4/5] overflow-hidden rounded-2xl bg-stone-200">
                            {p.image_url ? (
                                <img
                                    src={p.image_url}
                                    alt={p.nom}
                                    className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                                />
                            ) : null}
                        </div>
                        <div className="flex items-baseline justify-between gap-4">
                            <span className="font-medium text-stone-900">{p.nom}</span>
                            <span className="whitespace-nowrap text-stone-600">{prix(p)}</span>
                        </div>
                    </a>
                </li>
            ))}
        </ul>
    );
}
`;

const ACCUEIL = `import { Cadre } from '../components/boutique/cadre';
import { GrilleProduits } from '../components/boutique/grille';
import { produits } from '../lib/produits';

// Titre de l'onglet : le nom de la boutique (Veridian Builder le met à jour quand on l'édite sur place dans l'en-tête).
export const metadata = { title: 'Ma boutique' };

export default function Accueil() {
    return (
        <Cadre>
            <section className="bg-stone-100">
                <div className="mx-auto flex max-w-6xl flex-col gap-6 px-6 py-20 md:py-28">
                    <p className="text-sm uppercase tracking-[0.2em] text-stone-500">Nouvelle collection</p>
                    <h1 className="max-w-3xl font-serif text-5xl leading-tight tracking-tight md:text-6xl">
                        Des objets choisis pour durer
                    </h1>
                    <p className="max-w-xl text-lg text-stone-600">
                        Une sélection de pièces fabriquées avec soin, livrées chez vous.
                    </p>
                    <a
                        href="/boutique"
                        className="w-fit rounded-full bg-stone-900 px-7 py-3 text-sm font-medium text-white hover:bg-stone-700"
                    >
                        Découvrir la boutique
                    </a>
                </div>
            </section>
            <section className="mx-auto max-w-6xl px-6 py-16">
                <h2 className="mb-10 font-serif text-3xl tracking-tight">Nos produits</h2>
                <GrilleProduits produits={produits} />
            </section>
        </Cadre>
    );
}
`;

const FICHE = `import { notFound } from 'next/navigation';

import { Cadre } from '../../../components/boutique/cadre';
import { prix, produitParSlug, produits } from '../../../lib/produits';

export const dynamicParams = false;

export function generateStaticParams() {
    return produits.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params;
    return { title: produitParSlug(slug)?.nom ?? 'Produit' };
}

export default async function FicheProduit({ params }: { params: Promise<{ slug: string }> }) {
    const { slug } = await params;
    const produit = produitParSlug(slug);
    if (!produit) notFound();
    return (
        <Cadre>
            <main className="mx-auto grid max-w-6xl gap-12 px-6 py-12 md:grid-cols-2 md:py-20">
                <div className="aspect-[4/5] overflow-hidden rounded-3xl bg-stone-200">
                    {produit.image_url ? (
                        <img src={produit.image_url} alt={produit.nom} className="h-full w-full object-cover" />
                    ) : null}
                </div>
                <section className="flex flex-col gap-6 md:pt-8">
                    <a href="/boutique" className="text-sm text-stone-500 hover:text-stone-900">← Tous les produits</a>
                    <h1 className="font-serif text-4xl leading-tight tracking-tight md:text-5xl">{produit.nom}</h1>
                    <p className="text-2xl text-stone-900">{prix(produit)}</p>
                    <p className="whitespace-pre-line leading-relaxed text-stone-600">{produit.description}</p>
                    <p className="w-fit rounded-full bg-stone-200 px-4 py-1.5 text-sm text-stone-700">
                        {produit.vendable ? 'En stock, expédié sous 48 h' : 'Bientôt disponible'}
                    </p>
                </section>
            </main>
        </Cadre>
    );
}
`;

const LISTE = `import { Cadre } from '../../components/boutique/cadre';
import { GrilleProduits } from '../../components/boutique/grille';
import { produits } from '../../lib/produits';

export const metadata = { title: 'Tous les produits' };

export default function Boutique() {
    return (
        <Cadre>
            <main className="mx-auto max-w-6xl px-6 py-16">
                <h1 className="mb-10 font-serif text-4xl tracking-tight">Tous les produits</h1>
                <GrilleProduits produits={produits} />
            </main>
        </Cadre>
    );
}
`;

/**
 * Accueil de boutique : posé à la place de `app/page.tsx` seulement si celui-ci est encore la page vierge du gabarit
 * de projet (voir `estAccueilVierge` dans le panneau). Une page d'accueil déjà travaillée n'est jamais écrasée.
 */
export const CHEMIN_ACCUEIL = 'app/page.tsx';
export const ACCUEIL_BOUTIQUE = ACCUEIL;

/** Gabarits ajoutés au projet s'ils manquent (chemin → contenu). L'instantané, lui, est toujours réécrit. */
export const GABARITS: Record<string, string> = {
    'lib/produits.ts': LIB,
    'components/boutique/cadre.tsx': CADRE,
    'components/boutique/grille.tsx': GRILLE,
    'app/produit/[slug]/page.tsx': FICHE,
    'app/boutique/page.tsx': LISTE,
};

export function cheminFiche(slug: string): string {
    return `/produit/${slug}`;
}
