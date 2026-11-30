'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

import { Button } from '@onlook/ui/button';
import { toast } from '@onlook/ui/sonner';

import { transKeys } from '@/i18n/keys';
import { api } from '@/trpc/react';

/**
 * Fichiers modifiés pendant le dernier tour de l'IA, sous la réponse de l'assistant, avec « Annuler ce tour » (revert).
 * Affiché seulement quand la réponse est terminée : un tour fermé n'a plus de changements en cours.
 */
export const TourRecap = ({ projectId }: { projectId: string }) => {
    const t = useTranslations();
    const utils = api.useUtils();
    // Après « Annuler ce tour », le dernier tour fermé reste le même côté serveur : on n'offre pas une seconde annulation
    // (30/11 : le bouton restait sous l'aperçu déjà revenu à son état d'avant).
    const [annule, setAnnule] = useState(false);
    // Tant que le tour est ouvert (fin de réponse vue ici avant le commit de fin côté serveur), on redemande.
    // Chaque réponse relit le serveur : la réponse gardée 30 s par défaut (`staleTime` du client) était celle du tour
    // PRÉCÉDENT (30/11 : « 0 fichier » et pas d'annulation sous une édition faite juste après une question).
    const { data } = api.tour.fichiers.useQuery(
        { projectId },
        {
            staleTime: 0,
            refetchOnMount: 'always',
            refetchOnWindowFocus: false,
            refetchInterval: (q) => (q.state.data?.enCours ? 1500 : false),
        },
    );
    const annuler = api.tour.annuler.useMutation({
        onSuccess: () => {
            setAnnule(true);
            toast.success(t(transKeys.editor.panels.edit.tabs.chat.tour.annulation));
            void utils.tour.fichiers.invalidate({ projectId });
        },
        onError: (e) => {
            toast.error(
                t(transKeys.editor.panels.edit.tabs.chat.tour.erreur, { raison: e.message }),
            );
        },
    });

    if (!data || data.enCours) return null;
    const fichiers = data.fichiers;

    return (
        <div className="text-small border-border-primary flex flex-col gap-2 border-t px-4 py-2">
            <p className="text-foreground-secondary">
                {t(transKeys.editor.panels.edit.tabs.chat.tour.titre)}
            </p>
            {annule ? (
                <p className="text-foreground-tertiary">
                    {t(transKeys.editor.panels.edit.tabs.chat.tour.annulation)}
                </p>
            ) : fichiers.length === 0 ? (
                <p className="text-foreground-tertiary">
                    {t(transKeys.editor.panels.edit.tabs.chat.tour.aucune)}
                </p>
            ) : (
                <ul className="text-micro flex flex-col gap-1 font-mono">
                    {fichiers.map((f) => (
                        <li key={f} className="truncate">
                            {f}
                        </li>
                    ))}
                </ul>
            )}
            {!annule && fichiers.length > 0 && (
                <Button
                    variant="outline"
                    size="sm"
                    className="self-start"
                    disabled={annuler.isPending}
                    onClick={() => annuler.mutate({ projectId })}
                >
                    {t(transKeys.editor.panels.edit.tabs.chat.tour.annuler)}
                </Button>
            )}
        </div>
    );
};
