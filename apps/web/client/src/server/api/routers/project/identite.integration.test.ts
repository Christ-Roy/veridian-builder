/**
 * Attaques rejouées (16/12) : une identité prise dans l'entrée au lieu de la session (schéma hérité de l'amont Onlook).
 * Contre une vraie base (PGlite, migrations du dépôt), un compte étranger au projet :
 *  - ne lit pas une invitation par son identifiant (get, avec jeton ; getWithoutToken, sans) ;
 *  - ne liste pas les collègues de son domaine pour le projet d'un autre (suggested) ;
 *  - un simple membre ne retire ni le propriétaire ni un autre membre (member.remove) ;
 *  - ne fait pas tourner le chat sur la conversation d'un autre (conversationAccessible, appelé avant l'IA).
 * Chaque test rougit si le contrôle est retiré.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'bun:test';
import { drizzle } from 'drizzle-orm/pglite';

import type { DrizzleDb } from '@onlook/db';
import * as schema from '@onlook/db/src/schema';

import { conversationAccessible } from '@/app/api/chat/helpers/acces';
import { createCallerFactory } from '../../trpc';
import { invitationRouter } from './invitation';
import { memberRouter } from './member';

const PROPRIO = '00000000-0000-4000-8000-0000000000b1';
const ETRANGER = '00000000-0000-4000-8000-0000000000b2';
const INVITE = '00000000-0000-4000-8000-0000000000b3';
const PROJET = '55555555-5555-4555-8555-555555555555';
const INVITATION = '66666666-6666-4666-8666-666666666666';
const CONVERSATION = '77777777-7777-4777-8777-777777777777';

async function appliquerMigrations(pg: PGlite): Promise<void> {
    const dossier = path.resolve(import.meta.dir, '../../../../../../../../packages/db/drizzle');
    for (const f of readdirSync(dossier).filter((x) => x.endsWith('.sql')).sort()) {
        for (const morceau of readFileSync(path.join(dossier, f), 'utf8').split('--> statement-breakpoint')) {
            if (morceau.trim()) await pg.exec(morceau.trim());
        }
    }
}

async function code(p: Promise<unknown>): Promise<string> {
    try {
        await p;
        return 'accepte';
    } catch (e) {
        return (e as { code?: string }).code ?? 'refuse';
    }
}

describe('identité prise dans l entrée : refusée (PGlite, migrations réelles)', () => {
    let db: DrizzleDb;
    const appelant = (id: string, email: string) =>
        createCallerFactory(invitationRouter)({ db: db as never, user: { id, email, nom: null, orgs: [], sid: null }, headers: new Headers() });

    beforeAll(async () => {
        const pg = new PGlite();
        await appliquerMigrations(pg);
        db = drizzle(pg, { schema }) as unknown as DrizzleDb;
        await pg.exec(`
            INSERT INTO users (hub_user_id, email) VALUES
              ('${PROPRIO}', 'proprio@societe.test'), ('${ETRANGER}', 'etranger@societe.test'),
              ('${INVITE}', 'invite@societe.test'), ('00000000-0000-4000-8000-0000000000b4', 'membre@societe.test'),
              ('00000000-0000-4000-8000-0000000000b5', 'collegue@societe.test');
            INSERT INTO projects (id, name) VALUES ('${PROJET}', 'Projet du propriétaire');
            INSERT INTO user_projects (user_id, project_id, role) VALUES ('${PROPRIO}', '${PROJET}', 'owner'), ('${INVITE}', '${PROJET}', 'admin'),
              ('00000000-0000-4000-8000-0000000000b4', '${PROJET}', 'admin');
            INSERT INTO project_invitations (id, project_id, inviter_id, invitee_email, token, role, expires_at)
              VALUES ('${INVITATION}', '${PROJET}', '${PROPRIO}', 'invite@societe.test', 'jeton-secret', 'admin', now() + interval '7 days');
            INSERT INTO conversations (id, project_id) VALUES ('${CONVERSATION}', '${PROJET}');
        `);
    });

    it('invitation.get : un étranger ne lit pas l invitation (ni son jeton) ; le propriétaire si', async () => {
        expect(await code(appelant(ETRANGER, 'etranger@societe.test').get({ id: INVITATION }))).not.toBe('accepte');
        const r = await appelant(PROPRIO, 'proprio@societe.test').get({ id: INVITATION });
        expect(r.token).toBe('jeton-secret');
    });

    it('invitation.getWithoutToken : un étranger reçoit « introuvable » ; l invité et le propriétaire la lisent', async () => {
        expect(await code(appelant(ETRANGER, 'etranger@societe.test').getWithoutToken({ id: INVITATION }))).toBe('NOT_FOUND');
        expect((await appelant(INVITE, 'Invite@Societe.test').getWithoutToken({ id: INVITATION })).token).toBeNull();
        expect((await appelant(PROPRIO, 'proprio@societe.test').getWithoutToken({ id: INVITATION })).inviteeEmail).toBe('invite@societe.test');
    });

    it('invitation.suggested : pas de collègues listés pour le projet d un autre ; le propriétaire les voit', async () => {
        expect(await code(appelant(ETRANGER, 'etranger@societe.test').suggested({ projectId: PROJET }))).not.toBe('accepte');
        expect(await appelant(PROPRIO, 'proprio@societe.test').suggested({ projectId: PROJET })).toContain('collegue@societe.test');
    });

    it('chat : la conversation d un autre est refusée avant l IA ; la sienne passe ; un identifiant mal formé non', async () => {
        expect(await conversationAccessible(db as never, ETRANGER, CONVERSATION)).toBe(false);
        expect(await conversationAccessible(db as never, PROPRIO, CONVERSATION)).toBe(true);
        expect(await conversationAccessible(db as never, PROPRIO, "x' or 1=1")).toBe(false);
    });

    it('member.remove : un membre ne retire ni le propriétaire ni un autre ; le propriétaire retire un membre, jamais lui-même', async () => {
        const membres = (id: string, email: string) =>
            createCallerFactory(memberRouter)({ db: db as never, user: { id, email, nom: null, orgs: [], sid: null }, headers: new Headers() });
        const COLLEGUE = '00000000-0000-4000-8000-0000000000b4';
        expect(await code(membres(INVITE, 'invite@societe.test').remove({ userId: PROPRIO, projectId: PROJET }))).not.toBe('accepte');
        expect(await code(membres(INVITE, 'invite@societe.test').remove({ userId: COLLEGUE, projectId: PROJET }))).not.toBe('accepte');
        expect(await code(membres(PROPRIO, 'proprio@societe.test').remove({ userId: PROPRIO, projectId: PROJET }))).toBe('FORBIDDEN');
        expect(await membres(PROPRIO, 'proprio@societe.test').remove({ userId: COLLEGUE, projectId: PROJET })).toBe(true);
        expect(await membres(INVITE, 'invite@societe.test').remove({ userId: INVITE, projectId: PROJET })).toBe(true);
    });
});
