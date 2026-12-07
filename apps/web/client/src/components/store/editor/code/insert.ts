import { EditorAttributes } from '@onlook/constants';
import type { ActionElement, ActionLocation, PasteParams } from '@onlook/models/actions';
import { CodeActionType, type CodeInsert } from '@onlook/models/actions';
import { StyleChangeType } from '@onlook/models/style';
import { customTwMerge } from '@onlook/utility';
import { getTailwindClasses } from './tailwind';

/** Attributs d'une image recopiés dans le code : une image remplacée garde sa taille et son texte alternatif. */
const ATTRIBUTS_IMAGE = ['src', 'alt', 'width', 'height', 'loading', 'decoding', 'title'] as const;

export function attributsImage(source: Record<string, string>): Record<string, string> {
    const garde: Record<string, string> = {};
    for (const nom of ATTRIBUTS_IMAGE) {
        const valeur = source[nom];
        if (valeur !== undefined) garde[nom] = valeur;
    }
    return garde;
}

export function getInsertedElement(
    actionElement: ActionElement,
    location: ActionLocation,
    pasteParams: PasteParams | null,
    codeBlock: string | null,
): CodeInsert {
    // Generate Tailwind className from style as an attribute
    const styles = Object.fromEntries(
        Object.entries(actionElement.styles).map(([key, value]) => [
            key,
            { value, type: StyleChangeType.Value },
        ]),
    );
    const newClasses = getTailwindClasses(actionElement.oid, styles);
    const attributes = {
        className: customTwMerge(
            actionElement.attributes['className'],
            actionElement.attributes['class'],
            newClasses,
        ),
        [EditorAttributes.DATA_ONLOOK_ID]: actionElement.oid,
        ...(actionElement.tagName.toLowerCase() === 'img' && attributsImage(actionElement.attributes)),
    };

    let children: CodeInsert[] = [];
    if (actionElement.children) {
        children = actionElement.children.map((child) =>
            getInsertedElement(child, location, null, null),
        );
    }

    const insertedElement: CodeInsert = {
        type: CodeActionType.INSERT,
        oid: actionElement.oid,
        tagName: actionElement.tagName,
        children,
        attributes,
        textContent: actionElement.textContent,
        location,
        pasteParams,
        codeBlock: codeBlock || null,
    };

    return insertedElement;
}
