'use client';

import { lancerConnexion } from '@/lib/auth/connexion-client';
import { Button } from '@onlook/ui/button';
import { cn } from '@onlook/ui/utils';
import { useTranslations } from 'next-intl';

interface LoginButtonProps {
    className?: string;
    returnUrl?: string | null;
}

/** Un seul bouton de connexion : il mène au Hub, qui choisit la porte (fournisseur de l'organisation ou Veridian). */
export const LoginButton = ({ className, returnUrl }: LoginButtonProps) => {
    const t = useTranslations();
    return (
        <div className={cn('flex flex-col items-center w-full', className)}>
            <Button
                variant="outline"
                className="w-full items-center justify-center text-active text-small bg-background-onlook"
                onClick={() => lancerConnexion(returnUrl ?? null)}
            >
                {t('welcome.login.connect')}
            </Button>
        </div>
    );
};
