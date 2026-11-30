import { env } from '@/env';
import type { Usage } from '@onlook/models';
import { Icons } from '@onlook/ui/icons';
import { observer } from 'mobx-react-lite';

interface ErrorMessageProps {
    error: Error;
}

interface ErreurChat {
    code: number;
    error: string;
    usage?: Usage;
    iaCode?: string;
}

// Un seul point d'entrée IA : « Connecter Claude », qui renvoie vers le Hub (contrat §5.24.2).
// L'app ne crée jamais de moteur et n'affiche aucun champ de clé ; la clé reste en lien replié.
const URL_HUB = env.NEXT_PUBLIC_VERIDIAN_HUB_URL;
const APP_IA = 'builder';

function lienHub(chemin: 'connecter' | 'cle' | 'rallumer'): string | null {
    if (!URL_HUB || typeof window === 'undefined') return null;
    const retour = encodeURIComponent(window.location.href);
    const requete = chemin === 'connecter'
        ? `connecter=claude&app=${APP_IA}&retour=${retour}`
        : chemin === 'cle'
          ? `cle=1&app=${APP_IA}&retour=${retour}`
          : `app=${APP_IA}&retour=${retour}`;
    return `${URL_HUB}/dashboard/ia?${requete}`;
}

const CarteConnecterClaude = ({ message }: { message: string }) => {
    const lienConnecter = lienHub('connecter');
    const lienCle = lienHub('cle');
    return (
        <div className="flex w-full flex-col items-center justify-center gap-2 px-4 pb-4 text-small">
            <div className="flex w-full flex-row items-center justify-center gap-2 p-2 text-red">
                <Icons.ExclamationTriangle className="w-6" />
                <p className="w-5/6 text-wrap overflow-auto">{message}</p>
            </div>
            {lienConnecter && (
                <a
                    data-veridian-ia="connecter-claude"
                    href={lienConnecter}
                    className="w-full mx-10 rounded-md border border-blue-400 bg-blue-500 px-4 py-2 text-center text-white shadow-lg shadow-blue-500/50 transition-all duration-300 hover:bg-blue-400"
                >
                    Connecter Claude
                </a>
            )}
            {lienCle && (
                <details className="w-full text-center text-mini text-foreground-secondary">
                    <summary className="cursor-pointer select-none">Options avancées</summary>
                    <a href={lienCle} className="underline">Utiliser une clé d'API à la place</a>
                </details>
            )}
        </div>
    );
};

// Refus que seul un réglage de l'IA au Hub résout (clé d'API, modèle) : message du Hub et lien vers l'espace IA.
const CODES_REGLAGE_IA = new Set(['ia_cle_refusee', 'ia_modele_hors_branchement', 'ia_eteinte']);

const CarteReglageIa = ({ message, eteinte }: { message: string; eteinte?: boolean }) => {
    // Éteinte : l'interrupteur vit sur la page IA du Hub, pas dans le formulaire de clé.
    const lien = eteinte ? lienHub('rallumer') : lienHub('cle');
    return (
        <div className="flex w-full flex-col items-center justify-center gap-2 px-4 pb-4 text-small">
            <div className="flex w-full flex-row items-center justify-center gap-2 p-2 text-red">
                <Icons.ExclamationTriangle className="w-6" />
                <p className="w-5/6 text-wrap overflow-auto">{message}</p>
            </div>
            {lien && (
                <a
                    data-veridian-ia="reglage-ia"
                    href={lien}
                    className="w-full mx-10 rounded-md border border-blue-400 bg-blue-500 px-4 py-2 text-center text-white shadow-lg shadow-blue-500/50 transition-all duration-300 hover:bg-blue-400"
                >
                    {eteinte ? "Rallumer l'assistant dans Veridian" : 'Gérer mon IA dans Veridian'}
                </a>
            )}
        </div>
    );
};

export const ErrorMessage = observer(({ error: chatError }: ErrorMessageProps) => {
    // Parse error to extract usage and message
    let usage: Usage | null = null;
    let errorMessage: string | null = null;
    let iaCode: string | null = null;

    try {
        const parsed = JSON.parse(chatError.message) as ErreurChat;
        if (parsed && typeof parsed === 'object') {
            if (parsed.code === 402 && parsed.usage) {
                usage = parsed.usage;
                errorMessage = parsed.error || 'Limite de messages atteinte.';
            } else {
                errorMessage = parsed.error || chatError.toString();
            }
            if (typeof parsed.iaCode === 'string') {
                iaCode = parsed.iaCode;
            }
        }
    } catch (e) {
        // Not JSON, use raw error message
        errorMessage = chatError.message || chatError.toString();
    }

    if (iaCode === 'ia_sans_moteur') {
        return <CarteConnecterClaude message={errorMessage ?? "Votre IA n'est pas encore connectée."} />;
    }

    // Abonnement Claude connecté : rien à régler, surtout pas de clé. Annonce sans bouton, en attendant Claude Code
    // dans l'atelier du projet (Hub, 30/11 : « ne le renvoie pas vers ?cle=1 »).
    if (iaCode === 'ia_abonnement_hors_builder') {
        return (
            <div
                data-veridian-ia="abonnement-a-venir"
                className="flex w-full flex-row items-center justify-center gap-2 p-2 px-4 pb-4 text-small text-foreground-secondary"
            >
                <Icons.InfoCircled className="w-6" />
                <p className="w-5/6 text-wrap overflow-auto">{errorMessage}</p>
            </div>
        );
    }

    if (iaCode && CODES_REGLAGE_IA.has(iaCode)) {
        return (
            <CarteReglageIa
                message={errorMessage ?? 'Votre IA doit être réglée dans votre espace Veridian.'}
                eteinte={iaCode === 'ia_eteinte'}
            />
        );
    }

    if (usage) {
        return (
            <div className="flex w-full flex-col items-center justify-center gap-2 text-small px-4 pb-4">
                <p className="text-foreground-secondary text-mini my-1 text-blue-300 select-none">
                    Vous avez atteint votre limite de {usage.limitCount} messages {usage.period === 'day' ? 'par jour' : 'par mois'}.
                </p>
            </div>
        );
    }

    if (errorMessage) {
        return (
            <div className="flex w-full flex-row items-center justify-center gap-2 p-2 text-small text-red">
                <Icons.ExclamationTriangle className="w-6" />
                <p className="w-5/6 text-wrap overflow-auto">{errorMessage}</p>
            </div>
        );
    }

    return null;
});
