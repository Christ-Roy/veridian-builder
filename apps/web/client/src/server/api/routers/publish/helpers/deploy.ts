import { trackEvent } from '@/utils/analytics/server.ts';
import { deployments, type Deployment, type DrizzleDb } from '@onlook/db';
import {
    DeploymentStatus,
    DeploymentType,
} from '@onlook/models';
import { TRPCError } from '@trpc/server';
import { randomUUID } from 'crypto';
import { hebergementEnRemplacement } from '../../domain/hebergeur-indisponible';
import type { FichierPublication } from '../fichier';

// Publication en cours de remplacement : l'ancien hébergeur (Freestyle) est retiré.
export const deployFreestyle = async (
    _params: {
        files: Record<string, FichierPublication>,
        urls: string[],
        envVars?: Record<string, string>,
    }
): Promise<{ success: boolean; message?: string }> => {
    return hebergementEnRemplacement();
};


export async function createDeployment({
    db,
    projectId,
    type,
    userId,
    sandboxId,
    buildScript,
    buildFlags,
    envVars,
}: {
    db: DrizzleDb;
    projectId: string;
    type: DeploymentType;
    userId: string;
    sandboxId: string;
    buildScript?: string;
    buildFlags?: string;
    envVars?: Record<string, string>;
}): Promise<Deployment> {
    const [deployment] = await db.insert(deployments).values({
        id: randomUUID(),
        projectId,
        sandboxId,
        type,
        buildScript,
        buildFlags,
        envVars,
        status: DeploymentStatus.PENDING,
        requestedBy: userId,
        message: 'Creating deployment...',
        progress: 0,
    }).returning();

    if (!deployment) {
        throw new TRPCError({
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Failed to create deployment',
        });
    }

    trackEvent({
        distinctId: userId,
        event: 'user_deployed_project',
        properties: {
            type,
            projectId,
            deploymentId: deployment.id,
        },
    });

    return deployment;
}
