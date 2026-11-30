'use client';

import { ExternalRoutes } from '@/utils/constants';
import { Icons } from '@onlook/ui/icons';
import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';

export const HelpButton = observer(() => {
    const t = useTranslations('leftPanel');
    return (
        <button
            aria-label={t('help.open')}
            className="w-16 h-16 rounded-xl flex flex-col items-center justify-center gap-1.5 p-2 text-muted-foreground hover:text-foreground"
            onClick={() => window.open(ExternalRoutes.DOCS, '_blank', 'noopener')}
        >
            <Icons.QuestionMarkCircled className="w-5 h-5" />
        </button>
    );
});

