'use client';

import { LocalForageKeys } from '@/utils/constants';
import { sanitizeReturnUrl } from '@/utils/url';
import localforage from 'localforage';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

// Plus de contrôle d'abonnement (Stripe retiré) : retour direct vers la destination demandée.
export default function AuthRedirect() {
    const t = useTranslations('pages.authRedirect');
    const router = useRouter();

    useEffect(() => {
        const handleRedirect = async () => {
            const returnUrl = await localforage.getItem<string>(LocalForageKeys.RETURN_URL);
            await localforage.removeItem(LocalForageKeys.RETURN_URL);
            router.replace(sanitizeReturnUrl(returnUrl));
        };
        handleRedirect();
    }, [router]);

    return (
        <div className="flex h-screen w-screen items-center justify-center">
            <div className="text-center">
                <h1 className="text-2xl font-semibold mb-4">{t('title')}</h1>
                <p className="text-foreground-secondary">{t('description')}</p>
            </div>
        </div>
    );
}
