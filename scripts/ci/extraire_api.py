#!/usr/bin/env python3
"""Extraction de l'API de Builder depuis le CODE (source de vérité, jamais recopiée).

  routes_http(app)        (MÉTHODE, chemin) -> fichier, pour chaque route.ts de l'App Router (groupes « (x) » retirés).
  procedures_trpc(srv)    (GET|POST, /api/trpc/<a.b.c>) -> fichier, pour chaque procédure montée dans appRouter (root.ts) :
                          une requête (query) se sert en GET, une mutation en POST, comme le fait le client tRPC.
  outils_mcp(fichier)     outils MCP de server/mcp/outils.ts (nom, description, écriture).

L'analyse est textuelle mais structurée (accolades équilibrées, chaînes et commentaires sautés). Une procédure ou un routeur
qu'elle ne sait pas résoudre lève ExtractionSuspecte : le garde rend alors NON ABOUTI (2), jamais vert.
"""
from __future__ import annotations

import os
import re

METHODES = ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD")


class ExtractionSuspecte(Exception):
    pass


def routes_http(racine_app: str, racine_depot: str) -> dict[tuple[str, str], str]:
    trouvees: dict[tuple[str, str], str] = {}
    for dossier, _, fichiers in os.walk(racine_app):
        if "route.ts" not in fichiers:
            continue
        f = os.path.join(dossier, "route.ts")
        rel = os.path.relpath(dossier, racine_app).replace(os.sep, "/")
        chemin = "/" + "/".join(p for p in rel.split("/") if not (p.startswith("(") and p.endswith(")")))
        with open(f, encoding="utf-8") as h:
            src = h.read()
        meths = set(re.findall(r"export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD)\b", src))
        meths |= set(re.findall(r"export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD)\b", src))
        meths |= {m for grp in re.findall(r"export\s*\{([^}]*)\}", src) for m in re.findall(r"\bas\s+(GET|POST|PUT|PATCH|DELETE|HEAD)\b", grp)}
        for m in meths:
            trouvees[(m, chemin)] = os.path.relpath(f, racine_depot)
    return trouvees


# --------------------------------------------------------------------------- tRPC

def _sans_commentaires(src: str) -> str:
    """Remplace commentaires et contenu des chaînes par des espaces (positions gardées), pour compter les accolades."""
    out = list(src)
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if src.startswith("//", i):
            j = src.find("\n", i)
            j = n if j < 0 else j
            for k in range(i, j):
                out[k] = " "
            i = j
        elif src.startswith("/*", i):
            j = src.find("*/", i + 2)
            j = n if j < 0 else j + 2
            for k in range(i, j):
                if out[k] != "\n":
                    out[k] = " "
            i = j
        elif c in "'\"`":
            j = i + 1
            while j < n and src[j] != c:
                j += 2 if src[j] == "\\" else 1
            for k in range(i + 1, min(j, n)):
                if out[k] != "\n":
                    out[k] = " "
            i = j + 1
        else:
            i += 1
    return "".join(out)


def _bloc(src: str, ouvrante: int) -> int:
    """Index de l'accolade (ou parenthèse) fermante qui équilibre celle en `ouvrante` (src sans commentaires)."""
    paires = {"{": "}", "(": ")", "[": "]"}
    pile = [paires[src[ouvrante]]]
    i = ouvrante + 1
    while i < len(src):
        c = src[i]
        if c in paires:
            pile.append(paires[c])
        elif c in ")}]":
            if not pile or pile.pop() != c:
                raise ExtractionSuspecte(f"accolades déséquilibrées à {i}")
            if not pile:
                return i
        i += 1
    raise ExtractionSuspecte("bloc non fermé")


