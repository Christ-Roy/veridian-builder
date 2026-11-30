/**
 * Client OIDC du Hub (openid-client v6, panva). Code + PKCE S256, client_secret_basic, id_token vérifié contre le JWKS
 * (iss, aud, exp, nonce, signature) par la bibliothèque. Ce module ne sait rien des cookies ni de la base.
 */
import { env } from '@/env';
import * as client from 'openid-client';
import { z } from 'zod';

export const SCOPES = 'openid email profile veridian';

let configuration: Promise<client.Configuration> | undefined;

/** Découverte mise en cache. Un échec n'est pas gardé : le prochain appel réessaie. */
export function configurationOidc(): Promise<client.Configuration> {
    configuration ??= client
        .discovery(new URL(env.OIDC_ISSUER), env.OIDC_CLIENT_ID, undefined, client.ClientSecretBasic(env.OIDC_CLIENT_SECRET))
        .catch((err: unknown) => {
            configuration = undefined;
            throw err;
        });
    return configuration;
}

export const redirectUri = () => `${env.APP_URL}/auth/callback`;

export type ParamsAutorisation = { state: string; nonce: string; challenge: string; silencieux: boolean };

/** URL d'autorisation du Hub. `silencieux` = `prompt=none` : aucun écran, `login_required` si pas de session. */
export async function urlAutorisation(p: ParamsAutorisation): Promise<URL> {
    const config = await configurationOidc();
    const params: Record<string, string> = {
        redirect_uri: redirectUri(),
        scope: SCOPES,
        response_type: 'code',
        state: p.state,
        nonce: p.nonce,
        code_challenge: p.challenge,
        code_challenge_method: 'S256',
    };
    if (p.silencieux) params.prompt = 'none';
    return client.buildAuthorizationUrl(config, params);
}

export const nouvelleTransaction = async () => {
    const verifier = client.randomPKCECodeVerifier();
    return {
        state: client.randomState(),
        nonce: client.randomNonce(),
        verifier,
        challenge: await client.calculatePKCECodeChallenge(verifier),
    };
};

/** Réponse d'erreur du Hub au retour (`error=` dans la query), ou null si c'est un succès. */
export function erreurRetour(url: URL): string | null {
    return url.searchParams.get('error');
}

const schemaOrgs = z.array(z.object({ id: z.string(), nom: z.string().optional(), role: z.string().optional() }).passthrough());

export type ClaimsConnexion = {
    sub: string;
    sid: string | undefined;
    email: string;
    emailVerifie: boolean;
    nom: string | undefined;
    orgs: { id: string; nom: string; role: string }[];
};

/**
 * Échange le code contre des jetons. La bibliothèque vérifie state, PKCE, nonce, signature et les revendications de
 * l'id_token. Ici on ne garde que ce qui sert à l'app.
 */
export async function echangerCode(currentUrl: URL, t: { state: string; nonce: string; verifier: string }): Promise<ClaimsConnexion> {
    const config = await configurationOidc();
    const jetons = await client.authorizationCodeGrant(config, currentUrl, {
        pkceCodeVerifier: t.verifier,
        expectedState: t.state,
        expectedNonce: t.nonce,
    });
    const claims = jetons.claims();
    if (!claims) throw new Error('id_token absent');
    const email = typeof claims.email === 'string' ? claims.email : '';
    if (!email) throw new Error('email absent du jeton');
    const orgsBrut = (claims as Record<string, unknown>).veridian_orgs;
    const orgsParse = schemaOrgs.safeParse(orgsBrut ?? []);
    const orgs = orgsParse.success
        ? orgsParse.data.map((o) => ({ id: o.id, nom: o.nom ?? '', role: o.role ?? 'member' }))
        : [];
    return {
        sub: claims.sub,
        sid: typeof claims.sid === 'string' ? claims.sid : undefined,
        email,
        emailVerifie: (claims as Record<string, unknown>).email_verified === true,
        nom: typeof claims.name === 'string' ? claims.name : undefined,
        orgs,
    };
}

/** URL de déconnexion du Hub (RP-initiated). Retourne l'accueil de l'app après. */
export async function urlDeconnexionHub(): Promise<string> {
    const config = await configurationOidc();
    return client
        .buildEndSessionUrl(config, { post_logout_redirect_uri: `${env.APP_URL}/`, client_id: env.OIDC_CLIENT_ID })
        .toString();
}

/** Config pour vérifier un logout_token (issuer et JWKS). */
export async function parametresLogout() {
    const config = await configurationOidc();
    const meta = config.serverMetadata();
    if (!meta.jwks_uri) throw new Error('jwks_uri absent de la découverte');
    return { issuer: meta.issuer, jwksUri: meta.jwks_uri, clientId: env.OIDC_CLIENT_ID };
}
