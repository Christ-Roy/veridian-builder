import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import type { DrizzleDb } from '@onlook/db';
import { boutiques } from '@onlook/db';

import type { CodeErreurBoutique } from '@/server/boutique/connecteur';
import { env } from '@/env';
import {
    boutiquesConfigurees,
    chiffrer,
    CleMaitreAbsente,
    cleMaitreDepuisEnv,
    dechiffrer,
} from '@/server/boutique/chiffre';
import {
    ConnecteurBoutique,
    ErreurBoutique,
    originesAutorisees,
    verifierOrigine,
} from '@/server/boutique/connecteur';
import { pourAffichage, produitCreation, produitModification } from '@/server/boutique/contrat';
import { ACCUEIL_BOUTIQUE, GABARITS, instantane } from '@/server/boutique/gabarit';
import { createTRPCRouter, protectedProcedure } from '../../trpc';
import { verifyProjectAccess } from '../project/helper';

const CODES_TRPC: Record<CodeErreurBoutique, TRPCError['code']> = {
    origine_refusee: 'BAD_REQUEST',
    cle_refusee: 'FORBIDDEN',
    introuvable: 'NOT_FOUND',
    slug_pris: 'CONFLICT',
    modifie_ailleurs: 'CONFLICT',
    validation: 'BAD_REQUEST',
    debit: 'TOO_MANY_REQUESTS',
    indisponible: 'INTERNAL_SERVER_ERROR',
    hors_contrat: 'INTERNAL_SERVER_ERROR',
};

/** Traduit les erreurs de la boutique en erreurs tRPC lisibles (le message s'affiche tel quel dans le panneau). */
async function avecErreurs<T>(action: () => Promise<T>): Promise<T> {
    try {
        return await action();
    } catch (e) {
        if (e instanceof ErreurBoutique) {
            const suffixe = e.champs.length ? ` (${e.champs.join(', ')})` : '';
            throw new TRPCError({
                code: CODES_TRPC[e.code],
                message: `${e.message}${suffixe}`,
                cause: e,
            });
        }
        if (e instanceof CleMaitreAbsente) {
            throw new TRPCError({
                code: 'PRECONDITION_FAILED',
                message: 'boutiques non configurées sur ce serveur',
            });
        }
        throw e;
    }
}

interface Utilisateur {
    id: string;
    email: string;
}

async function connecteurDuProjet(
    db: DrizzleDb,
    user: Utilisateur,
    projectId: string,
): Promise<ConnecteurBoutique> {
    await verifyProjectAccess(db, user.id, projectId);
    const b = await db.query.boutiques.findFirst({
        where: eq(boutiques.projetId, projectId),
    });
    if (!b)
        throw new TRPCError({
            code: 'NOT_FOUND',
            message: 'aucune boutique reliée à ce projet',
        });
    // La borne s'applique aussi à la relecture : une origine retirée de la liste cesse aussitôt d'être appelée.
    const origine = verifierOrigine(b.apiUrl, originesAutorisees(env.BOUTIQUES_API_AUTORISEES));
    return new ConnecteurBoutique({
        origine,
        clePublique: b.clePublique,
        clePrivee: dechiffrer(cleMaitreDepuisEnv(env), b.clePriveeChiffree),
        acteur: `${user.id} ${user.email}`,
    });
}

/** Instantané d'affichage à écrire dans le projet après chaque écriture : publiés seulement. */
async function donneesDuProjet(c: ConnecteurBoutique): Promise<string> {
    return instantane(pourAffichage(await c.tousLesProduits()));
}

const projet = z.object({ projectId: z.string().uuid() });
const curseur = projet.extend({ apres: z.string().max(200).optional() });

