import type { IFrameView } from '@/app/project/[id]/_components/canvas/frame/view';
import type { DomElement, EditTextResult, ElementPosition } from '@onlook/models';
import { makeAutoObservable } from 'mobx';
import type { EditorEngine } from '../engine';
import { adaptRectToCanvas } from '../overlay/utils';
import { estEditionDeLaMarque } from './marque';

export class TextEditingManager {
    private targetDomEl: DomElement | null = null;
    private originalContent: string | null = null;
    private shouldNotStartEditing = false;
    /** dernier contenu tapé, pas encore envoyé à l'aperçu */
    private enAttente: string | null = null;
    /** envoi en cours vers l'aperçu : un seul à la fois, dans l'ordre de la frappe */
    private envoi: Promise<void> | null = null;

    constructor(private editorEngine: EditorEngine) {
        makeAutoObservable<this, 'enAttente' | 'envoi'>(this, { enAttente: false, envoi: false });
    }

    get isEditing(): boolean {
        return this.targetDomEl !== null;
    }

    get targetElement(): DomElement | null {
        return this.targetDomEl;
    }

    /** Démarre l'édition sur place ; rend faux si le texte ne s'édite pas sur place (pas du texte simple). */
    async start(el: DomElement, frameView: IFrameView): Promise<boolean> {
        try {
            const isEditable = (await frameView.isChildTextEditable(el.oid ?? '')) as
                | boolean
                | null;
            if (isEditable !== true) {
                throw new Error(
                    isEditable === null
                        ? "Can't determine if text is editable"
                        : "Can't edit text because it's not plain text. Edit in code or use AI.",
                );
            }

            const res = (await frameView.startEditingText(el.domId)) as EditTextResult | null;
            if (!res) {
                throw new Error('Failed to start editing text, no result returned');
            }

            const computedStyles = (await frameView.getComputedStyleByDomId(el.domId)) as Record<
                string,
                string
            > | null;
            if (!computedStyles) {
                throw new Error('Failed to get computed styles for text editing');
            }

            const { originalContent } = res;
            this.targetDomEl = el;
            this.originalContent = originalContent;
            this.shouldNotStartEditing = true;
            this.editorEngine.history.startTransaction();

            const adjustedRect = adaptRectToCanvas(el.rect, frameView);
            const isComponent = el.instanceId !== null;
            this.editorEngine.overlay.clearUI();

            this.editorEngine.overlay.state.addTextEditor(
                adjustedRect,
                this.originalContent,
                el.styles?.computed ?? {},
                (content: string) => {
                    this.edit(content);
                },
                () => {
                    this.end();
                },
                isComponent,
            );
            return true;
        } catch (error) {
            console.error('Error starting text edit:', error);
            return false;
        }
    }

    /**
     * Frappe dans l'éditeur sur place. Les envois à l'aperçu passent un par un et seul le dernier contenu part : en
     * frappe rapide, des allers-retours concurrents revenaient dans le désordre et l'aperçu gardait un texte périmé.
     */
    edit(newContent: string): Promise<void> {
        this.enAttente = newContent;
        if (!this.envoi) {
            this.envoi = (async () => {
                while (this.enAttente !== null) {
                    const contenu = this.enAttente;
                    this.enAttente = null;
                    await this.envoyer(contenu);
                }
            })().finally(() => {
                this.envoi = null;
            });
        }
        return this.envoi;
    }

    private async envoyer(newContent: string): Promise<void> {
        try {
            if (!this.targetDomEl) {
                throw new Error('No target dom element to edit');
            }
            const frameData = this.editorEngine.frames.get(this.targetDomEl.frameId);
            if (!frameData?.view) {
                throw new Error('No frameView found for text editing');
            }

            const res = await frameData.view.editText(
                this.targetDomEl.domId,
                newContent,
            );
            if (!res) {
                throw new Error('Failed to edit text. No dom element returned');
            }

            await this.handleEditedText(res.domEl, newContent, frameData.view);
        } catch (error) {
            console.error('Error editing text:', error);
        }
    }

