import { describe, expect, test } from 'bun:test';
import { organisationsDuJeton } from '@/lib/auth/organisations';
import { critereRecherche, reponseParAdresse } from './par-adresse';

const ID = '53245ae1-6bf8-4ec6-870f-32d75b7c0281';

describe('by-email : critère', () => {
    test('hub_user_id d abord, l adresse ignorée quand il est là', () => {
        expect(critereRecherche(new URLSearchParams({ hub_user_id: ID.toUpperCase(), email: 'x@y.fr' }))).toEqual({ hubUserId: ID });
    });
    test('adresse seule, en minuscules', () => {
        expect(critereRecherche(new URLSearchParams({ email: ' Bob@Ex.FR ' }))).toEqual({ email: 'bob@ex.fr' });
    });
    test('rien de valable : refus (400)', () => {
        expect(critereRecherche(new URLSearchParams({ hub_user_id: 'pas-un-uuid' }))).toBeNull();
        expect(critereRecherche(new URLSearchParams({ email: 'sans-arobase' }))).toBeNull();
        expect(critereRecherche(new URLSearchParams())).toBeNull();
    });
});

describe('by-email : réponse (cas 73 du Hub)', () => {
    test('compte inconnu', () => {
        expect(reponseParAdresse(null)).toEqual({ found: false, workspaces: [] });
    });

    test('membre de O (sans rôle) et propriétaire de la sienne, O listée d abord par le Hub : l espace est la sienne', () => {
        // Bout en bout côté Builder : jeton du Hub -> copie (callback OIDC) -> réponse by-email.
        const orgs = organisationsDuJeton([
            { id: 'org-o', nom: 'Chez O' },
            { id: 'org-a-moi', nom: 'Mon atelier', role: 'owner' },
        ]);
        const r = reponseParAdresse({ id: ID, email: 'm@ex.fr', orgs });
        expect(r.found && r.espace).toEqual({ workspace_id: 'org-a-moi', hub_tenant_id: 'org-a-moi', role: 'owner', nom: 'Mon atelier' });
        expect(r.workspaces.map((w) => [w.hub_tenant_id, w.role])).toEqual([
            ['org-a-moi', 'owner'],
            ['org-o', 'member'],
        ]);
    });

    test('rendue dans l ordre de la copie, sans retri (l instrument montre ce que Builder utilise)', () => {
        const r = reponseParAdresse({ id: ID, email: 'm@ex.fr', orgs: [{ id: 'o', nom: 'O' }, { id: 'a', nom: 'A', role: 'owner' }] });
        expect(r.found && r.espace?.hub_tenant_id).toBe('o');
    });

    test('simple membre sans organisation à lui : espace = celle dont il est membre, rôle member', () => {
        const r = reponseParAdresse({ id: ID, email: 'm@ex.fr', orgs: [{ id: 'org-o', nom: 'Chez O' }] });
        expect(r.found && r.espace).toEqual({ workspace_id: 'org-o', hub_tenant_id: 'org-o', role: 'member', nom: 'Chez O' });
    });

    test('compte sans organisation : trouvé, aucun espace', () => {
        expect(reponseParAdresse({ id: ID, email: 'm@ex.fr', orgs: [] })).toEqual({
            found: true,
            hub_user_id: ID,
            email: 'm@ex.fr',
            espace: null,
            workspaces: [],
        });
    });
});
