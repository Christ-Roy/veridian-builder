import { HostingProvider, type HostingProviderAdapter } from '@onlook/models';
import { hebergementEnRemplacement } from './hebergeur-indisponible';

// Freestyle retiré : aucun adaptateur d'hébergement disponible tant que la publication est réécrite.
export class HostingProviderFactory {
    static create(provider: HostingProvider = HostingProvider.FREESTYLE): HostingProviderAdapter {
        switch (provider) {
            case HostingProvider.FREESTYLE:
                return hebergementEnRemplacement();
            default:
                throw new Error(`Unsupported hosting provider: ${provider}`);
        }
    }
}