def _entrees(objet: str) -> list[tuple[str, str]]:
    """Entrées de premier niveau « clé: expression » d'un littéral objet (texte entre ses accolades)."""
    entrees, depth, debut = [], 0, 0
    morceaux = []
    for i, c in enumerate(objet):
        if c in "{([":
            depth += 1
        elif c in "})]":
            depth -= 1
        elif c == "," and depth == 0:
            morceaux.append(objet[debut:i])
            debut = i + 1
    morceaux.append(objet[debut:])
    for m in morceaux:
        m = m.strip()
        if not m:
            continue
        k = re.match(r"([A-Za-z_$][\w$]*)\s*:\s*", m)
        if k:
            entrees.append((k.group(1), m[k.end():]))
        elif re.fullmatch(r"[A-Za-z_$][\w$]*", m):  # raccourci { fooRouter }
            entrees.append((m, m))
        else:
            raise ExtractionSuspecte(f"entrée de routeur illisible : {m[:60]!r}")
    return entrees


def _routeurs_du_fichier(brut: str, propre: str) -> dict[str, tuple[int, int]]:
    """nom de routeur -> (début, fin) de son littéral objet, pour chaque `const X = createTRPCRouter({`."""
    r = {}
    for m in re.finditer(r"(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*createTRPCRouter\(\s*\{", propre):
        o = m.end() - 1
        r[m.group(1)] = (o + 1, _bloc(propre, o))
    return r


def _expression(src: str, debut: int) -> str:
    """Texte d'une expression `const x = …` jusqu'au `;` (ou à la ligne non continuée) de premier niveau."""
    depth, i = 0, debut
    while i < len(src):
        c = src[i]
        if c in "{([":
            depth += 1
        elif c in "})]":
            depth -= 1
        elif depth == 0 and (c == ";" or (c == "\n" and not re.match(r"\s*[.)]", src[i + 1:i + 40]))):
            return src[debut:i]
        i += 1
    return src[debut:]


def procedures_trpc(racine_srv: str, racine_depot: str, avec_texte: bool = False) -> dict:
    """Procédures réellement montées dans appRouter (server/api/root.ts), résolues à travers les routeurs imbriqués."""
    routeurs: dict[str, tuple[str, str, int, int]] = {}  # nom -> (fichier, src propre, début, fin)
    procs: dict[str, tuple[str, str]] = {}  # `const fork = protectedProcedure…` -> (fichier, expression)
    for dossier, _, fichiers in os.walk(os.path.join(racine_srv, "api")):
        for nom in fichiers:
            if not nom.endswith(".ts") or nom.endswith(".test.ts"):
                continue
            f = os.path.join(dossier, nom)
            with open(f, encoding="utf-8") as h:
                brut = h.read()
            if "createTRPCRouter" not in brut and "Procedure" not in brut:
                continue
            propre = _sans_commentaires(brut)
            for m in re.finditer(r"(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?=(?:protected|public)Procedure\b)", propre):
                procs[m.group(1)] = (f, _expression(propre, m.end()))
            for r, (d, fin) in _routeurs_du_fichier(brut, propre).items():
                if r in routeurs:
                    raise ExtractionSuspecte(f"routeur {r} défini deux fois ({routeurs[r][0]} et {f})")
                routeurs[r] = (f, propre, d, fin)
    if "appRouter" not in routeurs:
        raise ExtractionSuspecte("appRouter introuvable (server/api/root.ts)")
    trouvees: dict[tuple[str, str], str] = {}

    def parcourir(fichier: str, objet: str, prefixe: str, vus: tuple[str, ...]):
        for cle, expr in _entrees(objet):
            chemin = f"{prefixe}{cle}"
            tete = expr.lstrip()
            if tete.startswith("createTRPCRouter("):
                o = expr.index("{")
                parcourir(fichier, expr[o + 1:_bloc(expr, o)], chemin + ".", vus)
            elif re.match(r"(protected|public)Procedure\b", tete):
                if re.search(r"\.mutation\s*\(", expr):
                    methode = "POST"
                elif re.search(r"\.(query|subscription)\s*\(", expr):
                    methode = "GET"
                else:
                    raise ExtractionSuspecte(f"procédure {chemin} sans .query ni .mutation ({fichier})")
                rel = os.path.relpath(fichier, racine_depot)
                trouvees[(methode, f"/api/trpc/{chemin}")] = (rel, expr) if avec_texte else rel
            elif re.fullmatch(r"[A-Za-z_$][\w$]*", tete.strip()) and tete.strip() in procs and tete.strip() not in routeurs:
                f2, e2 = procs[tete.strip()]
                parcourir(f2, f"{cle}: {e2}", prefixe, vus)
            elif re.fullmatch(r"[A-Za-z_$][\w$]*", tete.strip()):
                nom = tete.strip()
                if nom not in routeurs:
                    raise ExtractionSuspecte(f"{chemin} : routeur {nom} introuvable")
                if nom in vus:
                    raise ExtractionSuspecte(f"cycle de routeurs : {' > '.join(vus + (nom,))}")
                f2, p2, d2, fin2 = routeurs[nom]
                parcourir(f2, p2[d2:fin2], chemin + ".", vus + (nom,))
            else:
                raise ExtractionSuspecte(f"{chemin} : ni procédure ni routeur ({tete[:50]!r}, {fichier})")

    f, p, d, fin = routeurs["appRouter"]
    parcourir(f, p[d:fin], "", ("appRouter",))
    return trouvees


