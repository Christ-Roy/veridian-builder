import { CodeProvider } from './providers';
import { NodeFsProvider, type NodeFsProviderOptions } from './providers/nodefs';
import { AtelierProvider, type AtelierProviderOptions } from './providers/atelier';
export * from './providers';
export { NodeFsProvider } from './providers/nodefs';
export { AtelierProvider, type AtelierProviderOptions, type AtelierSession } from './providers/atelier';
export * from './types';

export interface CreateClientOptions {
    providerOptions: ProviderInstanceOptions;
}

/**
 * Providers are designed to be singletons; be mindful of this when creating multiple clients
 * or when instantiating in the backend (stateless vs stateful).
 */
export async function createCodeProviderClient(
    codeProvider: CodeProvider,
    { providerOptions }: CreateClientOptions,
) {
    const provider = newProviderInstance(codeProvider, providerOptions);
    await provider.initialize({});
    return provider;
}

export async function getStaticCodeProvider(
    codeProvider: CodeProvider,
): Promise<typeof NodeFsProvider | typeof AtelierProvider> {
    if (codeProvider === CodeProvider.Atelier) {
        return AtelierProvider;
    }

    if (codeProvider === CodeProvider.NodeFs) {
        return NodeFsProvider;
    }
    throw new Error(`Unimplemented code provider: ${codeProvider}`);
}

export interface ProviderInstanceOptions {
    nodefs?: NodeFsProviderOptions;
    atelier?: AtelierProviderOptions;
}

function newProviderInstance(codeProvider: CodeProvider, providerOptions: ProviderInstanceOptions) {
    if (codeProvider === CodeProvider.Atelier) {
        if (!providerOptions.atelier) {
            throw new Error('Atelier provider options are required.');
        }
        return new AtelierProvider(providerOptions.atelier);
    }

    if (codeProvider === CodeProvider.NodeFs) {
        if (!providerOptions.nodefs) {
            throw new Error('NodeFs provider options are required.');
        }
        return new NodeFsProvider(providerOptions.nodefs);
    }

    throw new Error(`Unimplemented code provider: ${codeProvider}`);
}
