'use client';

/**
 * Panneau « Données » : Builder comme back-office de la boutique reliée au projet (docs/CONTRAT-BOUTIQUE.md).
 * Le navigateur ne voit jamais la clé privée : tout passe par le routeur `boutique`, qui parle à l'API de la boutique.
 * Après chaque écriture, l'instantané `data/produits.json` est réécrit dans le projet (la fiche produit le lit) et le
 * cadre ouvre la fiche du produit.
 */
import { useState } from 'react';
import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';

import { Button } from '@onlook/ui/button';
import { Input } from '@onlook/ui/input';
import { toast } from '@onlook/ui/sonner';
import { cn } from '@onlook/ui/utils';
import { sanitizeFilename } from '@onlook/utility';

import type { EditorEngine } from '@/components/store/editor/engine';
import { useEditorEngine } from '@/components/store/editor';
import { api } from '@/trpc/react';
import { attendreImageServie, cheminPhoto, enCentimes, estAccueilVierge, slugDe, urlImageApercu } from './outils';

const CHEMIN_DONNEES = 'data/produits.json';
const CHEMIN_ACCUEIL = 'app/page.tsx';
const DOSSIER_IMAGES = 'public/produits';
const API_PAR_DEFAUT = 'https://passerelle.veridian.site';

type Vue = 'produits' | 'commandes' | 'clients' | 'utilisateurs';

interface ProduitLu {
    id: string;
    slug: string | null;
    nom: string;
    description: string;
    prix_cents: number;
    devise: string;
    vendable: boolean;
    image_url: string | null;
    statut: 'brouillon' | 'publie';
    maj_le: string;
}

/**
 * Pose les gabarits manquants et réécrit l'instantané. Les gabarits déjà présents appartiennent à l'utilisateur.
 * L'accueil de boutique ne remplace `app/page.tsx` que s'il manque ou s'il est encore la page vierge du projet.
 */
export async function poserFichiers(
    editorEngine: EditorEngine,
    gabarits: Record<string, string> | null,
    donnees: string,
    accueil: string | null = null,
): Promise<void> {
    const sandbox = editorEngine.activeSandbox;
    for (const [chemin, contenu] of Object.entries(gabarits ?? {})) {
        if (!(await sandbox.fileExists(chemin))) await sandbox.writeFile(chemin, contenu);
    }
    await sandbox.writeFile(CHEMIN_DONNEES, donnees);
    if (accueil) {
        const existe = await sandbox.fileExists(CHEMIN_ACCUEIL);
        const actuel = existe ? await sandbox.readFile(CHEMIN_ACCUEIL) : '';
        if (!existe || (typeof actuel === 'string' && estAccueilVierge(actuel))) {
            await sandbox.writeFile(CHEMIN_ACCUEIL, accueil);
            // 11/12 : le rechargement à chaud de l'atelier n'a pas toujours repris l'accueil (page vierge encore affichée
            // après 2 min). Le cadre est rechargé, le temps que le serveur de dev voie le fichier.
            const cadre = editorEngine.frames.getAll()[0];
            if (cadre) setTimeout(() => editorEngine.frames.reloadView(cadre.frame.id), 2_500);
        }
    }
}

/** Charge une image dans le navigateur (sans CORS : seul compte le chargement). */
function chargerImage(url: string): Promise<boolean> {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img.naturalWidth > 0);
        img.onerror = () => resolve(false);
        img.src = url;
    });
}

/**
 * Ouvre la fiche du produit dans le premier cadre du canevas (aperçu avec le produit choisi). Avec une photo neuve, on
 * attend d'abord que l'aperçu la serve : sinon la fiche s'ouvre sur une image cassée (404 des premières secondes).
 */
export async function ouvrirFiche(editorEngine: EditorEngine, slug: string, image: string | null = null): Promise<void> {
    const cadre = editorEngine.frames.getAll()[0];
    if (!cadre) return;
    const url = urlImageApercu(cadre.frame.url, image);
    if (url) await attendreImageServie(url, chargerImage);
    await editorEngine.frames.navigateToPath(cadre.frame.id, `/produit/${slug}`);
}

function montant(cents: number, devise: string): string {
    return new Intl.NumberFormat('fr-FR', {
        style: 'currency',
        currency: devise.toUpperCase(),
    }).format(cents / 100);
}

