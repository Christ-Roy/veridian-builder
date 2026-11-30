import type { Metadata } from 'next';

import './globals.css';

export const metadata: Metadata = {
    title: 'Nouveau projet',
    description: 'Projet créé depuis le gabarit Next.js et Tailwind',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
    return (
        <html lang="fr">
            <body className="min-h-screen bg-white text-slate-900 antialiased">{children}</body>
        </html>
    );
}
