'use client';

import { useEditorEngine } from '@/components/store/editor';
import { api } from '@/trpc/react';
import { DeploymentStatus, DeploymentType } from '@onlook/models';
import { toast } from '@onlook/ui/sonner';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useState, type ReactNode } from 'react';

/** Vue d'une publication pour l'éditeur (publication à nous : un site par projet, sans hébergeur tiers). */
export interface VuePublication {
    id: string;
    type: DeploymentType;
    status: DeploymentStatus;
    message: string;
    progress: number;
    error: string | null;
    updatedAt: Date;
    urls: string[];
}

export interface PublishParams {
    projectId: string;
    type: DeploymentType;
    /** slug du site (sous-domaine) ; requis pour la publication de l'aperçu */
    slug?: string;
    sandboxId?: string;
}

interface HostingContextValue {
    deployments: Record<DeploymentType, VuePublication | null>;
    isDeploying: (type: DeploymentType) => boolean;
    publish: (params: PublishParams) => Promise<{ success: boolean } | null>;
    unpublish: (projectId: string, type: DeploymentType) => Promise<{ deploymentId: string } | null>;
    cancel: (type: DeploymentType) => Promise<void>;
    refetch: (type: DeploymentType) => void;
    refetchAll: () => void;
}

const HostingContext = createContext<HostingContextValue | null>(null);

/** Slug DNS d'après le nom du projet : minuscules sans accent, tirets, 63 caractères au plus. */
export function slugDepuisNom(nom: string): string {
    const slug = nom
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
        .replace(/-+$/, '');
    return slug.length >= 2 ? slug : 'site';
}

interface HostingProviderProps {
    children: ReactNode;
}

export const HostingProvider = ({ children }: HostingProviderProps) => {
    const t = useTranslations('ui.toasts');
    const editorEngine = useEditorEngine();
    const t = useTranslations('publication');
    const [enCours, setEnCours] = useState<DeploymentType | null>(null);

    const { data: etat, refetch } = api.publish.etat.useQuery({
        projectId: editorEngine.projectId,
    }, {
        refetchInterval: enCours ? 1000 : false,
    });

    const { mutateAsync: runPublier } = api.publish.publier.useMutation();
    const { mutateAsync: runRevenir } = api.publish.revenir.useMutation();
    const { mutateAsync: runDepublier } = api.publish.depublier.useMutation();

    const preview: VuePublication | null = etat ? {
        id: etat.slug,
        type: DeploymentType.PREVIEW,
        status: etat.etat === 'en_ligne' ? DeploymentStatus.COMPLETED : DeploymentStatus.CANCELLED,
        message: etat.etat === 'en_ligne' ? t('statusLive') : t('statusUnpublished'),
        progress: 100,
        error: null,
        updatedAt: new Date(etat.publieLe),
        urls: [etat.url],
    } : null;

    const deployments: Record<DeploymentType, VuePublication | null> = {
        [DeploymentType.PREVIEW]: preview,
        [DeploymentType.CUSTOM]: null,
        [DeploymentType.UNPUBLISH_PREVIEW]: null,
        [DeploymentType.UNPUBLISH_CUSTOM]: null,
    };

    const isDeploying = (type: DeploymentType): boolean => enCours === type;

    const publish = async (params: PublishParams): Promise<{ success: boolean } | null> => {
        if (params.type !== DeploymentType.PREVIEW) {
            toast.error(t('domainUnavailable'));
            return null;
        }
        const slug = params.slug ?? etat?.slug ?? 'site';
        setEnCours(params.type);
        try {
            const resultat = await runPublier({ projectId: params.projectId, slug });
            toast.success(t('published'), { description: t('publishedDescription', { url: resultat.url }) });
            return { success: true };
        } catch (error) {
            toast.error(t('publishFailed'), {
                description: error instanceof Error ? error.message : undefined,
            });
            return { success: false };
        } finally {
            setEnCours(null);
            void refetch();
        }
    };

    const unpublish = async (projectId: string, type: DeploymentType) => {
        if (type !== DeploymentType.UNPUBLISH_PREVIEW) {
            toast.error(t('domainUnavailable'));
            return null;
        }
        setEnCours(type);
        try {
            await runDepublier({ projectId });
            return { deploymentId: etat?.slug ?? projectId };
        } catch (error) {
            toast.error(t('unpublishFailed'), {
                description: error instanceof Error ? error.message : undefined,
            });
            return null;
        } finally {
            setEnCours(null);
            void refetch();
        }
    };

    const cancel = async (): Promise<void> => {
        // rien à annuler : la publication est une seule requête, elle se termine ou échoue
        toast.error(t('cancelUnavailable'));
    };

    const refetchAll = () => {
        void refetch();
    };

    const value: HostingContextValue = {
        deployments,
        isDeploying,
        publish,
        unpublish,
        cancel,
        refetch: () => {
            void refetch();
        },
        refetchAll,
    };

    return (
        <HostingContext.Provider value={value}>
            {children}
        </HostingContext.Provider>
    );
};

export const useHostingContext = () => {
    const context = useContext(HostingContext);
    if (!context) {
        throw new Error('useHostingContext must be used within HostingProvider');
    }
    return context;
};
