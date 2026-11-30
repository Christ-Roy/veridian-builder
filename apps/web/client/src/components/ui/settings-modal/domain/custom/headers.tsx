import { Button } from '@onlook/ui/button';
import { Icons } from '@onlook/ui/icons';
import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useDomainVerification } from './use-domain-verification';

export const ConfigureHeader = observer(() => {
    const t = useTranslations('ui.customDomain');
    const [isLoading, setIsLoading] = useState(false);
    const { verifyVerificationRequest } = useDomainVerification();

    async function verifyDomain() {
        setIsLoading(true);
        await verifyVerificationRequest();
        setIsLoading(false);
    }

    return (
        <div className="space-y-4">
            <div className="flex justify-between items-center">
                <div className="space-y-2">
                    <p className="text-regularPlus text-muted-foreground">{t('configure')}</p>
                    <p className="text-small text-muted-foreground">
                        {t('configureDesc')}
                    </p>
                </div>
                <Button
                    variant="secondary"
                    size="sm"
                    className="h-8 px-3 text-sm"
                    onClick={verifyDomain}
                    disabled={isLoading}
                >
                    {isLoading && (
                        <Icons.LoadingSpinner className="h-4 w-4 animate-spin mr-2" />
                    )}
                    {t('verifySetup')}
                </Button>
            </div>
        </div>
    );
});
