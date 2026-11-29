import { exigerSessionCourante } from '@/lib/auth/garde';
import { Routes } from '@/utils/constants';
import { type Metadata } from 'next';

export const metadata: Metadata = {
    title: 'Onlook',
    description: 'Onlook – Create Project',
};

export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
    await exigerSessionCourante(Routes.PROJECTS);
    return <>{children}</>;
}
