/**
 * Découpage des commandes en argv, sans shell : les guillemets groupent un argument (git config, git commit -m), tout
 * métacaractère de shell hors guillemets reste refusé.
 */
import { describe, expect, test } from 'bun:test';

import { argvDeCommande, commandeEnArgv } from './index';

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

    test('apostrophe échappée à la manière POSIX (utils/git) : un seul argument, apostrophe gardée', () => {
        expect(
            commandeEnArgv("git commit --allow-empty --no-verify -m 'Mise à jour de l'\\''aperçu'"),
        ).toEqual([
            'git',
            'commit',
            '--allow-empty',
            '--no-verify',
            '-m',
            "Mise à jour de l'aperçu",
        ]);
        expect(commandeEnArgv('echo "a\\"b"')).toEqual(['echo', 'a"b']);
        expect(commandeEnArgv("echo 'a\\b'")).toEqual(['echo', 'a\\b']);
    });

    test('un métacaractère échappé reste un simple argument (aucun shell, rien n est enchaîné)', () => {
        expect(commandeEnArgv('echo \\; rm -rf /')).toEqual(['echo', ';', 'rm', '-rf', '/']);
        expect(() => commandeEnArgv('echo ; rm -rf /')).toThrow(/caractère de shell/);
        expect(() => commandeEnArgv('echo fin\\')).toThrow(/non fermé/);
    });

    test('commande des outils de l IA : simple en argv direct, composée par sh -c dans l atelier', () => {
        expect(argvDeCommande('git add .')).toEqual(['git', 'add', '.']);
        expect(argvDeCommande('grep -rn titre app | head -20')).toEqual([
            'sh',
            '-c',
            'grep -rn titre app | head -20',
        ]);
        expect(argvDeCommande('find . -name "*.tsx" 2>/dev/null || true')).toEqual([
            'sh',
            '-c',
            'find . -name "*.tsx" 2>/dev/null || true',
        ]);
        expect(() => argvDeCommande('   ')).toThrow(/vide/);
    });
});