export const DonneesTab = observer(() => {
    const editorEngine = useEditorEngine();
    const t = useTranslations('donnees');
    const projectId = editorEngine.projectId;
    const etat = api.boutique.etat.useQuery({ projectId }, { enabled: Boolean(projectId) });
    const [vue, setVue] = useState<Vue>('produits');

    if (etat.isLoading)
        return <p className="text-muted-foreground p-4 text-sm">{t('chargement')}</p>;
    if (etat.error) return <p className="p-4 text-sm text-red-400">{etat.error.message}</p>;
    if (!etat.data?.configuree)
        return <p className="text-muted-foreground p-4 text-sm">{t('nonConfiguree')}</p>;
    if (!etat.data.reliee) return <Relier onRelie={() => void etat.refetch()} />;

    return (
        <div className="flex h-full flex-col text-sm" data-veridian-donnees>
            <div className="flex items-center justify-between border-b px-3 py-2">
                <span className="font-medium">{t('titre')}</span>
                <span className="text-muted-foreground text-xs">{etat.data.site}</span>
            </div>
            <div className="flex gap-1 border-b px-2 py-1.5">
                {(['produits', 'commandes', 'clients', 'utilisateurs'] as const).map((v) => (
                    <button
                        key={v}
                        type="button"
                        onClick={() => setVue(v)}
                        className={cn(
                            'rounded-md px-2 py-1 text-xs',
                            vue === v
                                ? 'bg-accent text-foreground'
                                : 'text-muted-foreground hover:text-foreground',
                        )}
                    >
                        {t(`vues.${v}`)}
                    </button>
                ))}
            </div>
            <div className="flex-1 overflow-auto">
                {vue === 'produits' && <Produits />}
                {vue === 'commandes' && <Commandes />}
                {vue === 'clients' && <Clients />}
                {vue === 'utilisateurs' && <Utilisateurs />}
            </div>
        </div>
    );
});

const Relier = observer(({ onRelie }: { onRelie: () => void }) => {
    const editorEngine = useEditorEngine();
    const t = useTranslations('donnees');
    const [apiUrl, setApiUrl] = useState(API_PAR_DEFAUT);
    const [site, setSite] = useState('');
    const [clePublique, setClePublique] = useState('');
    const [clePrivee, setClePrivee] = useState('');
    const relier = api.boutique.relier.useMutation();

    const envoyer = async () => {
        try {
            const r = await relier.mutateAsync({
                projectId: editorEngine.projectId,
                apiUrl,
                site,
                clePublique,
                clePrivee,
            });
            await poserFichiers(editorEngine, r.gabarits, r.donnees, r.accueil);
            setClePrivee('');
            toast.success(t('relieeOk', { site: r.site }));
            onRelie();
        } catch (e) {
            toast.error(t('echec'), { description: (e as Error).message });
        }
    };

    return (
        <form
            className="flex flex-col gap-2 p-3 text-sm"
            onSubmit={(e) => {
                e.preventDefault();
                void envoyer();
            }}
        >
            <p className="font-medium">{t('relierTitre')}</p>
            <p className="text-muted-foreground text-xs">{t('relierAide')}</p>
            <label className="text-xs">{t('champs.api')}</label>
            <Input value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} />
            <label className="text-xs">{t('champs.site')}</label>
            <Input value={site} onChange={(e) => setSite(e.target.value)} />
            <label className="text-xs">{t('champs.clePublique')}</label>
            <Input
                value={clePublique}
                onChange={(e) => setClePublique(e.target.value)}
                autoComplete="off"
            />
            <label className="text-xs">{t('champs.clePrivee')}</label>
            <Input
                type="password"
                value={clePrivee}
                onChange={(e) => setClePrivee(e.target.value)}
                autoComplete="off"
            />
            <Button
                type="submit"
                disabled={relier.isPending || !site || !clePublique || !clePrivee}
            >
                {relier.isPending ? t('envoi') : t('relier')}
            </Button>
        </form>
    );
});

