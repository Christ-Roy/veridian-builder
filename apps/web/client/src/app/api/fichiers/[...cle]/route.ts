import { sessionCourante } from '@/lib/auth/session';
import { lireFichier, peutLireFichier } from '@/lib/stockage/fichiers';
import { verifyProjectAccess } from '@/server/api/routers/project/helper';
import { db } from '@onlook/db/src/client';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** Lit un fichier de l'app : `/api/fichiers/<bucket>/<chemin…>`. Refus : 404 si absent ou sans droit, 401 sans session. */
export async function GET(_req: Request, { params }: { params: Promise<{ cle: string[] }> }) {
    const { cle } = await params;
    if (cle.length < 2) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    const bucket = decodeURIComponent(cle[0] ?? '');
    const chemin = cle.slice(1).map((s) => decodeURIComponent(s)).join('/');

    const fichier = await lireFichier(db, bucket, chemin);
    if (!fichier) return NextResponse.json({ error: 'not_found' }, { status: 404 });

    const user = await sessionCourante();
    const autorise = await peutLireFichier(fichier, user, async (projectId, userId) => {
        try {
            await verifyProjectAccess(db, userId, projectId);
            return true;
        } catch {
            return false;
        }
    });
    if (!autorise) {
        return NextResponse.json({ error: user ? 'not_found' : 'unauthorized' }, { status: user ? 404 : 401 });
    }

    return new Response(new Uint8Array(fichier.contenu), {
        headers: {
            'Content-Type': fichier.type,
            'Content-Length': String(fichier.contenu.byteLength),
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': fichier.public ? 'public, max-age=3600' : 'private, no-store',
        },
    });
}
