import { DeploymentStatus } from "@onlook/models";
import { timeAgo } from "@onlook/utility";
import { ActionSection } from "./action";
import { NoCustomDomain } from "./no-domain";
import { useCustomDomainContext } from "./provider";
import { useTranslations } from 'next-intl';

export const DomainSection = () => {
    const t = useTranslations('editorChrome');
    const { isPro, customDomain, deployment, isDeploying } = useCustomDomainContext();

    if (!customDomain) {
        return t('publish.somethingWrong');
    }

    if (!isPro) {
        return <NoCustomDomain />
    }

    return (
        <>
            <div className="flex items-center w-full">
                <h3 className="">
                    {t('publish.customDomainTitle')}
                </h3>
                {deployment && deployment?.status === DeploymentStatus.COMPLETED && (
                    <div className="ml-auto flex items-center gap-2">
                        <p className="text-green-300">{t('publish.live')}</p>
                        <p>•</p>
                        <p>{t('publish.updatedAgo', { time: timeAgo(deployment.updatedAt) })}</p>
                    </div>
                )}
                {deployment?.status === DeploymentStatus.FAILED && (
                    <div className="ml-auto flex items-center gap-2">
                        <p className="text-red-500">{t('publish.error')}</p>
                    </div>
                )}
                {deployment?.status === DeploymentStatus.CANCELLED && (
                    <div className="ml-auto flex items-center gap-2">
                        <p className="text-foreground-secondary">{t('publish.cancelled')}</p>
                    </div>
                )}
                {isDeploying && (
                    <div className="ml-auto flex items-center gap-2">
                        <p className="">{t('publish.updatingInProgress')}</p>
                    </div>
                )}
            </div>
            <ActionSection />
        </>
    );
};