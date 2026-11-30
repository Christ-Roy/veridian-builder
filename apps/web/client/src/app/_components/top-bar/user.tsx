'use client';

import { CurrentUserAvatar } from '@/components/ui/avatar-dropdown';
import { api } from '@/trpc/react';
import { Routes } from '@/utils/constants';
import { Button } from '@onlook/ui/button';
import { useTranslations } from 'next-intl';
import Link from 'next/link';

export const AuthButton = () => {
    const t = useTranslations('pages.topBar');
    const { data: user } = api.user.get.useQuery();
    return (
        <div className="flex items-center gap-3 mt-0">
            {user ? (
                <>
                    <Button variant="secondary" asChild className="rounded cursor-pointer">
                        <Link href={Routes.PROJECTS}>{t('projects')}</Link>
                    </Button>
                    <CurrentUserAvatar className="cursor-pointer hover:opacity-80" />
                </>
            ) : (
                <Button variant="secondary" asChild className="rounded cursor-pointer">
                    <Link href={Routes.LOGIN}>{t('signIn')}</Link>
                </Button>
            )}
        </div>
    );
};