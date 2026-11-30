import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// Garde-fou : aucun SDK de SaaS retiré ne doit réapparaître dans apps/ ou packages/.
// Décision : retrait de Stripe, PostHog, Gleap, RB2B, n8n, Resend, Freestyle, OpenRouter, Langfuse,
// Exa et Firecrawl (lots IA et SaaS, Veridian Builder). Les modules ci-dessous ne doivent plus être importés.
const RACINE = resolve(import.meta.dir, '..', '..', '..');
const DOSSIERS = ['apps', 'packages'];
const IGNORES = new Set(['node_modules', '.next', 'dist', 'build', '.turbo', 'out', 'coverage']);
const EXTENSIONS = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const MODULES_INTERDITS = [
    'stripe',
    'posthog-js',
    'posthog-node',
    'gleap',
    '@gleap',
    'rb2b',
    'n8n',
    'resend',
    '@resend',
    'freestyle-sandboxes',
    '@freestyle',
    '@openrouter/ai-sdk-provider',
    'openrouter',
    'langfuse',
    'langfuse-vercel',
    'exa-js',
    '@mendable/firecrawl-js',
    '@onlook/stripe',
];

function* fichiers(dossier: string): Generator<string> {
    for (const entree of readdirSync(dossier)) {
        if (IGNORES.has(entree)) continue;
        const chemin = join(dossier, entree);
        if (statSync(chemin).isDirectory()) {
            yield* fichiers(chemin);
        } else if (EXTENSIONS.test(entree)) {
            yield chemin;
        }
    }
}

function estInterdit(module: string): boolean {
    return MODULES_INTERDITS.some((interdit) => module === interdit || module.startsWith(`${interdit}/`));
}

// Un import, un require ou un import dynamique avec un nom de module littéral.
const MOTIFS = [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
];

function importsDe(source: string): string[] {
    const trouves: string[] = [];
    for (const motif of MOTIFS) {
        for (const m of source.matchAll(motif)) {
            if (m[1]) trouves.push(m[1]);
        }
    }
    return trouves;
}

function scanner(): { fichier: string; module: string }[] {
    const violations: { fichier: string; module: string }[] = [];
    for (const dossier of DOSSIERS) {
        for (const fichier of fichiers(join(RACINE, dossier))) {
            if (fichier === import.meta.path) continue;
            const source = readFileSync(fichier, 'utf8');
            for (const module of importsDe(source)) {
                if (estInterdit(module)) {
                    violations.push({ fichier: relative(RACINE, fichier), module });
                }
            }
        }
    }
    return violations;
}

describe('garde-fou : SaaS retirés absents de apps/ et packages/', () => {
    it('aucun import de SDK retiré', () => {
        const violations = scanner();
        expect(violations.map((v) => `${v.fichier} -> ${v.module}`)).toEqual([]);
    });

    it('le scanner voit bien un import interdit (contrôle positif)', () => {
        expect(importsDe("import Stripe from 'stripe';").some(estInterdit)).toBe(true);
        expect(importsDe("const p = require('posthog-node')").some(estInterdit)).toBe(true);
        expect(importsDe("import { x } from '@onlook/ai';").some(estInterdit)).toBe(false);
    });
});
