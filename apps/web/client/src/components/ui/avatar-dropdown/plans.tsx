'use client';

import { api } from '@/trpc/react';
import { Progress } from '@onlook/ui/progress';
import { debounce } from 'lodash';
import { observer } from 'mobx-react-lite';
import { useEffect } from 'react';

// Compteur de messages IA du plan local (freemium). Plus de facturation ni de bouton d'achat.
export const UsageSection = observer(({ open }: { open: boolean }) => {
    const { data: usageData, refetch: refetchUsage, isLoading } = api.usage.get.useQuery();

    const debouncedRefetchUsage = debounce(refetchUsage, 1000, { leading: true, trailing: false });
    useEffect(() => {
        if (open) {
            debouncedRefetchUsage();
        }
    }, [open]);

    const usage = usageData?.daily;
    const usagePercent = usage && usage.limitCount > 0 ? usage.usageCount / usage.limitCount * 100 : 0;

    return (
        <div className="p-4 w-full text-sm flex flex-col gap-4">
            <div className="flex justify-between items-center">
                <div>
                    {isLoading ? (
                        <>
                            <div className="text-sm h-4 bg-muted rounded animate-pulse mb-1 w-24"></div>
                            <div className="text-muted-foreground h-4 bg-muted rounded animate-pulse w-16"></div>
                        </>
                    ) : (
                        <>
                            <div className="text-sm">Freemium</div>
                            <div className="text-muted-foreground">Active</div>
                        </>
                    )}
                </div>
                <div className="text-right">
                    {isLoading ? (
                        <>
                            <div className="text-sm h-4 bg-muted rounded animate-pulse mb-1 w-20"></div>
                            <div className="text-muted-foreground h-4 bg-muted rounded animate-pulse w-24"></div>
                        </>
                    ) : (
                        <>
                            <div>{usage?.usageCount ?? 0} <span className="text-muted-foreground">of</span> {usage?.limitCount ?? 0}</div>
                            <div className="text-muted-foreground">daily chats used</div>
                        </>
                    )}
                </div>
            </div>
            <Progress value={isLoading ? 0 : usagePercent} className="w-full" />
        </div>
    );
});
