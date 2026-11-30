/**
 * Mock du stockage de fichiers pour Storybook (lib/stockage/client).
 *
 * This mock prevents the import chain:
 * getFileUrlFromStorage → @/env → @t3-oss/env-nextjs → process.cwd()
 *
 * Stories should use type: 'url' for preview images instead of type: 'storage'
 * to avoid needing actual storage path resolution.
 */

export const getFileUrlFromStorage = (bucket: string, path: string) => {
    // Return a mock URL - this shouldn't be called if stories use type: 'url'
    return `https://example.com/storage/${bucket}/${path}`;
};
