import { sessionCourante } from '@/lib/auth/session';
import type { Metadata } from 'next';
import { HandleAuth } from './_components/auth';

export const metadata: Metadata = {
    title: 'Veridian Builder',
    description: 'Veridian Builder – Invitation',
};

export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
    const session = await sessionCourante();

    if (!session) {
        return <HandleAuth />;
    }
    return (
        <div className="w-screen h-screen flex flex-col items-center justify-center">
            {children}
        </div>
    );
}
