import { Button } from '@onlook/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@onlook/ui/dropdown-menu';
import { Icons } from '@onlook/ui/icons';
import { Input } from '@onlook/ui/input';
import { timeAgo } from '@onlook/utility';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useDomainVerification } from './use-domain-verification';

export const Verified = () => {
    const t = useTranslations('ui.customDomain');
    const [isLoading, setIsLoading] = useState(false);
    const { customDomain, removeVerifiedDomain } = useDomainVerification();

    if (!customDomain) {
        return <div>{t('notFound')}</div>;
    }

    const baseUrl = customDomain.url;
    const lastUpdated = customDomain.publishedAt ? timeAgo(customDomain.publishedAt) : null;

    async function removeDomain() {
        setIsLoading(true);
        await removeVerifiedDomain(baseUrl);
        setIsLoading(false);
    }

    return (
        <div className="space-y-2">
            <div className="flex justify-between items-center gap-2">
                <div className="w-1/3">
                    <p className="text-small text-muted-foreground">{t('updatedAgo', { time: lastUpdated ?? '' })}</p>
                </div>
                <div className="flex gap-2 flex-1">
                    <Input value={baseUrl ?? ''} readOnly className="bg-muted" />
                    <div className="flex items-center gap-1">
                        <Icons.CheckCircled className="h-4 w-4 text-green-500" />
                        <span className="text-xs ">{t('verified')}</span>
                    </div>
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon">
                                <Icons.DotsVertical className="h-4 w-4" />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                            <DropdownMenuItem
                                onClick={removeDomain}
                                className="hover:bg-destructive/10 focus:bg-destructive/10 text-red-500 cursor-pointer"
                                disabled={isLoading}
                            >
                                {isLoading && (
                                    <Icons.LoadingSpinner className="h-4 w-4 animate-spin mr-2" />
                                )}
                                <Icons.Trash className="mr-2 h-4 w-4" />
                                {t('remove')}
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>
        </div>
    );
};
