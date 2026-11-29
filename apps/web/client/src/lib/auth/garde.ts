import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { sessionCourante, type SessionUser } from './session';

/**
 * Page protégée sans session : une tentative silencieuse (`prompt=none`) ; si le Hub répond `login_required`, le callback
 * renvoie vers /login. Une seule tentative par visite, donc pas de boucle.
 */
export function versConnexion(retour: string): never {
    redirect(`/api/auth/login?silencieux=1&retour=${encodeURIComponent(retour)}`);
}

/** Utilisateur de la session, ou redirection vers la connexion (retour à `retour`). */
export async function exigerSession(retour: string): Promise<SessionUser> {
    const user = await sessionCourante();
    if (!user) versConnexion(retour);
    return user;
}

/** Comme `exigerSession`, avec le chemin courant (en-tête `x-pathname` du proxy) comme retour. */
export async function exigerSessionCourante(defaut: string): Promise<SessionUser> {
    const retour = (await headers()).get('x-pathname') ?? defaut;
    return exigerSession(retour);
}
