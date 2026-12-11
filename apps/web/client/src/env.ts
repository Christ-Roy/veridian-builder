import { createEnv } from '@t3-oss/env-nextjs';
import { z } from 'zod';

export const env = createEnv({
    /**
     * Specify your server-side environment variables schema here. This way you can ensure the app
     * isn't built with invalid env vars.
     */
    server: {
        NODE_ENV: z.enum(['development', 'test', 'production']),
        // Identité : OIDC du Hub Veridian (CONTRAT-HUB §6, OIDC-FOURNISSEUR). Secret hors dépôt.
        OIDC_ISSUER: z.url(),
        OIDC_CLIENT_ID: z.string().min(1),
        OIDC_CLIENT_SECRET: z.string().min(16),
        // Clé de dérivation des cookies de session (HKDF), au moins 32 caractères.
        SESSION_SECRET: z.string().min(32),
        DATABASE_URL: z.url(),
        // Hub vers app : routes /api/tenants/* signées HMAC v2 (secret partagé, nom du contrat §6.1).
        VERIDIAN_HUB_URL: z.url(),
        HUB_API_SECRET: z.string().min(16),
        // Adresse publique de cette app (redirect_uri du callback OIDC, retour de déconnexion).
        APP_URL: z.url(),
        RESEND_API_KEY: z.string().optional(),
        FREESTYLE_API_KEY: z.string().optional(),
        // Publication des sites (domaine des sites : jamais en dur) et démon de l'atelier
        SITES_DOMAINE: z.string().optional(),
        // Commit servi (sha7), posé dans l'image par la CI : lu par /api/health, comparé par la CI après déploiement.
        VERIDIAN_VERSION: z.string().default('dev'),
        // Serveur MCP d'app (CONTRAT-MCP, validé par le Hub) : valeurs publiques, pas des secrets.
        MCP_ISSUER: z.string().default('https://app.veridian.site'),
        MCP_AUDIENCE: z.string().default('https://builder.app.veridian.site/api/mcp'),
        MCP_HUB_JWKS_URL: z.string().default('https://app.veridian.site/.well-known/jwks.json'),
        ATELIER_SECRET: z.string().optional(),
        ATELIER_DEMON_URL_MODELE: z.string().optional(),
        // Domaine de l'aperçu des ateliers (p-<projet>.<domaine>), facultatif : sans lui, pas d'atelier.
        APERCU_DOMAINE: z.string().optional(),
        // Boutiques (docs/CONTRAT-BOUTIQUE.md) : clé maîtresse du chiffrement des clés privées (32 octets base64,
        // Variable Nomad) et origines d'API autorisées (borne anti-SSRF). Sans clé, le panneau Données est éteint.
        BOUTIQUES_CLE: z.string().optional(),
        BOUTIQUES_API_AUTORISEES: z.string().optional(),

        // Stripe
        STRIPE_WEBHOOK_SECRET: z.string().optional(),
        STRIPE_SECRET_KEY: z.string().optional(),

        // Bedrock
        AWS_ACCESS_KEY_ID: z.string().optional(),
        AWS_SECRET_ACCESS_KEY: z.string().optional(),
        AWS_REGION: z.string().optional(),

        // Google Vertex AI
        GOOGLE_CLIENT_EMAIL: z.string().optional(),
        GOOGLE_PRIVATE_KEY: z.string().optional(),
        GOOGLE_PRIVATE_KEY_ID: z.string().optional(),

        // Relais IA du Hub (jamais de fournisseur d'IA direct dans l'app)
        IA_FOURNISSEUR_CLE: z.string(),
        IA_IDENTITE_SECRET: z.string().min(32),
        // Interrupteur du branchement IA : « eteint » tant que le relais du Hub ne sert pas Builder.
        IA_RELAIS: z.enum(['actif', 'eteint']).default('eteint'),
        ANTHROPIC_API_KEY: z.string().optional(),
        GOOGLE_AI_STUDIO_API_KEY: z.string().optional(),
        OPENAI_API_KEY: z.string().optional(),

        // n8n
        N8N_WEBHOOK_URL: z.string().optional(),
        N8N_API_KEY: z.string().optional(),
        N8N_LANDING_FORM_URL: z.string().url().optional(),
        N8N_LANDING_FORM_HEADER_NAME: z.string().optional(),
        N8N_LANDING_FORM_HEADER_VALUE: z.string().optional(),

        // GitHub
        GITHUB_APP_ID: z.string().optional(),
        GITHUB_APP_PRIVATE_KEY: z.string().optional(),
        GITHUB_APP_SLUG: z.string().optional(),
    },
    /**
     * Specify your client-side environment variables schema here. This way you can ensure the app
     * isn't built with invalid env vars. To expose them to the client, prefix them with
     * `NEXT_PUBLIC_`.
     */
    client: {
        NEXT_PUBLIC_SITE_URL: z.url().default('http://localhost:3000'),
        NEXT_PUBLIC_VERIDIAN_HUB_URL: z.url().optional(),
        NEXT_PUBLIC_POSTHOG_KEY: z.string().optional(),
        NEXT_PUBLIC_POSTHOG_HOST: z.string().optional(),
        NEXT_PUBLIC_GLEAP_API_KEY: z.string().optional(),
        NEXT_PUBLIC_FEATURE_COLLABORATION: z.coerce.boolean().default(false),
        NEXT_PUBLIC_HOSTING_DOMAIN: z.string().optional(),
        NEXT_PUBLIC_RB2B_ID: z.string().optional(),
    },

    /**
     * You can't destruct `process.env` as a regular object in the Next.js edge runtimes (e.g.
     * middlewares) or client-side so we need to destruct manually.
     */
    runtimeEnv: {
        NODE_ENV: process.env.NODE_ENV,
        RESEND_API_KEY: process.env.RESEND_API_KEY,
        NEXT_PUBLIC_FEATURE_COLLABORATION: process.env.NEXT_PUBLIC_FEATURE_COLLABORATION,
        APERCU_DOMAINE: process.env.APERCU_DOMAINE,
        BOUTIQUES_CLE: process.env.BOUTIQUES_CLE,
        BOUTIQUES_API_AUTORISEES: process.env.BOUTIQUES_API_AUTORISEES,

        // Identité (Hub OIDC), base et Hub
        OIDC_ISSUER: process.env.OIDC_ISSUER,
        OIDC_CLIENT_ID: process.env.OIDC_CLIENT_ID,
        OIDC_CLIENT_SECRET: process.env.OIDC_CLIENT_SECRET,
        SESSION_SECRET: process.env.SESSION_SECRET,
        DATABASE_URL: process.env.DATABASE_URL,
        VERIDIAN_HUB_URL: process.env.VERIDIAN_HUB_URL,
        HUB_API_SECRET: process.env.HUB_API_SECRET,
        APP_URL: process.env.APP_URL,
        NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
        NEXT_PUBLIC_VERIDIAN_HUB_URL: process.env.NEXT_PUBLIC_VERIDIAN_HUB_URL,

        // Posthog
        NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
        NEXT_PUBLIC_POSTHOG_HOST: process.env.NEXT_PUBLIC_POSTHOG_HOST,
        NEXT_PUBLIC_GLEAP_API_KEY: process.env.NEXT_PUBLIC_GLEAP_API_KEY,

        // RB2B
        NEXT_PUBLIC_RB2B_ID: process.env.NEXT_PUBLIC_RB2B_ID,

        // Hosting
        FREESTYLE_API_KEY: process.env.FREESTYLE_API_KEY,
        SITES_DOMAINE: process.env.SITES_DOMAINE,
        VERIDIAN_VERSION: process.env.VERIDIAN_VERSION,
        MCP_ISSUER: process.env.MCP_ISSUER,
        MCP_AUDIENCE: process.env.MCP_AUDIENCE,
        MCP_HUB_JWKS_URL: process.env.MCP_HUB_JWKS_URL,
        ATELIER_SECRET: process.env.ATELIER_SECRET,
        ATELIER_DEMON_URL_MODELE: process.env.ATELIER_DEMON_URL_MODELE,
        NEXT_PUBLIC_HOSTING_DOMAIN: process.env.NEXT_PUBLIC_HOSTING_DOMAIN,

        // Stripe
        STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
        STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,

        // Bedrock
        AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID,
        AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY,
        AWS_REGION: process.env.AWS_REGION,

        // Google Vertex AI
        GOOGLE_CLIENT_EMAIL: process.env.GOOGLE_CLIENT_EMAIL,
        GOOGLE_PRIVATE_KEY: process.env.GOOGLE_PRIVATE_KEY,
        GOOGLE_PRIVATE_KEY_ID: process.env.GOOGLE_PRIVATE_KEY_ID,

        // Relais IA du Hub
        IA_FOURNISSEUR_CLE: process.env.IA_FOURNISSEUR_CLE,
        IA_IDENTITE_SECRET: process.env.IA_IDENTITE_SECRET,
        IA_RELAIS: process.env.IA_RELAIS,
        ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
        GOOGLE_AI_STUDIO_API_KEY: process.env.GOOGLE_AI_STUDIO_API_KEY,
        OPENAI_API_KEY: process.env.OPENAI_API_KEY,

        // n8n
        N8N_WEBHOOK_URL: process.env.N8N_WEBHOOK_URL,
        N8N_API_KEY: process.env.N8N_API_KEY,
        N8N_LANDING_FORM_URL: process.env.N8N_LANDING_FORM_URL,
        N8N_LANDING_FORM_HEADER_NAME: process.env.N8N_LANDING_FORM_HEADER_NAME,
        N8N_LANDING_FORM_HEADER_VALUE: process.env.N8N_LANDING_FORM_HEADER_VALUE,

        // GitHub
        GITHUB_APP_ID: process.env.GITHUB_APP_ID,
        GITHUB_APP_PRIVATE_KEY: process.env.GITHUB_APP_PRIVATE_KEY,
        GITHUB_APP_SLUG: process.env.GITHUB_APP_SLUG,
    },
    /**
     * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially
     * useful for Docker builds.
     */
    skipValidation: !!process.env.SKIP_ENV_VALIDATION,
    /**
     * Makes it so that empty strings are treated as undefined. `SOME_VAR: z.string()` and
     * `SOME_VAR=''` will throw an error.
     */
    emptyStringAsUndefined: true,
});