export const boutiqueRouter = createTRPCRouter({
    etat: protectedProcedure.input(projet).query(async ({ ctx, input }) => {
        await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
        const configuree = boutiquesConfigurees(env);
        const b = await ctx.db.query.boutiques.findFirst({
            where: eq(boutiques.projetId, input.projectId),
        });
        return {
            configuree,
            reliee: Boolean(b),
            site: b?.site ?? null,
            apiUrl: b?.apiUrl ?? null,
        };
    }),

    /** Relie le projet à une boutique. La clé est éprouvée par une vraie lecture avant d'être gardée. */
    relier: protectedProcedure
        .input(
            projet.extend({
                apiUrl: z.string().url().max(300),
                site: z
                    .string()
                    .trim()
                    .min(1)
                    .max(80)
                    .regex(/^[a-z0-9][a-z0-9-]*$/),
                clePublique: z.string().min(16).max(256),
                clePrivee: z.string().min(16).max(256),
            }),
        )
        .mutation(async ({ ctx, input }) =>
            avecErreurs(async () => {
                await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
                const maitre = cleMaitreDepuisEnv(env);
                const origine = verifierOrigine(
                    input.apiUrl,
                    originesAutorisees(env.BOUTIQUES_API_AUTORISEES),
                );
                const c = new ConnecteurBoutique({
                    origine,
                    clePublique: input.clePublique,
                    clePrivee: input.clePrivee,
                    acteur: `${ctx.user.id} ${ctx.user.email}`,
                });
                await c.listerProduits();
                const valeurs = {
                    apiUrl: origine,
                    site: input.site,
                    clePublique: input.clePublique,
                    clePriveeChiffree: chiffrer(maitre, input.clePrivee),
                    relieeParId: ctx.user.id,
                    updatedAt: new Date(),
                };
                await ctx.db
                    .insert(boutiques)
                    .values({ projetId: input.projectId, ...valeurs })
                    .onConflictDoUpdate({ target: boutiques.projetId, set: valeurs });
                return {
                    site: input.site,
                    apiUrl: origine,
                    gabarits: GABARITS,
                    accueil: ACCUEIL_BOUTIQUE,
                    donnees: await donneesDuProjet(c),
                };
            }),
        ),

    delier: protectedProcedure.input(projet).mutation(async ({ ctx, input }) => {
        await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
        await ctx.db.delete(boutiques).where(eq(boutiques.projetId, input.projectId));
        return { ok: true };
    }),

    /** Gabarits et instantané courant, pour (re)poser les fichiers de la boutique dans le projet. */
    fichiers: protectedProcedure.input(projet).query(async ({ ctx, input }) =>
        avecErreurs(async () => {
            const c = await connecteurDuProjet(ctx.db, ctx.user, input.projectId);
            return { gabarits: GABARITS, accueil: ACCUEIL_BOUTIQUE, donnees: await donneesDuProjet(c) };
        }),
    ),

    produits: protectedProcedure
        .input(curseur)
        .query(async ({ ctx, input }) =>
            avecErreurs(async () =>
                (await connecteurDuProjet(ctx.db, ctx.user, input.projectId)).listerProduits(
                    input.apres,
                ),
            ),
        ),

    creerProduit: protectedProcedure
        .input(projet.extend({ produit: produitCreation }))
        .mutation(async ({ ctx, input }) =>
            avecErreurs(async () => {
                const c = await connecteurDuProjet(ctx.db, ctx.user, input.projectId);
                const produit = await c.creerProduit(input.produit);
                return { produit, donnees: await donneesDuProjet(c) };
            }),
        ),

    modifierProduit: protectedProcedure
        .input(
            projet.extend({
                id: z.string().min(1).max(100),
                modification: produitModification,
            }),
        )
        .mutation(async ({ ctx, input }) =>
            avecErreurs(async () => {
                const c = await connecteurDuProjet(ctx.db, ctx.user, input.projectId);
                const produit = await c.modifierProduit(input.id, input.modification);
                return { produit, donnees: await donneesDuProjet(c) };
            }),
        ),

    commandes: protectedProcedure
        .input(curseur)
        .query(async ({ ctx, input }) =>
            avecErreurs(async () =>
                (await connecteurDuProjet(ctx.db, ctx.user, input.projectId)).listerCommandes(
                    input.apres,
                ),
            ),
        ),

    clients: protectedProcedure
        .input(curseur)
        .query(async ({ ctx, input }) =>
            avecErreurs(async () =>
                (await connecteurDuProjet(ctx.db, ctx.user, input.projectId)).listerClients(
                    input.apres,
                ),
            ),
        ),

    utilisateurs: protectedProcedure
        .input(projet)
        .query(async ({ ctx, input }) =>
            avecErreurs(async () =>
                (await connecteurDuProjet(ctx.db, ctx.user, input.projectId)).listerUtilisateurs(),
            ),
        ),
});
