'use client';

import { useEditorEngine } from '@/components/store/editor';
import { api } from '@/trpc/react';
import { Routes } from '@/utils/constants';
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@onlook/ui/alert-dialog';
import { Button } from '@onlook/ui/button';
import { Icons } from '@onlook/ui/icons';
import { Input } from '@onlook/ui/input';
import { Label } from '@onlook/ui/label';
import { toast } from '@onlook/ui/sonner';
import { cn } from '@onlook/ui/utils';
import { observer } from 'mobx-react-lite';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

interface CloneProjectDialogProps {
    isOpen: boolean;
    onClose: () => void;
    projectName?: string;
}

export const CloneProjectDialog = observer(({ isOpen, onClose, projectName }: CloneProjectDialogProps) => {
    const t = useTranslations('pages.cloneDialog');
    const editorEngine = useEditorEngine();
    const router = useRouter();
    const { mutateAsync: cloneProject } = api.project.fork.useMutation();
    const [cloneProjectName, setCloneProjectName] = useState(projectName ? t('cloneName', { name: projectName }) : '');
    const [isCloningCurrentProject, setIsCloningCurrentProject] = useState(false);

    // Generate default clone name
    const defaultCloneName = useMemo(() => {
        if (projectName) {
            return t('cloneName', { name: projectName });
        }
        return t('clonedProject');
    }, [projectName, t]);

    const isCloneProjectNameEmpty = useMemo(() => cloneProjectName.trim().length === 0, [cloneProjectName]);

    // Reset the form when dialog opens
    const handleOpenChange = (open: boolean) => {
        if (open && isOpen) {
            setCloneProjectName(defaultCloneName);
        } else if (!open) {
            onClose();
            // Reset form after closing
            setTimeout(() => {
                setCloneProjectName('');
                setIsCloningCurrentProject(false);
            }, 200);
        }
    };

    const handleCloneCurrentProject = async () => {
        if (!editorEngine.projectId) {
            toast.error(t('noProject'));
            return;
        }

        setIsCloningCurrentProject(true);
        try {
            // Capture screenshot of current project before navigation
            try {
                editorEngine.screenshot.captureScreenshot();
            } catch (error) {
                console.error('Failed to capture screenshot:', error);
            }

            const clonedProject = await cloneProject({
                projectId: editorEngine.projectId,
                name: cloneProjectName.trim(),
            });

            if (clonedProject) {
                toast.success(t('success'));
                onClose();
                router.push(`${Routes.PROJECT}/${clonedProject.id}`);
            }
        } catch (error) {
            console.error('Error cloning project:', error);
            const errorMessage = error instanceof Error ? error.message : String(error);

            if (errorMessage.includes('502') || errorMessage.includes('sandbox')) {
                toast.error(t('sandboxUnavailable'), {
                    description: t('sandboxUnavailableDescription'),
                });
            } else {
                toast.error(t('failed'), {
                    description: errorMessage,
                });
            }
        } finally {
            setIsCloningCurrentProject(false);
        }
    };

    return (
        <AlertDialog open={isOpen} onOpenChange={handleOpenChange}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('title')}</AlertDialogTitle>
                    <AlertDialogDescription>
                        {t('description')}
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="flex flex-col w-full gap-2">
                    <Label htmlFor="clone-name">{t('projectName')}</Label>
                    <Input
                        id="clone-name"
                        type="text"
                        placeholder={t('namePlaceholder')}
                        value={cloneProjectName}
                        onChange={(e) => setCloneProjectName(e.target.value)}
                    />
                    <p
                        className={cn(
                            'text-xs text-red-500 transition-opacity',
                            isCloneProjectNameEmpty ? 'opacity-100' : 'opacity-0',
                        )}
                    >
                        {t('nameEmpty')}
                    </p>
                </div>
                <AlertDialogFooter>
                    <Button
                        variant="ghost"
                        onClick={() => handleOpenChange(false)}
                        disabled={isCloningCurrentProject}
                    >
                        {t('cancel')}
                    </Button>
                    <Button
                        disabled={isCloneProjectNameEmpty || isCloningCurrentProject}
                        onClick={handleCloneCurrentProject}
                    >
                        {isCloningCurrentProject ? (
                            <>
                                <Icons.LoadingSpinner className="mr-2 h-4 w-4 animate-spin" />
                                {t('cloning')}
                            </>
                        ) : (
                            t('title')
                        )}
                    </Button>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
});