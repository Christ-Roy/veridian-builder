import { describe, expect, it } from 'bun:test';
import { IaCodeErreur } from '@onlook/models';
import { APICallError } from 'ai';
import { MESSAGES_IA, traduireErreurIa } from '../../src/chat/providers';

// Les refus du relais tels que le Hub les renvoie en prod (app/api/ia/v1/chat/completions, 30/11) : statut, code, message.
function refusHub(statut: number, code: string, message: string): APICallError {
    return new APICallError({
        message: `refus ${code}`,
        url: 'https://hub.invalid/api/ia/v1/chat/completions',
        requestBodyValues: {},
        statusCode: statut,
        responseBody: JSON.stringify({ error: { message, type: 'invalid_request_error', code } }),
    });
}

const ABONNEMENT =
    "Veridian Builder ne se branche pas sur votre abonnement Claude : ses outils s'exécutent dans votre navigateur. Branchez une clé d'API (OpenAI, Anthropic, Mistral ou OpenRouter) dans Veridian.";

describe('refus du relais du Hub : jamais d’erreur muette', () => {
    it('abonnement Claude (400) : annonce l’abonnement, ne demande jamais de clé (Robert, 30/11)', () => {
        const e = traduireErreurIa(refusHub(400, 'abonnement_hors_builder', ABONNEMENT));
        expect(e?.code).toBe(IaCodeErreur.ABONNEMENT_HORS_BUILDER);
        expect(e?.message).toContain('abonnement Claude est bien connecté');
        expect(e?.message).not.toMatch(/clé d'API dans|Branchez/);
    });

    it('aucune IA branchée (403) : carte « Connecter Claude » avec le message du Hub', () => {
        const e = traduireErreurIa(refusHub(403, 'pas_de_branchement', "Aucune IA n'est branchée à ce compte Veridian."));
        expect(e?.code).toBe(IaCodeErreur.SANS_MOTEUR);
        expect(e?.message).toBe("Aucune IA n'est branchée à ce compte Veridian.");
    });

    it('modèle hors branchement, renvoyé en 400 par le Hub', () => {
        const e = traduireErreurIa(refusHub(400, 'modele_hors_branchement', 'Votre IA branchée est OpenRouter, ce modèle n’y est pas.'));
        expect(e?.code).toBe(IaCodeErreur.MODELE_HORS_BRANCHEMENT);
        expect(e?.message).toContain('OpenRouter');
    });

    it('plafond du fournisseur (429) et coffre indisponible (503) : messages de l’app', () => {
        expect(traduireErreurIa(refusHub(429, 'fournisseur_plafond', 'x'))?.code).toBe(IaCodeErreur.TROP_DE_DEMANDES);
        const coffre = traduireErreurIa(refusHub(503, 'coffre_indisponible', 'Service momentanément indisponible.'));
        expect(coffre?.code).toBe(IaCodeErreur.INDISPONIBLE);
        expect(coffre?.message).toBe(MESSAGES_IA[IaCodeErreur.INDISPONIBLE]);
    });

    it('clé refusée par le fournisseur (502) : message de l’app, jamais le texte du fournisseur', () => {
        const e = traduireErreurIa(refusHub(502, 'cle_refusee', 'Incorrect API key provided: sk-proj-abc'));
        expect(e?.code).toBe(IaCodeErreur.CLE_REFUSEE);
        expect(e?.message).not.toContain('sk-proj');
    });

    it('assistant éteint au Hub (403 chat_desactive) : « éteint », jamais « pas accès »', () => {
        const e = traduireErreurIa(refusHub(403, 'chat_desactive', "L'assistant est éteint pour cette app."));
        expect(e?.code).toBe(IaCodeErreur.ETEINTE);
        expect(e?.message).toContain('Rallumez');
    });

    it('plafonds du Hub (429) et espace étranger (403) : nommés', () => {
        expect(traduireErreurIa(refusHub(429, 'plafond_jour', 'Trop de questions en peu de temps.'))?.code).toBe(
            IaCodeErreur.TROP_DE_DEMANDES,
        );
        const e = traduireErreurIa(refusHub(403, 'espace_etranger', "Cet espace n'appartient pas à ce membre."));
        expect(e?.code).toBe(IaCodeErreur.ACCES);
        expect(e?.message).toBe("Cet espace n'appartient pas à ce membre.");
    });

    it('code inconnu : message générique qui porte le code, pas un silence', () => {
        const e = traduireErreurIa(refusHub(400, 'nouveau_refus_du_hub', 'peu importe'));
        expect(e?.code).toBe(IaCodeErreur.INCONNUE);
        expect(e?.message).toContain('nouveau_refus_du_hub');
    });
});