    async end(): Promise<void> {
        try {
            // la fin lit le texte dans l'aperçu : la dernière frappe doit y être arrivée
            if (this.envoi) await this.envoi;
            if (!this.targetDomEl) {
                throw new Error('No target dom element to stop editing');
            }

            const frameData = this.editorEngine.frames.get(this.targetDomEl.frameId);
            if (!frameData?.view) {
                throw new Error('No frameView found for end text editing');
            }

            const res = await frameData.view.stopEditingText(this.targetDomEl.domId);
            if (!res) {
                throw new Error('Failed to stop editing text. No result returned');
            }

            const { newContent, domEl } = res as {
                newContent: string;
                domEl: DomElement;
            };
            await this.handleEditedText(domEl, newContent, frameData.view);
            void this.suivreMarque(domEl, this.originalContent ?? '', newContent);
            await this.clean();
        } catch (error) {
            console.error('Error ending text edit:', error);
        }
    }

    /** Le nom de la boutique édité sur place devient le titre de l'onglet de l'accueil (métadonnées de la page /). */
    private async suivreMarque(domEl: DomElement, avant: string, apres: string): Promise<void> {
        try {
            if (!domEl.oid || avant.trim() === apres.trim()) return;
            const branche = this.editorEngine.branches.getBranchDataById(domEl.branchId);
            const code = branche?.codeEditor || this.editorEngine.fileSystem;
            const meta = await code.getJsxElementMetadata(domEl.oid);
            if (!meta) return;
            const contenu = await code.readFile(meta.path);
            if (typeof contenu !== 'string' || !estEditionDeLaMarque(meta.path, contenu, avant, apres)) return;
            await this.editorEngine.pages.updateMetadataPage('/', { title: apres.trim() });
        } catch (e) {
            console.warn('Titre de la boutique non mis à jour :', e);
        }
    }

    async clean(): Promise<void> {
        if (this.targetDomEl) {
            try {
                const frameData = this.editorEngine.frames.get(this.targetDomEl.frameId);
                await frameData?.view?.stopEditingText(this.targetDomEl.domId);
            } catch (error) {
                console.error('Error stopping editing text:', error);
            }
        }
        this.targetDomEl = null;
        this.editorEngine.overlay.state.removeTextEditor();
        await this.editorEngine.history.commitTransaction();
        this.shouldNotStartEditing = false;
    }

    private async handleEditedText(
        domEl: DomElement,
        newContent: string,
        frameView: IFrameView,
    ): Promise<void> {
        try {
            await this.editorEngine.history.push({
                type: 'edit-text',
                targets: [
                    {
                        frameId: frameView.id,
                        branchId: domEl.branchId,
                        domId: domEl.domId,
                        oid: domEl.oid,
                    },
                ],
                originalContent: this.originalContent ?? '',
                newContent,
            });
            const adjustedRect = adaptRectToCanvas(domEl.rect, frameView);
            this.editorEngine.overlay.state.updateTextEditor(adjustedRect, {
                content: newContent,
            });
            await this.editorEngine.overlay.refresh();
        } catch (error) {
            console.error('Error handling edited text:', error);
        }
    }

    async editSelectedElement(): Promise<void> {
        if (this.shouldNotStartEditing) {
            return;
        }

        try {
            const selected = this.editorEngine.elements.selected;
            if (selected.length === 0) {
                console.error('No selected elements found');
                return;
            }

            const selectedEl = selected[0];
            if (!selectedEl) {
                console.error('No selected element found');
                return;
            }

            const frameData = this.editorEngine.frames.get(selectedEl.frameId);
            if (!frameData?.view) {
                console.error('No frameView found for selected element');
                return;
            }

            const domEl = await frameData.view.getElementByDomId(
                selectedEl.domId,
                true,
            )
            if (!domEl) {
                return;
            }

            await this.start(domEl, frameData.view);
        } catch (error) {
            console.error('Error editing selected element:', error);
            return;
        }
    }

    async editElementAtLoc(pos: ElementPosition, frameView: IFrameView): Promise<void> {
        try {
            const el = (await frameView.getElementAtLoc(pos.x, pos.y, true)) as DomElement;
            if (!el) {
                console.error('Failed to get element at location');
                return;
            }
            await this.start(el, frameView);
        } catch (error) {
            console.error('Error editing element at location:', error);
            return;
        }
    }
}
