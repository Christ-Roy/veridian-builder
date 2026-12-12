import { describe, expect, test } from 'bun:test';
import { organisationsDuJeton } from './organisations';

// Hub ab211c7 (12/12) : `veridian_orgs` liste toutes les organisations du compte ; un simple membre arrive SANS `role`
// tant que ROLE_PORTE est fermé. Forme émise : { id, nom, role? } (veridian-hub lib/oidc/verdict.ts).
const membreSansRole = { id: 'org-membre', nom: 'Chez un client' };
const proprietaire = { id: 'org-a-moi', nom: 'Mon atelier', role: 'owner' };

describe('veridian_orgs du jeton', () => {
    test('organisation sans role : acceptée, aucun rôle inventé (droits de membre)', () => {
        const orgs = organisationsDuJeton([membreSansRole]);
        expect(orgs).toEqual([{ id: 'org-membre', nom: 'Chez un client' }]);
        expect('role' in orgs[0]!).toBe(false);
    });

    test('le rôle porté par le Hub est gardé tel quel', () => {
        expect(organisationsDuJeton([{ id: 'o', nom: 'O', role: 'admin' }])).toEqual([{ id: 'o', nom: 'O', role: 'admin' }]);
    });

    test('l espace (orgs[0]) est l organisation dont on est propriétaire, quel que soit l ordre du Hub', () => {
        // orgs[0] porte le projet, l espace IA et l abonnement : jamais l organisation d un autre si l on a la sienne.
        expect(organisationsDuJeton([membreSansRole, proprietaire]).map((o) => o.id)).toEqual(['org-a-moi', 'org-membre']);
    });

    test('simple membre sans organisation à lui : il entre avec celle dont il est membre', () => {
        expect(organisationsDuJeton([membreSansRole]).map((o) => o.id)).toEqual(['org-membre']);
    });

    test('une organisation mal formée est ignorée sans faire perdre les autres', () => {
        expect(organisationsDuJeton([proprietaire, { nom: 'sans id' }, null, membreSansRole]).map((o) => o.id)).toEqual([
            'org-a-moi',
            'org-membre',
        ]);
    });

    test('claim absent ou d un autre type : aucune organisation, aucune erreur', () => {
        expect(organisationsDuJeton(undefined)).toEqual([]);
        expect(organisationsDuJeton({ id: 'x' })).toEqual([]);
        expect(organisationsDuJeton([{ id: 'x', nom: 42, role: null }])).toEqual([{ id: 'x', nom: '' }]);
    });
});
