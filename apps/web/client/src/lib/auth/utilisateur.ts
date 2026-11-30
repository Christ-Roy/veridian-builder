import { users } from '@onlook/db';
import { extractNames } from '@onlook/utility';
import type { Base } from './session';
import type { ClaimsConnexion } from './oidc';

/**
 * Copie locale de l'utilisateur, alimentée par le Hub à chaque connexion (CONTRAT-HUB §3.8). Clé = `sub` du Hub. Jamais de
 * création d'identité ici : le compte existe au Hub, ceci n'en recopie que email, nom et organisations.
 */
export async function synchroniserUtilisateur(base: Base, c: ClaimsConnexion, maintenant: Date = new Date()) {
    const nomComplet = c.nom ?? '';
    const { firstName, lastName } = extractNames(nomComplet);
    const valeurs = {
        email: c.email,
        displayName: nomComplet || null,
        firstName: firstName || null,
        lastName: lastName || null,
        orgs: c.orgs,
        dernierAcces: maintenant,
        updatedAt: maintenant,
    };
    const [ligne] = await base
        .insert(users)
        .values({ id: c.sub, ...valeurs, createdAt: maintenant })
        .onConflictDoUpdate({ target: users.id, set: valeurs })
        .returning();
    return ligne;
}
