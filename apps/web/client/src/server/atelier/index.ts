/**
 * Branchement de l'atelier côté serveur. Variables (posées dans la Variable Nomad `nomad/jobs/builder`, jamais dans le dépôt) :
 *   ATELIER_SECRET          secret maître, dérive la clé de chaque projet (HMAC)
 *   ATELIER_DEMON_URL_MODELE  adresse du démon, `{projet}` remplacé (ex. https://a-{projet}.<APERCU_DOMAINE>)
 *   APERCU_DOMAINE          domaine de l'aperçu (p-<projet>.<domaine>)
 *   ATELIER_NAMESPACE       facultatif, défaut `builder`
 * NOMAD_SECRETS_DIR et NOMAD_TOKEN sont posés par Nomad à la tâche (identité de tâche).
 * Sans l'ensemble, `orchestrateurDepuisEnv()` rend null et l'éditeur affiche « aperçu bientôt disponible ».
 */
import { randomUUID } from 'node:crypto';

import { configAtelierDepuisEnv, Orchestrateur } from './orchestrateur';
import { clientTaskApi } from './taskapi';

export { atelierOuvert, refusAteliersSimultanes } from './porte';
export { atelierOuvertPour, niveauPour, refusOuvertureAtelier } from './porte-utilisateur';
export { ateliersAPurger, purgerAteliers, type LignePurge } from './purge';
export {
    AtelierIndisponible,
    AtelierRefuse,
    Orchestrateur,
    ProjetInvalide,
    type SessionAtelier,
} from './orchestrateur';

export function orchestrateurDepuisEnv(): Orchestrateur | null {
    const config = configAtelierDepuisEnv(process.env);
    if (!config) return null;
    return new Orchestrateur(config, clientTaskApi({ socket: config.socket, jeton: config.jeton }));
}

/** URL publique de l'aperçu d'un projet, ou null si l'atelier n'est pas configuré. */
export function urlApercu(projet: string): string | null {
    const domaine = process.env.APERCU_DOMAINE;
    if (!domaine || !configAtelierDepuisEnv(process.env)) return null;
    return `https://p-${projet}.${domaine}`;
}

/** Projet sans atelier : identifiant vide, l'éditeur affiche « aperçu bientôt disponible ». */
export const SANS_ATELIER = { sandboxId: '', previewUrl: '' };

/**
 * Atelier vide pour un nouveau projet (gabarit, branche vide) : l'identifiant suffit, le démon copie le gabarit
 * au premier démarrage. Sans configuration, ou compte hors porte (`ouvert` faux) : SANS_ATELIER.
 */
export function nouveauProjetVide(ouvert: boolean): { sandboxId: string; previewUrl: string } {
    if (!ouvert || !orchestrateurDepuisEnv()) return SANS_ATELIER;
    const sandboxId = randomUUID();
    return { sandboxId, previewUrl: urlApercu(sandboxId) ?? '' };
}