# --------------------------------------------------------------------------- MCP

def outils_mcp(fichier: str) -> list[dict]:
    """Outils déclarés dans server/mcp/outils.ts : `nom: 'x'` (ou `'a' | 'b'` pour un outil à deux noms) et sa description."""
    with open(fichier, encoding="utf-8") as h:
        src = h.read()
    outils = []
    for m in re.finditer(r"\bnom:\s*((?:'[a-z_]+'\s*\|?\s*)+),?", src):
        noms = re.findall(r"'([a-z_]+)'", m.group(1))
        suite = src[m.end(): m.end() + 1500]
        prochain = re.search(r"\bnom:\s*'", suite)
        corps = suite[: prochain.start()] if prochain else suite
        chaine = r"'(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\"|`[^`]*`"
        d = re.search(r"description:\s*(\w+\s*\?\s*(?:" + chaine + r")\s*:\s*(?:" + chaine + r")|(?:" + chaine + r"))", corps)
        textes = [x[1:-1].replace("\\'", "'") for x in re.findall(chaine, d.group(1))] if d else []
        e = re.search(r"\becriture:\s*(true|false)", corps)
        ecriture = (e.group(1) == "true") if e else None
        for i, n in enumerate(noms):
            # Outil à deux noms décrit par un ternaire (`ecraser ? A : B`) : A au premier nom, B au second.
            texte = textes[i] if len(textes) == len(noms) else (textes[0] if textes else "")
            outils.append({"nom": n, "description": texte, "ecriture": ecriture})
    return outils


def outils_procedures(fichier: str) -> list[dict]:
    """Table OUTILS_PROCEDURES de server/mcp/outils-procedures.ts : outil MCP -> procédure tRPC qu'il appelle."""
    with open(fichier, encoding="utf-8") as h:
        src = h.read()
    debut = src.index("OUTILS_PROCEDURES")
    blocs = list(re.finditer(r"\{\s*nom:\s*'([a-z_]+)',\s*procedure:\s*'([\w.]+)'", src[debut:]))
    outils = []
    for i, b in enumerate(blocs):
        fin = blocs[i + 1].start() if i + 1 < len(blocs) else len(src) - debut
        corps = src[debut + b.end(): debut + fin]
        d = re.search(r"description:\s*('(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\")", corps)
        lecture = re.search(r"lecture:\s*(true|false)", corps)
        outils.append({"nom": b.group(1), "procedure": b.group(2), "description": d.group(1)[1:-1].replace("\\'", "'") if d else "",
                       "ecriture": not (lecture and lecture.group(1) == "true"), "destructif": bool(re.search(r"destructif:\s*true", corps))})
    return outils


def plans_hub(fichier: str) -> list[str]:
    """PLANS_HUB de lib/plans.ts : les plans que Builder accepte du Hub."""
    with open(fichier, encoding="utf-8") as h:
        src = h.read()
    m = re.search(r"PLANS_HUB\s*=\s*\[([^\]]*)\]", src)
    if not m:
        raise ExtractionSuspecte("PLANS_HUB introuvable (lib/plans.ts)")
    return re.findall(r"'([a-z_]+)'", m.group(1))
