import { TRPCError } from '@trpc/server';
import { generateText } from 'ai';
import { and, count, eq, ne } from 'drizzle-orm';
import { z } from 'zod';

import type { Canvas, UserCanvas } from '@onlook/db';
import { initModel } from '@onlook/ai';
import { STORAGE_BUCKETS } from '@onlook/constants';
import {
    branches,
    canvases,
    conversations,
    createDefaultBranch,
    createDefaultCanvas,
    createDefaultConversation,
    createDefaultFrame,
    createDefaultUserCanvas,
    DefaultFrameType,
    frames,
    fromDbCanvas,
    fromDbFrame,
    fromDbProject,
    projectCreateRequestInsertSchema,
    projectCreateRequests,
    projectInsertSchema,
    projects,
    projectUpdateSchema,
    toDbPreviewImg,
    userCanvases,
    userProjects,
} from '@onlook/db';
import { compressImageServer } from '@onlook/image-server';
import { IA_MODELES, LLMProvider, ProjectCreateRequestStatus, ProjectRole } from '@onlook/models';
import { getScreenshotPath } from '@onlook/utility';

import { depasse, PLANS } from '@/lib/plans';
import { ecrireFichier } from '@/lib/stockage/fichiers';
import { createTRPCRouter, protectedProcedure } from '@/server/api/trpc';
import { orchestrateurDepuisEnv, purgerAteliers } from '@/server/atelier';
import { contexteIaDe } from '@/server/ia/contexte';
import { niveauDeUtilisateur } from '@/server/publication/plans';
import { trackEvent } from '@/utils/analytics/server';
import { projectCreateRequestRouter } from './createRequest';
import { poserEspaceSiVide } from './espace';
import { fork } from './fork';
import { verifyProjectAccess, verifyProjectOwner } from './helper';

