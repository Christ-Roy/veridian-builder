/**
 * Frappe dans l'éditeur sur place (07/12, parcours inline-apres4) : en frappe rapide, les allers-retours vers l'aperçu
 * se chevauchaient et revenaient en retard ; l'aperçu et le fichier gardaient « Titre modifié su ». Les envois passent
 * un par un, seul le dernier contenu part, et la fin attend la dernière frappe.
 */
import { describe, expect, mock, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

mock.module('@/components/store/editor/overlay/utils', () => ({
    adaptRectToCanvas: (r: unknown) => r,
}));

const { TextEditingManager } = await import('../../src/components/store/editor/text');

const rect = { top: 0, left: 0, width: 10, height: 10 };

function banc() {
    const recus: string[] = [];
    let enVol = 0;
    let maxEnVol = 0;
    let texteApercu = 'Votre projet est prêt';
    const ecrit: string[] = [];
    const vue = {
        id: 'cadre',
        isChildTextEditable: async () => true,
        startEditingText: async () => ({ originalContent: texteApercu }),
        getComputedStyleByDomId: async () => ({}),
        editText: async (_d: string, contenu: string) => {
            enVol++;
            maxEnVol = Math.max(maxEnVol, enVol);
            await new Promise((r) => setTimeout(r, 15));
            enVol--;
            recus.push(contenu);
            texteApercu = contenu;
            return { domEl: { domId: 'd', oid: 'o', branchId: 'b', rect } };
        },
        stopEditingText: async () => ({
            newContent: texteApercu,
            domEl: { domId: 'd', oid: 'o', branchId: 'b', rect },
        }),
    };
    let transaction: unknown[] | null = null;
    const moteur = {
        frames: { get: () => ({ view: vue }) },
        overlay: {
            clearUI: () => undefined,
            refresh: async () => undefined,
            state: {
                addTextEditor: () => undefined,
                updateTextEditor: () => undefined,
                removeTextEditor: () => undefined,
            },
        },
        history: {
            startTransaction: () => {
                transaction = [];
            },
            push: async (a: { newContent: string }) => {
                if (transaction) transaction = [a];
                else ecrit.push(a.newContent);
            },
            commitTransaction: async () => {
                const t = transaction as { newContent: string }[] | null;
                transaction = null;
                for (const a of t ?? []) ecrit.push(a.newContent);
            },
        },
    };
    // biome-ignore lint: moteur factice
    const m = new TextEditingManager(moteur as never);
    return { m, vue, recus, ecrit, max: () => maxEnVol };
}

describe('frappe sur place', () => {
    test('frappe rapide : un envoi à la fois, le dernier contenu arrive à l aperçu et au fichier', async () => {
        const { m, vue, recus, ecrit, max } = banc();
        const el = { domId: 'd', oid: 'o', frameId: 'cadre', rect, instanceId: null, styles: {} };
        expect(await m.start(el as never, vue as never)).toBe(true);
        const cible = 'Titre modifié sur place';
        for (let i = 1; i <= cible.length; i++) void m.edit(cible.slice(0, i));
        await m.end();
        expect(max()).toBe(1);
        expect(recus.at(-1)).toBe(cible);
        expect(ecrit).toEqual([cible]);
        // coalescence : pas un aller-retour par caractère
        expect(recus.length).toBeLessThan(cible.length);
    });

    test('l éditeur focalisé n est jamais écrasé par le contenu renvoyé en retard', () => {
        const source = readFileSync(
            join(import.meta.dir, '../../src/app/project/[id]/_components/canvas/overlay/elements/text.tsx'),
            'utf8',
        );
        expect(source).toContain('if (!view.hasFocus()) {');
        expect(source).not.toContain('Math.abs(currentContent.length - content.length) > 1');
    });
});
