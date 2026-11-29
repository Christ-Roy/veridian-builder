'use client';

import { Button } from '@onlook/ui/button';
import { CardDescription, CardTitle } from '@onlook/ui/card';
import { ProgressWithInterval } from '@onlook/ui/progress-with-interval';
import { motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import { StepContent, StepFooter, StepHeader } from '../../steps';
import { useProjectCreation } from '../_context';

export const FinalizingProject = () => {
    const t = useTranslations('pages.importFlow');
    const { isFinalizing, error, retry, cancel } = useProjectCreation();

    return (
        <>
            <StepHeader>
                <CardTitle>{t('settingUp')}</CardTitle>
                <CardDescription>{t('settingUpDescription')}</CardDescription>
            </StepHeader>
            <StepContent>
                <motion.div
                    key="name"
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    className="w-full"
                >
                    {error ? (
                        <div className="w-full h-full flex items-center justify-center">
                            <p>{error}</p>
                        </div>
                    ) : (
                        <ProgressWithInterval isLoading={isFinalizing ?? false} />
                    )}
                </motion.div>
            </StepContent>
            <StepFooter>
                <Button onClick={cancel} disabled={isFinalizing} variant="outline">
                    {t('cancel')}
                </Button>
                {error && (
                    <Button onClick={retry} disabled={isFinalizing}>
                        {t('retry')}
                    </Button>
                )}
            </StepFooter>
        </>
    );
};
