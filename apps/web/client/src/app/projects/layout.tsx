import { exigerSessionCourante } from '@/lib/auth/garde';
import { Routes } from '@/utils/constants';
import { checkUserSubscriptionAccess } from '@/utils/subscription';
import { type Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = {
    title: 'Veridian Builder',
    description: 'Veridian Builder – Projects',
};

export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
    const session = await exigerSessionCourante(Routes.PROJECTS);

    // Check if user has an active subscription
    const { hasActiveSubscription, hasLegacySubscription } = await checkUserSubscriptionAccess(
        session.id,
        session.email,
    );

    // If no subscription, redirect to demo page
    if (!hasActiveSubscription && !hasLegacySubscription) {
        redirect(Routes.DEMO_ONLY);
    }

    return <>{children}</>;
}
