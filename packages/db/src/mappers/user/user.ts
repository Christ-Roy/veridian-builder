import type { User } from '@onlook/models';
import type { User as DbUser } from '../../schema';

// Pas de `toDbUser` : les copies d'utilisateurs sont écrites par le callback OIDC (lib/auth/utilisateur.ts), jamais depuis le modèle.

export const fromDbUser = (user: DbUser): User => {
    return {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        displayName: user.displayName,
        email: user.email,
        avatarUrl: user.avatarUrl,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        stripeCustomerId: user.stripeCustomerId,
        githubInstallationId: user.githubInstallationId,
    };
};