#!/usr/bin/env python3
"""Chaque `nomadVar` d'un jobspec doit être lisible par l'identité de SA tâche.

Sans politique ajoutée, une tâche ne lit que nomad/jobs/<job>, nomad/jobs/<job>/<groupe> et
nomad/jobs/<job>/<groupe>/<tâche>. Le 30/11, nomad/jobs/builder/atelier a rendu 403 : le canari est resté
« Missing » 5 min puis est mort, le déploiement a été annulé. Ce garde refuse ce jobspec avant le push.
Usage : variables-nomad.py deploy/*.nomad.hcl   (0 = conforme, 1 = chemin illisible, 2 = jobspec illisible)
"""
import re
import sys

BLOC = re.compile(r'^\s*(job|group|task)\s+"([^"]+)"\s*\{', re.M)
VAR = re.compile(r'nomadVar\s+"([^"]+)"')


def verifier(chemin: str) -> list[str]:
    texte = open(chemin, encoding='utf-8').read()
    # Positions des blocs, dans l'ordre : la tâche courante est la dernière ouverte avant la Variable.
    blocs = [(m.start(), m.group(1), m.group(2)) for m in BLOC.finditer(texte)]
    if not any(b[1] == 'job' for b in blocs):
        raise ValueError(f'{chemin} : aucun bloc job')
    erreurs = []
    for m in VAR.finditer(texte):
        job = groupe = tache = None
        for pos, genre, nom in blocs:
            if pos > m.start():
                break
            if genre == 'job':
                job, groupe, tache = nom, None, None
            elif genre == 'group':
                groupe, tache = nom, None
            else:
                tache = nom
        permis = {f'nomad/jobs/{job}'}
        if groupe:
            permis.add(f'nomad/jobs/{job}/{groupe}')
        if groupe and tache:
            permis.add(f'nomad/jobs/{job}/{groupe}/{tache}')
        if m.group(1) not in permis:
            ligne = texte.count('\n', 0, m.start()) + 1
            erreurs.append(
                f'{chemin}:{ligne} : nomadVar "{m.group(1)}" illisible par la tâche {tache!r} '
                f'(permis : {", ".join(sorted(permis))})'
            )
    return erreurs


def main(fichiers: list[str]) -> int:
    if not fichiers:
        print('variables-nomad : aucun jobspec donné', file=sys.stderr)
        return 2
    try:
        erreurs = [e for f in fichiers for e in verifier(f)]
    except (OSError, ValueError) as e:
        print(f'variables-nomad : NON ABOUTI, {e}', file=sys.stderr)
        return 2
    for e in erreurs:
        print(e, file=sys.stderr)
    return 1 if erreurs else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
