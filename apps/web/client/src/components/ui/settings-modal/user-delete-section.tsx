'use client';

import { api } from '@/trpc/react';
import { Routes } from '@/utils/constants';
import { createClient } from '@/utils/supabase/client';
import { Button } from '@onlook/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@onlook/ui/dialog';
import { Input } from '@onlook/ui/input';
import { Label } from '@onlook/ui/label';
import { toast } from '@onlook/ui/sonner';
import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

export const UserDeleteSection = observer(() => {
    const t = useTranslations('ui.settings');
    const router = useRouter();
    const { data: user } = api.user.get.useQuery();
    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [deleteEmail, setDeleteEmail] = useState('');
    const [deleteConfirmText, setDeleteConfirmText] = useState('');
    const [showFinalDeleteConfirm, setShowFinalDeleteConfirm] = useState(false);
    const { mutateAsync: deleteUser } = api.user.delete.useMutation();

    const handleDeleteAccount = () => {
        setShowDeleteModal(true);
    };

    const handleDeleteConfirm = () => {
        setShowDeleteModal(false);
        setShowFinalDeleteConfirm(true);
    };

    const handleFinalDeleteAccount = async () => {
        try {
            await deleteUser();
            await handleDeleteSuccess();
        } catch (error) {
            toast.error(t('deleteFailed'));
            console.error('Failed to delete account', error);
        }
    };

    const handleDeleteSuccess = async () => {
        toast.success(t('deleteSuccess'));

        // Reset form
        setShowFinalDeleteConfirm(false);
        setDeleteEmail('');
        setDeleteConfirmText('');

        // Sign out
        const supabase = createClient();
        await supabase.auth.signOut();
        router.push(Routes.LOGIN);
    };

    const canProceedWithDelete = deleteEmail === user?.email && deleteConfirmText === 'DELETE';

    return (
        <>
            {/* Delete Account Section */}
            <div className="flex items-center justify-between py-4">
                <div className="space-y-1">
                    <p className="text-regularPlus font-medium">{t('deleteAccount')}</p>
                    <p className="text-small text-muted-foreground">
                        {t('deleteAccountDesc')}
                    </p>
                </div>
                <Button
                    variant="outline"
                    size="sm"
                    onClick={handleDeleteAccount}
                    className="text-red-200 hover:text-red-100 border-red-200 hover:border-red-100 hover:bg-red-500/10"
                >
                    {t('delete')}
                </Button>
            </div>

            {/* Delete Account Confirmation Modal */}
            <Dialog open={showDeleteModal} onOpenChange={setShowDeleteModal}>
                <DialogContent className="max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{t('deleteDialogTitle')}</DialogTitle>
                        <DialogDescription asChild className="pt-2">
                            <div className="space-y-2">
                                <p>{t('deleteWill')}</p>
                                <div className="space-y-1 text-sm">
                                    <div className="flex items-start gap-2">
                                        <span className="mt-0.5">•</span>
                                        <span>{t('deleteBullet1')}</span>
                                    </div>
                                    <div className="flex items-start gap-2">
                                        <span className="mt-0.5">•</span>
                                        <span>{t('deleteBullet2')}</span>
                                    </div>
                                    <div className="flex items-start gap-2">
                                        <span className="mt-0.5">•</span>
                                        <span>{t('deleteBullet3')}</span>
                                    </div>
                                    <div className="flex items-start gap-2">
                                        <span className="mt-0.5">•</span>
                                        <span>{t('deleteBullet4')}</span>
                                    </div>
                                    <div className="flex items-start gap-2">
                                        <span className="mt-0.5">•</span>
                                        <span>{t('deleteBullet5')}</span>
                                    </div>
                                    <div className="flex items-start gap-2">
                                        <span className="mt-0.5">•</span>
                                        <span>{t('deleteBullet6')}</span>
                                    </div>
                                </div>
                            </div>
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                        <div className="space-y-2">
                            <Label htmlFor="delete-email">{t('deleteEmailLabel')}</Label>
                            <Input
                                id="delete-email"
                                type="email"
                                value={deleteEmail}
                                onChange={(e) => setDeleteEmail(e.target.value)}
                                placeholder={user?.email || ''}
                                className="w-full"
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="delete-confirm">{t('deleteConfirmLabel')}</Label>
                            <Input
                                id="delete-confirm"
                                value={deleteConfirmText}
                                onChange={(e) => setDeleteConfirmText(e.target.value)}
                                placeholder="DELETE"
                                className="w-full"
                            />
                        </div>
                    </div>
                    <DialogFooter className="flex-col sm:flex-row gap-3 sm:gap-2">
                        <Button
                            variant="outline"
                            onClick={() => {
                                setShowDeleteModal(false);
                                setDeleteEmail('');
                                setDeleteConfirmText('');
                            }}
                            className="order-2 sm:order-1"
                        >
                            {t('cancel')}
                        </Button>
                        <Button
                            onClick={handleDeleteConfirm}
                            disabled={!canProceedWithDelete}
                            className="order-1 sm:order-2 bg-red-600 hover:bg-red-700 text-white disabled:bg-gray-300 disabled:text-gray-500"
                        >
                            {canProceedWithDelete ? t('deleteAccount') : t('locked')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Final Delete Confirmation Modal */}
            <Dialog open={showFinalDeleteConfirm} onOpenChange={setShowFinalDeleteConfirm}>
                <DialogContent className="max-w-md">
                    <DialogHeader>
                        <DialogTitle>{t('finalTitle')}</DialogTitle>
                        <DialogDescription className="pt-2">
                            {t('finalDesc')}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter className="flex-col sm:flex-row gap-3 sm:gap-2">
                        <Button
                            variant="outline"
                            onClick={() => {
                                setShowFinalDeleteConfirm(false);
                                setDeleteEmail('');
                                setDeleteConfirmText('');
                            }}
                            className="order-2 sm:order-1"
                        >
                            {t('cancel')}
                        </Button>
                        <Button
                            onClick={handleFinalDeleteAccount}
                            className="order-1 sm:order-2 bg-red-600 hover:bg-red-700 text-white"
                        >
                            {t('finalConfirm')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
});