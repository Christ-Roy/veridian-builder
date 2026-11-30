import { Routes } from '@/utils/constants';
import { redirect } from 'next/navigation';

// La racine mène à la liste des projets ; sans session, le layout /projects renvoie à la connexion.
export default function Main() {
    redirect(Routes.PROJECTS);
}
