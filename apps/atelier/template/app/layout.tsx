import type { Metadata } from 'next';
import Script from 'next/script';

import './globals.css';

export const metadata: Metadata = {
    title: 'Nouveau projet',
    description: 'Projet créé depuis le gabarit Next.js et Tailwind',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    return (
        <html lang="fr">
            <body className="min-h-screen bg-white text-slate-900 antialiased">
                {children}
                {/* Canal de l'éditeur Veridian Builder : même balise que celle de l'injecteur (packages/parser), jamais doublée. */}
                <Script src="/onlook-preload-script.js" strategy="afterInteractive" type="module" id="onlook-preload-script" />
            </body>
        </html>
    );
}
