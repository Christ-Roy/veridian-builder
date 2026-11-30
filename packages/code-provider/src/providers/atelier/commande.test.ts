/**
 * Découpage des commandes en argv, sans shell : les guillemets groupent un argument (git config, git commit -m), tout
 * métacaractère de shell hors guillemets reste refusé.
 */
import { describe, expect, test } from 'bun:test';

import { commandeEnArgv } from './index';

describe('commande en argv (aucun shell)', () => {
    test('mots simples', () => {
        expect(commandeEnArgv('git add .')).toEqual(['git', 'add', '.']);
    });

    test('guillemets doubles et simples : un argument, contenu littéral', () => {
        expect(commandeEnArgv('git config user.name "Veridian Builder"')).toEqual([
            'git',
            'config',
            'user.name',
            'Veridian Builder',
        ]);
        expect(commandeEnArgv(`git commit -m 'tour : titre "Bonjour"; fin'`)).toEqual([
            'git',
            'commit',
            '-m',
            'tour : titre "Bonjour"; fin',
        ]);
        expect(commandeEnArgv('echo "$HOME `id`"')).toEqual(['echo', '$HOME `id`']);
    });

    test('hors guillemets : enchaînement, redirection, substitution refusés', () => {
        for (const c of [
            'ls; rm -rf /',
            'cat a | sh',
            'a && b',
            'echo $HOME',
            'echo `id`',
            'ls > f',
            'echo $(id)',
        ]) {
            expect(() => commandeEnArgv(c)).toThrow(/caractère de shell/);
        }
    });

    test('retour à la ligne refusé, même entre guillemets ; guillemet non fermé refusé', () => {
        expect(() => commandeEnArgv('git commit -m "a\nb"')).toThrow(/caractère de shell/);
        expect(() => commandeEnArgv('git commit -m "ouvert')).toThrow(/non fermé/);
    });

    test('commande vide refusée', () => {
        expect(() => commandeEnArgv('   ')).toThrow(/vide/);
    });
});
