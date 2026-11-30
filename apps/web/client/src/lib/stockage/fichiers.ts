/**
 * Fichiers de l'app (aperçus de projet) en table Postgres `fichiers`, servis par /api/fichiers. Pas de S3, pas de service
 * tiers. La règle d'accès est un prédicat pur, testé à part.
 */
import { fichiers } from '@onlook/db';
import { and, eq } from 'drizzle-orm';
import type { Base } from '@/lib/auth/session';

export const TAILLE_MAX_FICHIER = 10 * 1024 * 1024;

/** Types acceptés. Pas de SVG : un SVG servi par l'app peut porter du script. */
export const TYPES_FICHIER = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;

export type FichierLu = {
    bucket: string;
    chemin: string;
    type: string;
    contenu: Buffer;
    public: boolean;
    projectId: string | null;
    proprietaireId: string | null;
};

export async function ecrireFichier(
    base: Base,
    f: {
        bucket: string;
        chemin: string;
        type: string;
        contenu: Buffer;
        projectId?: string | null;
        proprietaireId?: string | null;
        public?: boolean;
    },
): Promise<{ chemin: string }> {
    if (!(TYPES_FICHIER as readonly string[]).includes(f.type)) throw new Error(`type refusé : ${f.type}`);
    if (f.contenu.byteLength > TAILLE_MAX_FICHIER) throw new Error('fichier trop volumineux');
    const maintenant = new Date();
    const valeurs = {
        type: f.type,
        taille: f.contenu.byteLength,
        contenu: f.contenu,
        public: f.public ?? false,
        projectId: f.projectId ?? null,
        proprietaireId: f.proprietaireId ?? null,
        createdAt: maintenant,
    };
    const [ligne] = await base
        .insert(fichiers)
        .values({ bucket: f.bucket, chemin: f.chemin, ...valeurs })
        .onConflictDoUpdate({ target: [fichiers.bucket, fichiers.chemin], set: valeurs })
        .returning({ chemin: fichiers.chemin });
    if (!ligne) throw new Error('écriture du fichier sans retour');
    return ligne;
}

export async function lireFichier(base: Base, bucket: string, chemin: string): Promise<FichierLu | null> {
    const [ligne] = await base
        .select()
        .from(fichiers)
        .where(and(eq(fichiers.bucket, bucket), eq(fichiers.chemin, chemin)))
        .limit(1);
    return ligne ?? null;
}

/**
 * Qui peut lire ce fichier : tout le monde si `public` ; sinon il faut une session, et un accès au projet s'il y en a un,
 * ou être le propriétaire. Sans session, un fichier privé est refusé.
 */
export async function peutLireFichier(
    f: Pick<FichierLu, 'public' | 'projectId' | 'proprietaireId'>,
    user: { id: string } | null,
    accesProjet: (projectId: string, userId: string) => Promise<boolean>,
): Promise<boolean> {
    if (f.public) return true;
    if (!user) return false;
    if (f.projectId) return accesProjet(f.projectId, user.id);
    return f.proprietaireId === user.id;
}
