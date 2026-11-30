import { exigerSessionCourante } from "@/lib/auth/garde";
import { Routes } from "@/utils/constants";
import { redirect } from "next/navigation";

export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
    const session = await exigerSessionCourante(Routes.PROJECTS);

    return <>{children}</>;
}
