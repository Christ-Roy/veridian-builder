import { DeploymentStatus } from '@onlook/models';
import { Button } from '@onlook/ui/button';
import { Icons } from '@onlook/ui/icons/index';
import { cn } from '@onlook/ui/utils';
import stripAnsi from 'strip-ansi';
import { UrlSection } from '../url';
import { useCustomDomainContext } from './provider';
import { useTranslations } from 'next-intl';

export const ActionSection = () => {
    const t = useTranslations('editorChrome');
    const { customDomain, deployment, publish, retry, isDeploying, isLoading } = useCustomDomainContext();
    const failedOrCancelled = deployment?.status === DeploymentStatus.FAILED || deployment?.status === DeploymentStatus.CANCELLED;
    if (!customDomain) {
        return t('publish.somethingWrong');
    }

    return (
        <div className="w-full flex flex-col gap-2">
            <UrlSection url={customDomain.url} isCopyable={false} />
            {!failedOrCancelled && (
                <Button
                    onClick={publish}
                    variant="outline"
                    className={cn(
                        'w-full rounded-md p-3',
                        !customDomain.publishedAt &&
                        'bg-blue-400 hover:bg-blue-500 text-white',
                    )}
                    disabled={isDeploying || isLoading}
                >
                    {isLoading && <Icons.LoadingSpinner className="w-4 h-4 mr-2 animate-spin" />}
                    {deployment?.updatedAt ? t('publish.update') : t('publish.publishTo', { url: customDomain.url })}
                </Button>
            )}
            {failedOrCancelled && (
                <div className="w-full flex flex-col gap-2">
                    {deployment?.error && <p className="text-red-500 max-h-20 overflow-y-auto">{stripAnsi(deployment?.error)}</p>}
                    <Button
                        variant="outline"
                        className="w-full rounded-md p-3"
                        onClick={retry}
                    >
                        {t('publish.tryAgain')}
                    </Button>
                </div>
            )}
        </div>
    );
};
