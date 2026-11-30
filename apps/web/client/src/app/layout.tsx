import '@/styles/globals.css';
import '@onlook/ui/globals.css';

import { FeatureFlagsProvider } from '@/hooks/use-feature-flags';
import { TRPCReactProvider } from '@/trpc/react';
import { Toaster } from '@onlook/ui/sonner';
import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale } from 'next-intl/server';
import { Inter } from 'next/font/google';
import { ThemeProvider } from './_components/theme';
import { AuthProvider } from './auth/auth-context';

export const metadata: Metadata = {
    title: 'Veridian Builder, l\'éditeur visuel de sites avec IA',
    description: 'Modifiez visuellement votre site React et retrouvez vos changements dans le code en temps réel. Itérez et expérimentez avec l\'IA.',
    icons: [{ rel: 'icon', url: '/favicon.svg', type: 'image/svg+xml' }],
    openGraph: {
        type: 'website',
        siteName: 'Veridian Builder',
        title: 'Veridian Builder, l\'éditeur visuel de sites avec IA',
        description: 'Modifiez visuellement votre site React et retrouvez vos changements dans le code en temps réel. Itérez et expérimentez avec l\'IA.',
    },
};

const inter = Inter({
    subsets: ['latin'],
    variable: '--font-inter',
});

export default async function RootLayout({ children }: { children: React.ReactNode }) {
    const locale = await getLocale();

    return (
        <html lang={locale} className={inter.variable} suppressHydrationWarning>
            <head>
                {/* App derrière une connexion : pas d'indexation (les sites publiés ont leurs propres en-têtes). */}
                <meta name="robots" content="noindex, nofollow" />
                <meta name="viewport" content="width=device-width, initial-scale=1" />
            </head>
            <body>
                <TRPCReactProvider>
                    <FeatureFlagsProvider>
                            <ThemeProvider
                                attribute="class"
                                forcedTheme="dark"
                                enableSystem
                                disableTransitionOnChange
                            >
                                <AuthProvider>
                                    <NextIntlClientProvider>
                                        {children}
                                        <Toaster />
                                    </NextIntlClientProvider>
                                </AuthProvider>
                            </ThemeProvider>
                    </FeatureFlagsProvider>
                </TRPCReactProvider>
            </body>
        </html>
    );
}
