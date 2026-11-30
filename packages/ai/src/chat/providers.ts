import type { LanguageModel } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';

import type { InitialModelPayload } from '@onlook/models';
import { IaCodeErreur, LLMProvider, MODEL_MAX_TOKENS } from '@onlook/models';
import { assertNever } from '@onlook/utility';

import type { Initiative } from './ia-hub/identite';
import { IaErreur } from './ia-hub/erreurs';
import { signerIdentiteIa } from './ia-hub/identite';

export { IA_IDENTITE_ISSUER, signerIdentiteIa, type Initiative } from './ia-hub/identite';
export { IaErreur, MESSAGES_IA, traduireErreurIa } from './ia-hub/erreurs';

// Une app ne parle jamais à un fournisseur d'IA : elle passe par le relais du Hub, qui choisit le moteur
// de la personne (clé d'API ou abonnement Claude). Contrat : veridian-hub/docs/MON-IA.md.
export interface ConfigRelaisHub {
    hubUrl: string; // VERIDIAN_HUB_URL, sans slash final
    cleFournisseur: string; // IA_FOURNISSEUR_CLE, en Authorization Bearer
    secretIdentite: string; // IA_IDENTITE_SECRET, HS256 (32 octets minimum)
}

// Identité de la personne et du fil, pour une requête. Le JWT est signé à chaque appel HTTP.
export interface IaContexte {
    hubUserId: string;
    workspaceId: string;
    fil: string;
}

export interface ModelConfig {
    model: LanguageModel;
    maxOutputTokens: number;
}

export function lireConfigRelais(
    env: Record<string, string | undefined> = process.env,
): ConfigRelaisHub {
    // Interrupteur : éteint par défaut. Aucun appel au Hub tant qu'il n'est pas « actif ».
    if (env.IA_RELAIS !== 'actif') throw new IaErreur(IaCodeErreur.SANS_MOTEUR);
    const hubUrl = env.VERIDIAN_HUB_URL?.replace(/\/+$/, '');
    const cleFournisseur = env.IA_FOURNISSEUR_CLE;
    const secretIdentite = env.IA_IDENTITE_SECRET;
    if (!hubUrl) throw new Error('VERIDIAN_HUB_URL must be set');
    if (!cleFournisseur) throw new Error('IA_FOURNISSEUR_CLE must be set');
    if (!secretIdentite) throw new Error('IA_IDENTITE_SECRET must be set');
    return { hubUrl, cleFournisseur, secretIdentite };
}

export function audienceRelais(hubUrl: string): string {
    return `${hubUrl}/api/ia/v1`;
}

// Abonnement Claude (Robert, 30/11) : « à l'initiative de l'user et jamais en automation ». Chaque appel déclare son
// initiative, et aucun appel ne se réessaie côté app (maxRetries: 0 partout, garde test/ia-hub/initiative.test.ts).
export function initModel({
    provider,
    model,
    contexte,
    initiative,
    config,
}: InitialModelPayload & {
    contexte: IaContexte;
    initiative: Initiative;
    config?: ConfigRelaisHub;
}): ModelConfig {
    switch (provider) {
        case LLMProvider.VERIDIAN_HUB:
            return {
                model: fournisseurHub(contexte, config ?? lireConfigRelais(), initiative).chatModel(
                    model,
                ),
                maxOutputTokens: MODEL_MAX_TOKENS[model],
            };
        default:
            assertNever(provider);
    }
}

// Fournisseur compatible OpenAI pointé sur le relais du Hub. Un JWT neuf part à chaque requête HTTP
// (jti à usage unique : une nouvelle tentative du SDK ne rejoue jamais la même assertion).
export function fournisseurHub(
    contexte: IaContexte,
    config: ConfigRelaisHub,
    initiative: Initiative,
) {
    const base = audienceRelais(config.hubUrl);
    return createOpenAICompatible({
        name: 'veridian-hub',
        baseURL: base,
        apiKey: config.cleFournisseur,
        fetch: (async (input, init) => {
            const entetes = new Headers(init?.headers);
            entetes.set(
                'X-Veridian-Ia-Identite',
                signerIdentiteIa({
                    secret: config.secretIdentite,
                    audience: base,
                    workspaceId: contexte.workspaceId,
                    hubUserId: contexte.hubUserId,
                    fil: contexte.fil,
                    initiative,
                }),
            );
            return fetch(input, { ...init, headers: entetes });
        }) as typeof fetch,
    });
}
