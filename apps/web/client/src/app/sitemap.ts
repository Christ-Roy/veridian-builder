import type { MetadataRoute } from 'next';

// Pages marketing retirées (pricing, faq, about, features, workflows, site-map) : seules les pages restantes.
export default function sitemap(): MetadataRoute.Sitemap {
    const baseUrl = 'https://onlook.com';

    return [
        {
            url: baseUrl,
            lastModified: new Date(),
            changeFrequency: 'weekly',
            priority: 1,
        },
        {
            url: `${baseUrl}/terms-of-service`,
            lastModified: new Date(),
            changeFrequency: 'yearly',
            priority: 0.3,
        },
        {
            url: `${baseUrl}/privacy-policy`,
            lastModified: new Date(),
            changeFrequency: 'yearly',
            priority: 0.3,
        },
    ];
}
