import { useEditorEngine } from '@/components/store/editor';
import { PreloadScriptState } from '@/components/store/editor/sandbox';
import type { Frame } from '@onlook/models';
import { Icons } from '@onlook/ui/icons';
import { colors } from '@onlook/ui/tokens';
import { observer } from 'mobx-react-lite';
import { useEffect, useRef, useState } from 'react';
import { RightClickMenu } from '../../right-click-menu';
import { GestureScreen } from './gesture';
import { ResizeHandles } from './resize-handles';
import { TopBar } from './top-bar';
import { useFrameReload } from './use-frame-reload';
import { useSandboxTimeout } from './use-sandbox-timeout';
import { FrameComponent, type IFrameView } from './view';
import { useTranslations } from 'next-intl';

export const FrameView = observer(({ frame, isInDragSelection = false }: { frame: Frame; isInDragSelection?: boolean }) => {
    const t = useTranslations('editorChrome');
    const loadingMessages = [
        t('canvas.loading.m1'),
        t('canvas.loading.m2'),
        t('canvas.loading.m3'),
        t('canvas.loading.m4'),
        t('canvas.loading.m5'),
        t('canvas.loading.m6'),
        t('canvas.loading.m7'),
        t('canvas.loading.m8'),
        t('canvas.loading.m9'),
        t('canvas.loading.m10'),
        t('canvas.loading.m11'),
        t('canvas.loading.m12'),
        t('canvas.loading.m13'),
        t('canvas.loading.m14'),
        t('canvas.loading.m15'),
        t('canvas.loading.m16'),
        t('canvas.loading.m17'),
        t('canvas.loading.m18'),
        t('canvas.loading.m19'),
        t('canvas.loading.m18'),
        t('canvas.loading.m20'),
        t('canvas.loading.m20'),
        t('canvas.loading.m20'),
    ];
    const editorEngine = useEditorEngine();
    const iFrameRef = useRef<IFrameView>(null);
    const [isResizing, setIsResizing] = useState(false);
    const [messageIndex, setMessageIndex] = useState(0);
    const MESSAGE_INTERVAL = 12000;

    const {
        reloadKey,
        immediateReload,
        handleConnectionFailed,
        handleConnectionSuccess,
        getPenpalTimeout,
    } = useFrameReload();

    const { hasTimedOut, isConnecting } = useSandboxTimeout(frame, handleConnectionFailed);

    const isSelected = editorEngine.frames.isSelected(frame.id);
    const branchData = editorEngine.branches.getBranchDataById(frame.branchId);
    const preloadScriptReady = branchData?.sandbox?.preloadScriptState === PreloadScriptState.INJECTED;
    // Sans adresse d'aperçu (bac à sable non configuré), rien ne se charge : pas de voile, la frame affiche
    // « Aperçu bientôt disponible » (30/11 : le voile « Démarrage de votre projet… » le cachait indéfiniment).
    const sansApercu = !frame.url;
    const isFrameReady = sansApercu || (preloadScriptReady && !(isConnecting && !hasTimedOut));

    useEffect(() => {
        if (isFrameReady) {
            setMessageIndex(0);
            return;
        }

        const interval = setInterval(() => {
            setMessageIndex((prev) => (prev + 1) % loadingMessages.length);
        }, MESSAGE_INTERVAL);

        return () => clearInterval(interval);
    }, [isFrameReady]);

    return (
        <div
            className="flex flex-col fixed"
            style={{ transform: `translate(${frame.position.x}px, ${frame.position.y}px)` }}
        >
            <RightClickMenu>
                <TopBar frame={frame} isInDragSelection={isInDragSelection} />
            </RightClickMenu>
            <div
                className="relative"
                style={{
                    outline: isSelected
                        ? `2px solid ${colors.teal[400]}`
                        : isInDragSelection
                            ? `2px solid ${colors.teal[500]}`
                            : 'none',
                    borderRadius: '4px',
                }}
            >
                <ResizeHandles frame={frame} setIsResizing={setIsResizing} />
                <FrameComponent
                    key={reloadKey}
                    frame={frame}
                    reloadIframe={immediateReload}
                    onConnectionFailed={handleConnectionFailed}
                    onConnectionSuccess={handleConnectionSuccess}
                    penpalTimeoutMs={getPenpalTimeout()}
                    isInDragSelection={isInDragSelection}
                    ref={iFrameRef}
                />
                <GestureScreen frame={frame} isResizing={isResizing} />

                {!isFrameReady && (
                    <div
                        className="absolute inset-0 bg-background/80 backdrop-blur-sm flex items-center justify-center z-50 rounded-md"
                        style={{
                            width: frame.dimension.width,
                            height: frame.dimension.height,
                        }}
                    >
                        <div
                            className="flex flex-col items-center gap-3 text-foreground"
                            style={{
                                transform: `scale(${1 / editorEngine.canvas.scale})`,
                                width: `${frame.dimension.width * editorEngine.canvas.scale}px`,
                                maxWidth: `${frame.dimension.width * editorEngine.canvas.scale}px`,
                                padding: '0 16px'
                            }}
                        >
                            <Icons.LoadingSpinner className="animate-spin h-8 w-8" />
                            <p className="text-sm text-center bg-gradient-to-l from-white/20 via-white/90 to-white/20 bg-[length:200%_100%] bg-clip-text text-transparent animate-shimmer filter drop-shadow-[0_0_10px_rgba(255,255,255,0.4)]">
                                {loadingMessages[messageIndex]}
                            </p>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
});
