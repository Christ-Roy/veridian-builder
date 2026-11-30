import { useEditorEngine } from '@/components/store/editor';
import { api } from '@/trpc/react';
import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';
import { DomainVerificationProvider } from './use-domain-verification';
import { Verification } from './verification';
import { Verified } from './verified';

// Domaine personnalisé ouvert à tous (plus de plan payant : Stripe retiré).
export const CustomDomain = observer(() => {
    const t = useTranslations('ui.customDomain');
    const editorEngine = useEditorEngine();

    const { data: customDomain } = api.domain.custom.get.useQuery({ projectId: editorEngine.projectId });

    const renderContent = () => {
        if (customDomain) {
            return <Verified />;
        }
        return <Verification />;
    };

    return (
        <DomainVerificationProvider>
            <div className="space-y-4">
                <div className="flex items-center justify-start gap-3">
                    <h2 className="text-lg">{t('title')}</h2>
                </div>
                {renderContent()}
            </div>
        </DomainVerificationProvider>
    );
});
