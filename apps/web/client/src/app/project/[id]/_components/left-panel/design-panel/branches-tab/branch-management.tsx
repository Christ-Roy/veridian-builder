import { useEditorEngine } from '@/components/store/editor';
import { api } from '@/trpc/client';
import type { Branch } from '@onlook/models';
import { Button } from '@onlook/ui/button';
import { Icons } from '@onlook/ui/icons';
import { Input } from '@onlook/ui/input';
import { timeAgo } from '@onlook/utility/src/time';
import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';

interface BranchManagementProps {
    branch: Branch;
}

export const BranchManagement = observer(({ branch }: BranchManagementProps) => {
    const t = useTranslations('leftPanel');
    const editorEngine = useEditorEngine();
    const [isRenaming, setIsRenaming] = useState(false);
    const [newName, setNewName] = useState(branch.name);
    const [isForking, setIsForking] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const isActiveBranch = editorEngine.branches.activeBranch.id === branch.id;
    const isOnlyBranch = editorEngine.branches.allBranches.length === 1;

    const handleClose = () => {
        editorEngine.state.branchTab = null;
        editorEngine.state.manageBranchId = null;
    };

    const handleRename = async () => {
        if (newName.trim() === branch.name || !newName.trim()) {
            setIsRenaming(false);
            setNewName(branch.name);
            return;
        }

        try {
            await editorEngine.branches.updateBranch(branch.id, {
                name: newName.trim(),
            });
            toast.success(t('branches.renamed', { name: newName.trim() }));
            setIsRenaming(false);
        } catch (error) {
            console.error('Failed to rename branch:', error);
            toast.error(t('branches.renameFailed'), {
                description: error instanceof Error ? error.message : t('branches.tryAgain'),
            });
            setNewName(branch.name);
            setIsRenaming(false);
        }
    };

    const handleFork = async () => {
        if (isForking) return;

        try {
            setIsForking(true);
            await editorEngine.branches.forkBranch(branch.id);
            toast.success(t('branches.forked'));
            handleClose();
        } catch (error) {
            console.error('Failed to fork branch:', error);
            toast.error(t('branches.forkFailed'));
        } finally {
            setIsForking(false);
        }
    };

    const handleDelete = async () => {
        if (isDeleting) return;

        try {
            setIsDeleting(true);

            // If this is the active branch, switch to a different one first
            if (isActiveBranch) {
                const allBranches = editorEngine.branches.allBranches;
                const otherBranches = allBranches.filter(b => b.id !== branch.id);

                if (otherBranches.length === 0) {
                    throw new Error(t('branches.cannotDeleteLast'));
                }

                // Find the default branch, or use the first available branch
                const targetBranch = otherBranches.find(b => b.isDefault) || otherBranches[0];

                if (!targetBranch) {
                    throw new Error(t('branches.noTarget'));
                }

                // Switch to the target branch first
                await editorEngine.branches.switchToBranch(targetBranch.id);
            }

            const success = await api.branch.delete.mutate({
                branchId: branch.id,
            });

            if (success) {
                editorEngine.branches.removeBranch(branch.id);
                toast.success(t('branches.deleted'));
                handleClose();
            } else {
                throw new Error(t('branches.deleteFailed'));
            }
        } catch (error) {
            console.error('Failed to delete branch:', error);
            toast.error(error instanceof Error ? error.message : t('branches.deleteFailed'));
        } finally {
            setIsDeleting(false);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            handleRename();
        } else if (e.key === 'Escape') {
            setIsRenaming(false);
            setNewName(branch.name);
        }
    };

    return (
        <div className="flex flex-col h-full text-xs text-active flex-grow w-full p-0">
            <div className="flex items-center justify-start border-b border-border py-3 pr-2.5 pl-3 gap-2">
                <Button
                    variant="ghost"
                    size="icon"
                    className="hover:bg-background-secondary h-7 w-7 rounded-md"
                    onClick={handleClose}
                >
                    <Icons.ArrowLeft className="h-4 w-4" />
                </Button>
                <h2 className="text-foreground text-sm font-normal">{t('branches.settings')}</h2>
            </div>

            <div className="p-4 border-b border-border space-y-4">
                <div className="space-y-2">
                    <div className="flex items-center justify-between">
                        <label className="text-sm text-foreground">{t('branches.name')}</label>
                        {isActiveBranch && (
                            <span className="text-xs bg-teal-800 text-teal-200 px-2 py-1 rounded">
                                {t('branches.active')}
                            </span>
                        )}
                    </div>
                    {isRenaming ? (
                        <Input
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            onKeyDown={handleKeyDown}
                            onBlur={handleRename}
                            className="h-9 text-sm"
                            autoFocus
                        />
                    ) : (
                        <div
                            className="flex items-start justify-between p-2 bg-background-secondary rounded-md cursor-pointer hover:bg-background-secondary/70 border"
                            onClick={() => setIsRenaming(true)}
                        >
                            <span className="font-medium break-words min-w-0 flex-1 mr-2 leading-tight">{branch.name}</span>
                            <Icons.Pencil className="w-3 h-3 text-muted-foreground flex-shrink-0 mt-0.5" />
                        </div>
                    )}
                </div>
            </div>

            <div className="flex-1 p-4 space-y-3">
                <div className="space-y-2">
                    <h3 className="text-sm text-foreground">{t('branches.actions')}</h3>
                    <div className="flex flex-col items-center gap-2 w-full">
                        <Button
                            variant="outline"
                            className="w-full"
                            onClick={handleFork}
                            disabled={isForking}
                        >
                            {isForking ? (
                                <div className="flex items-center gap-2">
                                    <Icons.LoadingSpinner className="w-4 h-4" />
                                    <span>{t('branches.forking')}</span>
                                </div>
                            ) : (
                                <div className="flex items-center gap-2">
                                    <Icons.Branch className="w-4 h-4" />
                                    <span>{t('branches.fork')}</span>
                                </div>
                            )}
                        </Button>

                        <Button
                            variant="destructive"
                            className="w-full"
                            onClick={handleDelete}
                            disabled={isDeleting || isOnlyBranch}
                            title={
                                isOnlyBranch
                                    ? t('branches.cannotDeleteLast')
                                    : t('branches.deleteTitle')
                            }
                        >
                            {isDeleting ? (
                                <div className="flex items-center gap-2">
                                    <Icons.LoadingSpinner className="w-4 h-4" />
                                    <span>{t('branches.deleting')}</span>
                                </div>
                            ) : (
                                <div className="flex items-center gap-2 text-red-400">
                                    <Icons.Trash className="w-4 h-4" />
                                    <span>{t('common.delete')}</span>
                                </div>
                            )}
                        </Button>
                    </div>
                </div>

                <div className="pt-4 border-t border-border">
                    <div className="space-y-2">
                        <div className="text-xs text-foreground-tertiary/80 space-y-1">
                            <div>{t('branches.created', { time: timeAgo(branch.createdAt) })}</div>
                            <div>{t('branches.lastModified', { time: timeAgo(branch.updatedAt) })}</div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
});