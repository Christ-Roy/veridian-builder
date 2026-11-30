'use client';

import { Routes } from '@/utils/constants';
import { getReturnUrlQueryParam } from '@/utils/url';
import { Button } from '@onlook/ui/button';
import { Icons } from '@onlook/ui/icons/index';
import { useTranslations } from 'next-intl';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

export const HandleAuth = () => {
    const t = useTranslations('pages.invitation');
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();

    const handleLogin = () => {
        const currentUrl = `${pathname}${searchParams.toString() ? `?${searchParams.toString()}` : ''}`;
        router.push(`${Routes.LOGIN}?${getReturnUrlQueryParam(currentUrl)}`);
    }

    return (
        <div className="flex justify-center items-center h-screen">
            <div className="flex flex-col items-center justify-center gap-4">
                <div className="text-2xl">{t('loginRequired')}</div>
                <Button variant="outline"
                    onClick={handleLogin}
                >
                    <Icons.OnlookLogo className="size-4" />
                    {t('loginOrSignup')}
                </Button>
            </div>
        </div>
    )
}