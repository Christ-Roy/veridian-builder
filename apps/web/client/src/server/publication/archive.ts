import { gunzipSync } from 'node:zlib';
import { normaliserChemin } from './chemins';
import { LIMITES_PAR_DEFAUT, MAX_OCTETS_ARCHIVE, type LimitesSite } from './limites';

export type CodeErreurArchive =
    | 'trop_gros'
    | 'trop_de_fichiers'
    | 'chemin_refuse'
    | 'type_refuse'
    | 'doublon'
    | 'format';

export class ErreurArchive extends Error {
    constructor(readonly code: CodeErreurArchive, message: string) {
        super(message);
        this.name = 'ErreurArchive';
    }
}

export interface FichierArchive {
    chemin: string;
    contenu: Buffer;
}

const BLOC = 512;
/** Marge accordée aux en-têtes tar et au bourrage, en plus du contenu brut. */
const MARGE_TAR = 8 * 1024 * 1024;

function texte(buf: Buffer, debut: number, longueur: number): string {
    const slice = buf.subarray(debut, debut + longueur);
    const nul = slice.indexOf(0);
    return slice.subarray(0, nul < 0 ? slice.length : nul).toString('utf8');
}

function octal(buf: Buffer, debut: number, longueur: number): number {
    const s = texte(buf, debut, longueur).replace(/[\s\0]/g, '');
    if (s === '') return 0;
    if (!/^[0-7]+$/.test(s)) throw new ErreurArchive('format', 'champ numérique invalide');
    return parseInt(s, 8);
}

function sommeEnTete(buf: Buffer): number {
    let somme = 0;
    for (let i = 0; i < BLOC; i++) {
        somme += i >= 148 && i < 156 ? 0x20 : buf[i]!;
    }
    return somme;
}

/** Entrées PAX (`path=...`) : format « longueur clé=valeur\n ». */
function lirePax(contenu: Buffer): Record<string, string> {
    const res: Record<string, string> = {};
    let i = 0;
    while (i < contenu.length) {
        const espace = contenu.indexOf(0x20, i);
        if (espace < 0) break;
        const long = parseInt(contenu.subarray(i, espace).toString('utf8'), 10);
        if (!Number.isFinite(long) || long <= 0) break;
        const enregistrement = contenu.subarray(espace + 1, i + long - 1).toString('utf8');
        const egal = enregistrement.indexOf('=');
        if (egal > 0) res[enregistrement.slice(0, egal)] = enregistrement.slice(egal + 1);
        i += long;
    }
    return res;
}

/**
 * Lit une archive tar.gz de dossier `out/`. Refuse tout ce qui n'est pas un fichier ou un dossier régulier :
 * liens symboliques, liens physiques, périphériques, chemins hors racine, doublons, dépassement des plafonds.
 * La décompression est bornée : une archive piégée ne peut pas remplir la mémoire.
 */
export function lireArchive(tgz: Buffer, limites: LimitesSite = LIMITES_PAR_DEFAUT): FichierArchive[] {
    if (tgz.length > MAX_OCTETS_ARCHIVE) throw new ErreurArchive('trop_gros', 'archive compressée trop grosse');
    let tar: Buffer;
    try {
        tar = gunzipSync(tgz, { maxOutputLength: limites.octets + MARGE_TAR });
    } catch (e) {
        if (e instanceof RangeError) throw new ErreurArchive('trop_gros', 'archive décompressée trop grosse');
        throw new ErreurArchive('format', 'gzip invalide');
    }

    const fichiers: FichierArchive[] = [];
    const vus = new Set<string>();
    let octets = 0;
    let nomLong: string | null = null;
    let nomPax: string | null = null;
    let offset = 0;

    while (offset + BLOC <= tar.length) {
        const entete = tar.subarray(offset, offset + BLOC);
        if (entete.every((b) => b === 0)) break;

        const stocke = octal(entete, 148, 8);
        if (stocke !== sommeEnTete(entete)) throw new ErreurArchive('format', 'somme d’en-tête invalide');

        const taille = octal(entete, 124, 12);
        const type = String.fromCharCode(entete[156] || 0x30);
        const debutContenu = offset + BLOC;
        const finContenu = debutContenu + taille;
        if (finContenu > tar.length) throw new ErreurArchive('format', 'entrée tronquée');
        const contenu = tar.subarray(debutContenu, finContenu);
        offset = debutContenu + Math.ceil(taille / BLOC) * BLOC;

        if (type === 'L') {
            nomLong = texte(contenu, 0, contenu.length);
            continue;
        }
        if (type === 'x') {
            nomPax = lirePax(contenu).path ?? null;
            continue;
        }
        if (type === 'g') continue;

        const prefixe = texte(entete, 345, 155);
        const nomBrut = nomPax ?? nomLong ?? (prefixe ? `${prefixe}/${texte(entete, 0, 100)}` : texte(entete, 0, 100));
        nomLong = null;
        nomPax = null;

        if (type === '5') {
            // La racine elle-même (« ./ », première entrée de `tar -czf - -C out .`, ce que produit l'atelier) : ignorée.
            // 11/12 : refusée comme chemin vide, elle faisait échouer toute vraie publication (400 « dossier refusé »).
            if (/^(\.\/)*\.?\/?$/.test(nomBrut)) continue;
            if (normaliserChemin(nomBrut) === null) throw new ErreurArchive('chemin_refuse', 'dossier refusé');
            continue;
        }
        if (type !== '0' && type !== '\u0000') {
            throw new ErreurArchive('type_refuse', `entrée de type « ${type} » refusée`);
        }

        const chemin = normaliserChemin(nomBrut);
        if (chemin === null) throw new ErreurArchive('chemin_refuse', 'chemin refusé');
        if (vus.has(chemin)) throw new ErreurArchive('doublon', 'chemin en double');
        vus.add(chemin);

        octets += taille;
        if (octets > limites.octets) throw new ErreurArchive('trop_gros', 'site trop gros');
        if (fichiers.length + 1 > limites.fichiers) throw new ErreurArchive('trop_de_fichiers', 'trop de fichiers');
        fichiers.push({ chemin, contenu: Buffer.from(contenu) });
    }

    return fichiers;
}
