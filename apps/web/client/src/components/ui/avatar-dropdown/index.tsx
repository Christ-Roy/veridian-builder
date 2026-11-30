'use client';

import { useStateManager } from '@/components/store/state';
import { api } from '@/trpc/react';
import { seDeconnecter } from '@/lib/auth/connexion-client';
import { openFeedbackWidget, resetTelemetry } from '@/utils/telemetry';
import { Avatar, AvatarFallback, AvatarImage } from '@onlook/ui/avatar';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@onlook/ui/dropdown-menu';
import { Icons } from '@onlook/ui/icons';
import { getInitials } from '@onlook/utility';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { UsageSection } from './plans';
import { SettingsTabValue } from '../settings-modal/helpers';

export const CurrentUserAvatar = ({ className }: { className?: string }) => {
    const t = useTranslations('ui.avatar');
    const stateManager = useStateManager();
    const { data: user } = api.user.get.useQuery();
    const initials = getInitials(user?.displayName ?? user?.firstName ?? '');
    const [open, setOpen] = useState(false);

    const handleSignOut = async () => {
        // Clear analytics/feedback identities before signing out
        void resetTelemetry();
        seDeconnecter();
    };

    const handleOpenSubscription = () => {
        stateManager.settingsTab = SettingsTabValue.SUBSCRIPTION;
        stateManager.isSettingsModalOpen = true;
        setOpen(false);
    };

    const handleOpenSettings = () => {
        stateManager.settingsTab = SettingsTabValue.PREFERENCES;
        stateManager.isSettingsModalOpen = true;
        setOpen(false);
    };

    const BUTTONS = [
        {
            label: t('subscription'),
            icon: Icons.CreditCard,
            onClick: handleOpenSubscription,
        },
        {
            label: t('settings'),
            icon: Icons.Gear,
            onClick: handleOpenSettings,
        },
        {
            label: t('feedback'),
            icon: Icons.MessageSquare,
            onClick: () => {
                void openFeedbackWidget();
                setOpen(false);
            },
        },
        {
            label: t('signOut'),
            icon: Icons.Exit,
            onClick: handleSignOut,
        },
    ];

    return (
        <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
                <button>
                    <Avatar className={className}>
                        {user?.avatarUrl && <AvatarImage src={user.avatarUrl} alt={initials} />}
                        <AvatarFallback>{initials}</AvatarFallback>
                    </Avatar>
                </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-72 p-0">
                <div className="flex items-center gap-2 p-3 select-none">
                    <div className="flex flex-col">
                        <span className="text-smallPlus">{user?.firstName ?? user?.displayName}</span>
                        <span className="text-mini text-foreground-secondary">{user?.email}</span>
                    </div>
                </div>
                <DropdownMenuSeparator />
                <UsageSection open={open} />
                <DropdownMenuSeparator />
                <div className="p-2">
                    {BUTTONS.map((button) => {
                        const IconComponent = button.icon;
                        return (
                            <DropdownMenuItem
                                key={button.label}
                                className="cursor-pointer"
                                onClick={button.onClick}
                            >
                                <div className="flex flex-row center items-center group">
                                    <IconComponent className="mr-2" />
                                    {button.label}
                                </div>
                            </DropdownMenuItem>
                        );
                    })}
                </div>
            </DropdownMenuContent>
        </DropdownMenu>
    );
};
