import { exigerSessionCourante } from '@/lib/auth/garde';
import { Routes } from '@/utils/constants';
import type { Metadata } from 'next';
import { ImportGithubProjectProvider } from './_context';

export const metadata: Metadata = {
    title: 'Veridian Builder',
    description: 'Veridian Builder – Import Github Project',
};

export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
    await exigerSessionCourante(Routes.PROJECTS);
    return (
        <ImportGithubProjectProvider totalSteps={3}>{children}</ImportGithubProjectProvider>
    );
}
