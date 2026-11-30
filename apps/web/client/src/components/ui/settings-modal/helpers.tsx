import { capitalizeFirstLetter } from '@onlook/utility';
import { useTranslations } from 'next-intl';

export enum SettingsTabValue {
    DOMAIN = 'domain',
    PROJECT = 'project',
    PREFERENCES = 'account',
    SUBSCRIPTION = 'subscription',
    VERSIONS = 'versions',
    ADVANCED = 'advanced',
    SITE = 'site',
}

export interface SettingTab {
    label: SettingsTabValue | string;
    icon: React.ReactNode;
    component: React.ReactNode;
}

export const ComingSoonTab = () => {
    const t = useTranslations('ui.settings');
    return <div>{t('comingSoon')}</div>;
};

export const useSettingsTabLabel = () => {
    const t = useTranslations('ui.settings');
    return (label: string): string => {
        switch (label) {
            case SettingsTabValue.PREFERENCES:
                return t('tabAccount');
            case SettingsTabValue.SUBSCRIPTION:
                return t('tabSubscription');
            case SettingsTabValue.SITE:
                return t('tabSite');
            case SettingsTabValue.DOMAIN:
                return t('tabDomain');
            case SettingsTabValue.PROJECT:
                return t('tabProject');
            case SettingsTabValue.VERSIONS:
                return t('tabVersions');
            case SettingsTabValue.ADVANCED:
                return t('tabAdvanced');
            default:
                return capitalizeFirstLetter(label.toLowerCase());
        }
    };
};
