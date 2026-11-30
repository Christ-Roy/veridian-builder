import { Button } from '@onlook/ui/button';
import { useTranslations } from 'next-intl';

interface UnsavedChangesDialogProps {
    onSave: () => Promise<void>;
    onDiscard: () => void;
    onCancel: () => void;
    fileCount?: number;
}

export function UnsavedChangesDialog({ onSave, onDiscard, onCancel, fileCount = 1 }: UnsavedChangesDialogProps) {
    const t = useTranslations('leftPanel');
    const isMultiple = fileCount > 1;
    return (
        <div className="absolute top-4 left-1/2 z-50 -translate-x-1/2 bg-white dark:bg-zinc-800 border dark:border-zinc-700 shadow-lg rounded-lg p-4 w-[320px]">
            <div className="text-sm text-gray-800 dark:text-gray-100 mb-4">
                {isMultiple ? t('code.unsaved.messageMultiple', { count: String(fileCount) }) : t('code.unsaved.message')}
            </div>
            <div className="flex justify-end gap-1">
                <Button
                    onClick={onDiscard}
                    variant="ghost"
                    className="text-red hover:text-red"
                >
                    {t('code.unsaved.discard')}
                </Button>
                <Button
                    onClick={onSave}
                    variant="ghost"
                    className="text-sm text-blue-500 hover:text-blue-500"
                >
                    {t('code.unsaved.save')}
                </Button>
                <Button
                    variant="ghost"
                    onClick={onCancel}
                >
                    {t('common.cancel')}
                </Button>
            </div>
        </div>
    );
}