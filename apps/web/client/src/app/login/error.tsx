'use client';

import { useTranslations } from 'next-intl';

export default function ErrorPage() {
    const t = useTranslations('pages.login');
    return <p>{t('error')}</p>;
}
