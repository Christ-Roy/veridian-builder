import { TRPCError } from '@trpc/server';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { branches, projects } from '@onlook/db';

import {
    AtelierIndisponible,
    AtelierRefuse,
    nouveauProjetVide,
    orchestrateurDepuisEnv,
    ProjetInvalide,
    SANS_ATELIER,
    type Orchestrateur,
    urlApercu,
} from '@/server/atelier';
import { droits } from '@/lib/plans';
import { atelierOuvert, atelierOuvertPour, niveauPour, refusOuvertureAtelier } from '@/server/atelier';
import { createTRPCRouter, protectedProcedure } from '../../trpc';
import { verifySandboxAccess } from './helper';

export const BAC_A_SABLE_INDISPONIBLE = 'Bac à sable non configuré : aperçu bientôt disponible';

function orchestrateurOuErreur(): Orchestrateur {
    const orchestrateur = orchestrateurDepuisEnv();
    if (!orchestrateur) {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: BAC_A_SABLE_INDISPONIBLE });
    }
    return orchestrateur;
}

/** Erreurs de l'orchestrateur traduites : Nomad injoignable reste « bientôt disponible », jamais une erreur brute. */
function traduire(e: unknown): never {
    if (e instanceof AtelierIndisponible) {
        throw new TRPCError({ code: 'PRECONDITION_FAILED', message: BAC_A_SABLE_INDISPONIBLE, cause: e });
    }
    if (e instanceof AtelierRefuse) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Atelier refusé par la plateforme', cause: e });
    }
    if (e instanceof ProjetInvalide) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: e.message, cause: e });
    }
    throw e;
}

/** Un identifiant de projet existant (branche ou projet) : il ne se duplique pas sans copie de contenu. */
async function identifiantExistant(db: Parameters<typeof verifySandboxAccess>[0], sandboxId: string): Promise<boolean> {
    const branche = await db.query.branches.findFirst({ where: eq(branches.sandboxId, sandboxId) });
    if (branche) return true;
    const projet = await db.query.projects.findFirst({ where: eq(projects.sandboxId, sandboxId) });
    return !!projet;
}

export const sandboxRouter = createTRPCRouter({
    /** Nouveau projet vide : l'identifiant suffit, le démon remplit le gabarit au premier démarrage. */
    create: protectedProcedure
        .input(
            z.object({
                title: z.string().optional(),
            }),
        )
        .mutation(async ({ ctx }) => nouveauProjetVide(await atelierOuvertPour(ctx.db, ctx.user))),

    start: protectedProcedure
        .input(
            z.object({
                sandboxId: z.string(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            const orchestrateur = orchestrateurOuErreur();
            await verifySandboxAccess(ctx.db, ctx.user.id, input.sandboxId);
            // Porte : un plan sans atelier ne déclenche jamais de dispatch (l'éditeur affiche « bientôt disponible »).
            if (!(await atelierOuvertPour(ctx.db, ctx.user))) {
                throw new TRPCError({ code: 'PRECONDITION_FAILED', message: BAC_A_SABLE_INDISPONIBLE });
            }
            try {
                // Plafond du plan : ateliers allumés en même temps (lib/plans.ts), refus en clair.
                const refus = await refusOuvertureAtelier(ctx.db, ctx.user, input.sandboxId, () =>
                    orchestrateur.vivants(),
                );
                if (refus) throw new TRPCError({ code: 'FORBIDDEN', message: refus });
                return await orchestrateur.demarrer(input.sandboxId);
            } catch (e) {
                traduire(e);
            }
        }),
    /**
     * Lecture seule : plan du compte (plan `builder` du tenant, posé au Hub) et ce qu'il donne. Ne dispatche rien,
     * n'écrit rien.
     */
    porte: protectedProcedure.query(async ({ ctx }) => {
        const niveau = await niveauPour(ctx.db, ctx.user);
        return { ouvert: atelierOuvert(niveau), niveau, droits: droits(niveau) };
    }),
    /** URL de l'aperçu d'un projet, ou null : l'éditeur et les modèles l'ouvrent sans connaître le domaine. */
    apercu: protectedProcedure
        .input(z.object({ sandboxId: z.string() }))
        .query(async ({ input, ctx }) => {
            await verifySandboxAccess(ctx.db, ctx.user.id, input.sandboxId);
            if (!(await atelierOuvertPour(ctx.db, ctx.user))) return { url: null };
            return { url: urlApercu(input.sandboxId) };
        }),
    hibernate: protectedProcedure
        .input(
            z.object({
                sandboxId: z.string(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            await verifySandboxAccess(ctx.db, ctx.user.id, input.sandboxId);
            const orchestrateur = orchestrateurDepuisEnv();
            if (!orchestrateur) return;
            try {
                await orchestrateur.arreter(input.sandboxId);
            } catch (e) {
                traduire(e);
            }
        }),
    fork: protectedProcedure
        .input(
            z.object({
                sandbox: z.object({
                    id: z.string(),
                    port: z.number(),
                }),
                config: z
                    .object({
                        title: z.string().optional(),
                        tags: z.array(z.string()).optional(),
                    })
                    .optional(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            // Sans atelier configuré, ou compte hors porte : pas de fork, la ligne de projet est créée sans identifiant.
            const ouvert = await atelierOuvertPour(ctx.db, ctx.user);
            if (!ouvert || !orchestrateurDepuisEnv()) return SANS_ATELIER;
            // Un gabarit (pas de ligne en base) donne un atelier vide. Dupliquer un projet existant exigerait
            // de copier son contenu : pas encore branché, la copie part sans atelier plutôt que vide en silence.
            const existant = input.sandbox.id ? await identifiantExistant(ctx.db, input.sandbox.id) : false;
            if (existant) {
                await verifySandboxAccess(ctx.db, ctx.user.id, input.sandbox.id);
                return SANS_ATELIER;
            }
            return nouveauProjetVide(ouvert);
        }),
    delete: protectedProcedure
        .input(
            z.object({
                sandboxId: z.string(),
            }),
        )
        .mutation(async ({ input, ctx }) => {
            await verifySandboxAccess(ctx.db, ctx.user.id, input.sandboxId);
            const orchestrateur = orchestrateurDepuisEnv();
            if (!orchestrateur) return;
            try {
                await orchestrateur.arreter(input.sandboxId);
            } catch (e) {
                traduire(e);
            }
        }),
    createFromGitHub: protectedProcedure
        .use(async ({ next }) => {
            orchestrateurOuErreur();
            return next();
        })
        .input(
            z.object({
                repoUrl: z.string(),
                branch: z.string(),
            }),
        )
        .mutation(async () => {
            throw new TRPCError({
                code: 'NOT_IMPLEMENTED',
                message: "Import depuis GitHub pas encore branché sur l'atelier",
            });
        }),
});