const Produits = observer(() => {
    const editorEngine = useEditorEngine();
    const t = useTranslations('donnees');
    const liste = api.boutique.produits.useQuery(
        { projectId: editorEngine.projectId },
        { staleTime: 0 },
    );
    const [edite, setEdite] = useState<ProduitLu | 'nouveau' | null>(null);

    if (edite) {
        return (
            <FormProduit
                produit={edite === 'nouveau' ? null : edite}
                onFini={() => {
                    setEdite(null);
                    void liste.refetch();
                }}
            />
        );
    }
    return (
        <div className="flex flex-col">
            <div className="flex items-center justify-between px-3 py-2">
                <span className="text-muted-foreground text-xs">
                    {liste.data ? t('nombreProduits', { n: liste.data.produits.length }) : ''}
                </span>
                <Button size="sm" onClick={() => setEdite('nouveau')} data-veridian-ajouter-produit>
                    {t('ajouter')}
                </Button>
            </div>
            {liste.error && <p className="px-3 text-xs text-red-400">{liste.error.message}</p>}
            <ul>
                {(liste.data?.produits ?? []).map((p) => (
                    <li key={p.id}>
                        <button
                            type="button"
                            className="hover:bg-accent/50 flex w-full items-center gap-2 px-3 py-2 text-left"
                            onClick={() => {
                                setEdite(p);
                                if (p.statut === 'publie' && p.slug)
                                    void ouvrirFiche(editorEngine, p.slug);
                            }}
                        >
                            <span className="flex-1 truncate">{p.nom}</span>
                            <span className="text-muted-foreground text-xs">
                                {montant(p.prix_cents, p.devise)}
                            </span>
                            <span
                                className={cn(
                                    'text-[10px]',
                                    p.statut === 'publie'
                                        ? 'text-teal-400'
                                        : 'text-muted-foreground',
                                )}
                            >
                                {t(`statuts.${p.statut}`)}
                            </span>
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
});

const FormProduit = observer(
    ({ produit, onFini }: { produit: ProduitLu | null; onFini: () => void }) => {
        const editorEngine = useEditorEngine();
        const t = useTranslations('donnees');
        const [nom, setNom] = useState(produit?.nom ?? '');
        const [slug, setSlug] = useState(produit?.slug ?? '');
        const [slugTouche, setSlugTouche] = useState(Boolean(produit));
        const [prix, setPrix] = useState(
            produit ? (produit.prix_cents / 100).toFixed(2).replace('.', ',') : '',
        );
        const [description, setDescription] = useState(produit?.description ?? '');
        const [vendable, setVendable] = useState(produit?.vendable ?? false);
        const [statut, setStatut] = useState<'brouillon' | 'publie'>(produit?.statut ?? 'publie');
        const [image, setImage] = useState<string | null>(produit?.image_url ?? null);
        const [envoiImage, setEnvoiImage] = useState(false);
        const creer = api.boutique.creerProduit.useMutation();
        const modifier = api.boutique.modifierProduit.useMutation();
        const fichiers = api.boutique.fichiers.useQuery(
            { projectId: editorEngine.projectId },
            { enabled: false },
        );
        const occupe = creer.isPending || modifier.isPending || envoiImage;

        const choisirImage = async (file: File | undefined) => {
            if (!file) return;
            setEnvoiImage(true);
            try {
                await editorEngine.image.upload(file, DOSSIER_IMAGES);
                setImage(cheminPhoto(sanitizeFilename(file.name)));
            } catch (e) {
                toast.error(t('imageEchec'), { description: (e as Error).message });
            } finally {
                setEnvoiImage(false);
            }
        };

        const enregistrer = async () => {
            const cents = enCentimes(prix);
            if (cents === null) {
                toast.error(t('prixInvalide'));
                return;
            }
            const valeurs = {
                nom,
                slug,
                prix_cents: cents,
                description,
                vendable,
                statut,
                image_url: image,
            };
            try {
                const r = produit
                    ? await modifier.mutateAsync({
                          projectId: editorEngine.projectId,
                          id: produit.id,
                          modification: { ...valeurs, si_maj_le: produit.maj_le },
                      })
                    : await creer.mutateAsync({
                          projectId: editorEngine.projectId,
                          produit: valeurs,
                      });
                // Les gabarits manquants sont reposés (projet relié puis vidé, ou relié depuis un autre poste).
                const g = await fichiers.refetch();
                await poserFichiers(editorEngine, g.data?.gabarits ?? null, r.donnees, g.data?.accueil ?? null);
                toast.success(produit ? t('modifie') : t('cree'));
                // Sans attendre : la fiche s'ouvre dès que la photo est servie, le formulaire se referme tout de suite.
                if (r.produit.statut === 'publie' && r.produit.slug)
                    void ouvrirFiche(editorEngine, r.produit.slug, r.produit.image_url);
                onFini();
            } catch (e) {
                toast.error(t('echec'), { description: (e as Error).message });
            }
        };

        return (
            <form
                className="flex flex-col gap-2 p-3"
                data-veridian-form-produit
                onSubmit={(e) => {
                    e.preventDefault();
                    void enregistrer();
                }}
            >
                <p className="font-medium">{produit ? t('modifierTitre') : t('ajouterTitre')}</p>
                <label className="text-xs">{t('champs.nom')}</label>
                <Input
                    name="nom"
                    value={nom}
                    onChange={(e) => {
                        setNom(e.target.value);
                        if (!slugTouche) setSlug(slugDe(e.target.value));
                    }}
                />
                <label className="text-xs">{t('champs.slug')}</label>
                <Input
                    name="slug"
                    value={slug}
                    onChange={(e) => {
                        setSlug(e.target.value);
                        setSlugTouche(true);
                    }}
                />
                <label className="text-xs">{t('champs.prix')}</label>
                <Input
                    name="prix"
                    inputMode="decimal"
                    value={prix}
                    onChange={(e) => setPrix(e.target.value)}
                />
                <label className="text-xs">{t('champs.description')}</label>
                <textarea
                    name="description"
                    className="min-h-20 rounded-md border bg-transparent p-2 text-sm"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                />
                <label className="flex items-center gap-2 text-xs">
                    <input
                        type="checkbox"
                        checked={vendable}
                        onChange={(e) => setVendable(e.target.checked)}
                    />
                    {t('champs.vendable')}
                </label>
                <label className="text-xs">{t('champs.statut')}</label>
                <select
                    name="statut"
                    className="rounded-md border bg-transparent p-1.5 text-sm"
                    value={statut}
                    onChange={(e) => setStatut(e.target.value as 'brouillon' | 'publie')}
                >
                    <option value="publie">{t('statuts.publie')}</option>
                    <option value="brouillon">{t('statuts.brouillon')}</option>
                </select>
                <label className="text-xs">{t('champs.image')}</label>
                {image ? <p className="text-muted-foreground truncate text-xs">{image}</p> : null}
                <input
                    type="file"
                    accept="image/*"
                    name="image"
                    className="text-xs"
                    onChange={(e) => void choisirImage(e.target.files?.[0])}
                />
                <div className="mt-2 flex gap-2">
                    <Button type="submit" disabled={occupe || !nom || !slug || !prix}>
                        {occupe ? t('envoi') : t('enregistrer')}
                    </Button>
                    <Button type="button" variant="ghost" onClick={onFini}>
                        {t('annuler')}
                    </Button>
                </div>
            </form>
        );
    },
);

const Commandes = observer(() => {
    const editorEngine = useEditorEngine();
    const t = useTranslations('donnees');
    const q = api.boutique.commandes.useQuery({
        projectId: editorEngine.projectId,
    });
    if (q.error) return <p className="p-3 text-xs text-red-400">{q.error.message}</p>;
    const lignes = q.data?.commandes ?? [];
    if (q.data && lignes.length === 0)
        return <p className="text-muted-foreground p-3 text-xs">{t('aucuneCommande')}</p>;
    return (
        <ul>
            {lignes.map((c) => (
                <li key={c.reference} className="flex items-center gap-2 border-b px-3 py-2">
                    <span className="font-mono text-xs">{c.reference}</span>
                    <span className="text-muted-foreground flex-1 truncate text-xs">
                        {c.client_email ?? ''}
                    </span>
                    <span className="text-xs">{montant(c.total_cents, c.devise)}</span>
                    <span className="text-muted-foreground text-[10px]">{c.etat}</span>
                </li>
            ))}
        </ul>
    );
});

const Clients = observer(() => {
    const editorEngine = useEditorEngine();
    const t = useTranslations('donnees');
    const q = api.boutique.clients.useQuery({
        projectId: editorEngine.projectId,
    });
    if (q.error) return <p className="p-3 text-xs text-red-400">{q.error.message}</p>;
    const lignes = q.data?.clients ?? [];
    if (q.data && lignes.length === 0)
        return <p className="text-muted-foreground p-3 text-xs">{t('aucunClient')}</p>;
    return (
        <ul>
            {lignes.map((c) => (
                <li key={c.adresse} className="flex items-center gap-2 border-b px-3 py-2">
                    <span className="flex-1 truncate text-xs">{c.nom ?? c.adresse}</span>
                    <span className="text-muted-foreground text-[10px]">
                        {t('compteClient', {
                            commandes: c.nombre_commandes,
                            demandes: c.nombre_demandes,
                        })}
                    </span>
                </li>
            ))}
        </ul>
    );
});

const Utilisateurs = observer(() => {
    const editorEngine = useEditorEngine();
    const t = useTranslations('donnees');
    const q = api.boutique.utilisateurs.useQuery({
        projectId: editorEngine.projectId,
    });
    if (q.error) return <p className="p-3 text-xs text-red-400">{q.error.message}</p>;
    const lignes = q.data?.utilisateurs ?? [];
    if (q.data && lignes.length === 0)
        return <p className="text-muted-foreground p-3 text-xs">{t('aucunUtilisateur')}</p>;
    return (
        <ul>
            {lignes.map((u) => (
                <li key={u.email} className="border-b px-3 py-2 text-xs">
                    {u.email}
                </li>
            ))}
        </ul>
    );
});
