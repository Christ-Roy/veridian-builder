import { defaultShouldDehydrateQuery, MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import SuperJSON from 'superjson';

import { reconnecterSiSessionPerdue } from './session-perdue';

export const createQueryClient = () =>
    new QueryClient({
        // Session révoquée : retour à la connexion par le Hub puis au projet ouvert, jamais un écran d'erreur.
        queryCache: new QueryCache({ onError: reconnecterSiSessionPerdue }),
        mutationCache: new MutationCache({ onError: reconnecterSiSessionPerdue }),
        defaultOptions: {
            queries: {
                // With SSR, we usually want to set some default staleTime
                // above 0 to avoid refetching immediately on the client
                staleTime: 30 * 1000,
            },
            dehydrate: {
                serializeData: SuperJSON.serialize,
                shouldDehydrateQuery: (query) =>
                    defaultShouldDehydrateQuery(query) || query.state.status === 'pending',
            },
            hydrate: {
                deserializeData: SuperJSON.deserialize,
            },
        },
    });