export const projectRouter = createTRPCRouter({
    hasAccess: protectedProcedure
        .input(z.object({ projectId: z.string() }))
        .query(async ({ ctx, input }) => {
            const user = ctx.user;
            const project = await ctx.db.query.projects.findFirst({
                where: eq(projects.id, input.projectId),
                with: {
                    userProjects: {
                        where: eq(userProjects.userId, user.id),
                    },
                },
            });
            return !!project && project.userProjects.length > 0;
        }),
    createRequest: projectCreateRequestRouter,
    captureScreenshot: protectedProcedure
        .input(z.object({ projectId: z.string() }))
        .mutation(async ({ ctx, input }) => {
            try {
                await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
                // Capture serveur retirée avec Firecrawl (aucun service tiers) : la vignette
                // reste inchangée. Remplacement à trancher (navigateur propre, lot à venir).
                throw new Error(
                    'Capture de la vignette désactivée : le service de capture a été retiré',
                );
            } catch (error) {
                console.error('Error capturing project screenshot:', error);
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Unknown error',
                };
            }
        }),
    list: protectedProcedure
        .input(
            z
                .object({
                    limit: z.number().optional(),
                    excludeProjectId: z.string().optional(),
                })
                .optional(),
        )
        .query(async ({ ctx, input }) => {
            const fetchedUserProjects = await ctx.db.query.userProjects.findMany({
                where: input?.excludeProjectId
                    ? and(
                          eq(userProjects.userId, ctx.user.id),
                          ne(userProjects.projectId, input.excludeProjectId),
                      )
                    : eq(userProjects.userId, ctx.user.id),
                with: {
                    project: true,
                },
                limit: input?.limit,
            });
            return fetchedUserProjects
                .map((userProject) => fromDbProject(userProject.project))
                .sort(
                    (a, b) =>
                        new Date(b.metadata.updatedAt).getTime() -
                        new Date(a.metadata.updatedAt).getTime(),
                );
        }),
    get: protectedProcedure
        .input(z.object({ projectId: z.string() }))
        .query(async ({ ctx, input }) => {
            await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
            const project = await ctx.db.query.projects.findFirst({
                where: eq(projects.id, input.projectId),
            });
            if (!project) {
                console.error('project not found');
                return null;
            }
            await poserEspaceSiVide(ctx.db, ctx.user, project.id, project.hubTenantId);
            return fromDbProject(project);
        }),
    getProjectWithCanvas: protectedProcedure
        .input(z.object({ projectId: z.string() }))
        .query(async ({ ctx, input }) => {
            await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
            const project = await ctx.db.query.projects.findFirst({
                where: eq(projects.id, input.projectId),
                with: {
                    canvas: {
                        with: {
                            frames: true,
                            userCanvases: {
                                where: eq(userCanvases.userId, ctx.user.id),
                            },
                        },
                    },
                },
            });
            if (!project) {
                console.error('project not found');
                return null;
            }
            const canvas: Canvas = project.canvas ?? createDefaultCanvas(project.id);
            const userCanvas: UserCanvas =
                project.canvas?.userCanvases[0] ?? createDefaultUserCanvas(ctx.user.id, canvas.id);

            return {
                project: fromDbProject(project),
                userCanvas: fromDbCanvas(userCanvas),
                frames: project.canvas?.frames.map(fromDbFrame) ?? [],
            };
        }),
    create: protectedProcedure
        .input(
            z.object({
                project: projectInsertSchema,
                userId: z.string(),
                sandboxId: z.string(),
                sandboxUrl: z.string(),
                creationData: projectCreateRequestInsertSchema
                    .omit({
                        projectId: true,
                    })
                    .optional(),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            // Limite de projets du plan (lib/plans.ts) : seuls les projets dont l'utilisateur est propriétaire comptent.
            const niveau = await niveauDeUtilisateur(
                ctx.db,
                ctx.user.orgs.map((o) => o.id),
            );
            const [ligne] = await ctx.db
                .select({ total: count() })
                .from(userProjects)
                .where(
                    and(
                        eq(userProjects.userId, ctx.user.id),
                        eq(userProjects.role, ProjectRole.OWNER),
                    ),
                );
            if (depasse(niveau, 'projets', Number(ligne?.total ?? 0))) {
                throw new TRPCError({
                    code: 'FORBIDDEN',
                    message: `Limite de ${PLANS[niveau].projets} projets atteinte pour le plan ${niveau}`,
                });
            }

            return await ctx.db.transaction(async (tx) => {
                // 1. Insert the new project
                // Espace Hub : l'organisation de la session (même source que contexteIaDe), jamais une valeur du client.
                const [newProject] = await tx
                    .insert(projects)
                    .values({ ...input.project, hubTenantId: ctx.user.orgs[0]?.id ?? null })
                    .returning();
                if (!newProject) {
                    throw new Error('Failed to create project in database');
                }

                // 2. Create the default branch
                const newBranch = createDefaultBranch({
                    projectId: newProject.id,
                    sandboxId: input.sandboxId,
                });
                await tx.insert(branches).values(newBranch);

                // 3. Create the association in the junction table
                await tx.insert(userProjects).values({
                    userId: input.userId,
                    projectId: newProject.id,
                    role: ProjectRole.OWNER,
                });

                // 4. Create the default canvas
                const newCanvas = createDefaultCanvas(newProject.id);
                await tx.insert(canvases).values(newCanvas);

                const newUserCanvas = createDefaultUserCanvas(input.userId, newCanvas.id, {
                    x: '120',
                    y: '120',
                    scale: '0.56',
                });
                await tx.insert(userCanvases).values(newUserCanvas);

                // 5. Create the default frame
                const desktopFrame = createDefaultFrame({
                    canvasId: newCanvas.id,
                    branchId: newBranch.id,
                    url: input.sandboxUrl,
                    type: DefaultFrameType.DESKTOP,
                });
                await tx.insert(frames).values(desktopFrame);

                // 6. Create the default chat conversation
                await tx.insert(conversations).values(createDefaultConversation(newProject.id));

                // 7. Create the creation request
                if (input.creationData) {
                    await tx.insert(projectCreateRequests).values({
                        ...input.creationData,
                        status: ProjectCreateRequestStatus.PENDING,
                        projectId: newProject.id,
                    });
                }

                trackEvent({
                    distinctId: input.userId,
                    event: 'user_create_project',
                    properties: {
                        projectId: newProject.id,
                    },
                });
                return newProject;
            });
        }),
    fork,
    generateName: protectedProcedure
        .input(
            z.object({
                prompt: z.string(),
            }),
        )
        .mutation(async ({ ctx, input }): Promise<string> => {
            try {
                const { model } = initModel({
                    provider: LLMProvider.VERIDIAN_HUB,
                    model: IA_MODELES.AUTO,
                    contexte: contexteIaDe(ctx.user),
                    // Appel décidé par l'app (titre, nom, suggestions) : automatique, refusé en mode abonnement.
                    initiative: 'automatique',
                });

                const MAX_NAME_LENGTH = 50;
                const result = await generateText({
                    maxRetries: 0,
                    model,
                    prompt: `Generate a concise and meaningful project name (2-4 words maximum) that reflects the main purpose or theme of the project based on user's creation prompt. Generate only the project name, nothing else. Keep it short and descriptive. User's creation prompt: <prompt>${input.prompt}</prompt>`,
                    maxOutputTokens: 50,
                });

                const generatedName = result.text.trim();
                if (
                    generatedName &&
                    generatedName.length > 0 &&
                    generatedName.length <= MAX_NAME_LENGTH
                ) {
                    return generatedName;
                }

                return 'New Project';
            } catch (error) {
                console.error('Error generating project name:', error);
                return 'New Project';
            }
        }),
    delete: protectedProcedure
        .input(z.object({ id: z.string() }))
        .mutation(async ({ ctx, input }) => {
            // Ateliers du projet relevés avant la suppression (les branches partent en cascade avec la ligne).
            const ateliers = await ctx.db.transaction(async (tx) => {
                await verifyProjectOwner(tx, ctx.user.id, input.id);
                const projet = await tx.query.projects.findFirst({
                    where: eq(projects.id, input.id),
                });
                const lesBranches = await tx.query.branches.findMany({
                    where: eq(branches.projectId, input.id),
                });
                await tx.delete(userProjects).where(eq(userProjects.projectId, input.id));
                await tx.delete(projects).where(eq(projects.id, input.id));
                return [projet?.sandboxId, ...lesBranches.map((b) => b.sandboxId)];
            });
            // Après coup et SANS attendre : arrêter l'atelier puis purger prend jusqu'à une minute (30/11 : la suppression
            // dépassait 30 s côté navigateur). La suppression ne dépend jamais de Nomad ; chaque échec est journalisé
            // (`atelier-purge`, code echec), la purge est rejouable.
            void purgerAteliers(orchestrateurDepuisEnv(), ateliers);
        }),
    getPreviewProjects: protectedProcedure
        .input(z.object({ userId: z.string() }))
        .query(async ({ ctx, input }) => {
            // A user may only list their own preview projects — the userId is
            // part of the input schema for backwards-compat client shape, but
            // is not trusted; the session's own id is the authorization source.
            if (input.userId !== ctx.user.id) {
                throw new TRPCError({ code: 'UNAUTHORIZED', message: 'Unauthorized' });
            }
            const projects = await ctx.db.query.userProjects.findMany({
                where: eq(userProjects.userId, input.userId),
                with: {
                    project: true,
                },
            });
            return projects.map((project) => fromDbProject(project.project));
        }),
    update: protectedProcedure.input(projectUpdateSchema).mutation(async ({ ctx, input }) => {
        await verifyProjectAccess(ctx.db, ctx.user.id, input.id);
        const [updatedProject] = await ctx.db
            .update(projects)
            .set({
                ...input,
                updatedAt: new Date(),
            })
            .where(eq(projects.id, input.id))
            .returning();
        if (!updatedProject) {
            throw new Error('Project not found');
        }
        return fromDbProject(updatedProject);
    }),
    addTag: protectedProcedure
        .input(
            z.object({
                projectId: z.string(),
                tag: z.string(),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
            const project = await ctx.db.query.projects.findFirst({
                where: eq(projects.id, input.projectId),
            });

            if (!project) {
                throw new Error('Project not found');
            }

            const currentTags = project.tags ?? [];
            const newTags = currentTags.includes(input.tag)
                ? currentTags
                : [...currentTags, input.tag];

            await ctx.db
                .update(projects)
                .set({
                    tags: newTags,
                    updatedAt: new Date(),
                })
                .where(eq(projects.id, input.projectId));

            return { success: true, tags: newTags };
        }),
    removeTag: protectedProcedure
        .input(
            z.object({
                projectId: z.string(),
                tag: z.string(),
            }),
        )
        .mutation(async ({ ctx, input }) => {
            await verifyProjectAccess(ctx.db, ctx.user.id, input.projectId);
            const project = await ctx.db.query.projects.findFirst({
                where: eq(projects.id, input.projectId),
            });

            if (!project) {
                throw new Error('Project not found');
            }

            const currentTags = project.tags ?? [];
            const newTags = currentTags.filter((tag) => tag !== input.tag);

            await ctx.db
                .update(projects)
                .set({
                    tags: newTags,
                    updatedAt: new Date(),
                })
                .where(eq(projects.id, input.projectId));

            return { success: true, tags: newTags };
        }),
});
