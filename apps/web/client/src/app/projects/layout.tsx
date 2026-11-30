import { exigerSessionCourante } from '@/lib/auth/garde';
import { Routes } from '@/utils/constants';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = {
    title: 'Veridian Builder',
    description: 'Veridian Builder – Projects',
};

export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
    const session = await exigerSessionCourante(Routes.PROJECTS);

    return <>{children}</>;
}
