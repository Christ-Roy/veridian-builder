#!/usr/bin/env python3
"""Référence d'API de Builder et garde de couverture (Robert, 15/12/2026 : « tout doit être documenté, le CLI doit intégrer
toute l'API, et la distinction CLI admin / CLI client est essentielle » ; « si l'API est mise à jour, le CLI et la doc
doivent l'être aussi, avec le même système de blocage que les tests »).

Sources de vérité, jamais recopiées : les `route.ts` de l'App Router, les procédures tRPC montées dans appRouter (chacune
est une route : GET /api/trpc/<chemin> pour une requête, POST pour une mutation), les outils MCP (server/mcp/outils.ts et
la table OUTILS_PROCEDURES), le registre du CLI (cli/builder_cli.py, COMMANDES et EXEMPTIONS).

  python3 scripts/ci/api-reference.py            vérifie (Husky et CI) ; 0 vert, 1 rouge, 2 non abouti
  python3 scripts/ci/api-reference.py --ecrire   régénère docs/API.md

Rouge quand : une route ou une procédure n'a ni commande ni exemption motivée ; une commande cite une route ou un outil
qui n'existe plus ; une commande CLIENT cite une route d'administration ; une exemption vise une route couverte ou
disparue ; un outil MCP n'a pas de description ou pas de commande ; un outil délègue à une procédure disparue ;
docs/API.md n'est pas celui que l'on régénère (la doc doit être aussi avancée que l'API).
"""
from __future__ import annotations

import os
import re
import sys

RACINE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import extraire_api as X  # noqa: E402

DOC = os.path.join(RACINE, "docs", "API.md")
SRC = os.path.join(RACINE, "apps", "web", "client", "src")
TRPC = ("/api/trpc/[trpc]",)
# Identité prise dans l'entrée (16/12, schéma hérité de l'amont Onlook : project.create prenait `userId` du navigateur) :
# une procédure qui reçoit l'un de ces identifiants doit porter un contrôle d'appartenance côté serveur.
IDENTITES = r"\b(userId|ownerId|orgId|tenantId|hubTenantId|projectId|projetId|id|branchId|canvasId|frameId|conversationId|sandboxId|messageId|invitationId|deploymentId|verificationId)\s*:"
CONTROLE = r"verify[A-Z]\w*\(|connecteurDuProjet\(|exigerTour\(|ctx\.user\b"
UTILISATEUR = r"\b(userId|ownerId)\s*:"


def controle_identite(texte: str) -> str | None:
    """Faute d'une procédure (texte sans commentaires ni chaînes), ou None.
    A : elle reçoit une identité (ou un schéma nommé) sans s'appuyer sur la session ni appeler un contrôle verify….
    B : elle reçoit userId/ownerId et s'en sert sans l'avoir comparé à la session (la faille d'origine de project.create)."""
    m = re.search(r"\.input\(", texte)
    if not m:
        return None
    fin = X._bloc(texte, m.end() - 1)
    entree, corps = texte[m.end():fin], texte[fin:]
    if (re.search(IDENTITES, entree) or not re.match(r"\s*z\.", entree)) and not re.search(CONTROLE, corps):
        return "reçoit un identifiant sans contrôle d'appartenance (verifyProjectAccess…, session)"
    for cle in set(re.findall(UTILISATEUR, entree)):
        # Comparée à la session, ou procédure réservée au propriétaire (agir sur un autre compte : member.remove).
        if re.search(rf"input\.{cle}\b", corps) and not re.search(rf"input\.{cle}\s*[!=]==?\s*ctx\.user\.id|ctx\.user\.id\s*[!=]==?\s*input\.{cle}|verifyProjectOwner\(", corps):
            return f"se sert de input.{cle} sans le comparer à la session (ctx.user.id)"
    return None


PLANCHERS = {"routes HTTP": 10, "procédures tRPC": 80, "outils MCP": 20}


def non_abouti(msg: str):
    print(f"NON ABOUTI : {msg}")
    sys.exit(2)


def charger_cli():
    sys.path.insert(0, os.path.join(RACINE, "cli"))
    try:
        import builder_cli  # noqa: E402
    except Exception as e:  # le registre illisible : on ne conclut rien
        non_abouti(f"registre du CLI illisible ({e})")
    return builder_cli


def prog(c) -> str:
    return {"admin": "builder-admin ", "client": "builder ", "commun": "builder[-admin] "}[c.mode] + c.nom


def couvertes_par(cli, procs: dict[str, str]) -> dict[tuple[str, str], list]:
    """Route -> commandes qui la couvrent ; une commande client à `outil=` couvre aussi la procédure de cet outil."""
    par: dict[tuple[str, str], list] = {}
    for c in cli.COMMANDES:
        for r in c.routes:
            par.setdefault(tuple(r), []).append(c)
        if c.outil and c.outil in procs:
            par.setdefault(procs[c.outil], []).append(c)
    return par


def generer(http, trpc, outils, table, cli, cibles) -> str:
    procs = {o["nom"]: o["procedure"] for o in table}
    routes = {**http, **trpc}
    par = couvertes_par(cli, cibles)
    cmd_outil = {c.outil: c for c in cli.COMMANDES if c.outil}
    L = ["# Veridian Builder : référence d'API et des deux CLI", "",
         "> Généré par `python3 scripts/ci/api-reference.py --ecrire` depuis le code (routes, procédures tRPC, outils MCP, registre du CLI).",
         "> Ne pas éditer à la main : le push est refusé si ce fichier diffère de ce que l'on régénère.", "",
         "## Deux CLI, un seul code (`cli/builder_cli.py`)", "",
         "| | `builder-admin` (Veridian) | `builder` (client) |", "|---|---|---|",
         "| Qui | l'opérateur, sur le bastion | une organisation cliente, un script, son IA |",
         "| Authentification | secret du Hub (HMAC v2) pour le contrat Hub, gestes d'identité par le CLI `hub` | sa connexion Veridian (`veridian login`) ; les outils MCP de Builder par la porte du Hub (`veridian builder`) |",
         "| Portée | toute la plateforme | ses projets, dans l'espace choisi (`--org`) |",
         "| Refus | — | toute commande d'administration, AVANT tout appel réseau |", "",
         "Installation sur le bastion : `ln -s $PWD/cli/builder-admin ~/bin/builder-admin` (et `cli/builder` pour le client).",
         "Cible : `BUILDER_URL` (défaut `https://builder.app.veridian.site`). Codes de sortie : 0 fait, 1 refusé, 2 erreur ou non abouti.", "",
         "Organisation as code : `builder-admin appliquer <fichier> [--a-blanc]`, voir `docs/ORGANISATION-AS-CODE.md`.", ""]
    for titre, mode in (("Commandes `builder-admin`", "admin"), ("Commandes `builder`", "client"), ("Commandes communes aux deux", "commun")):
        L += [f"## {titre}", "", "| Commande | Ce qu'elle fait | Routes |", "|---|---|---|"]
        for c in sorted((c for c in cli.COMMANDES if c.mode == mode), key=lambda c: c.nom):
            r = [f"`{m} {ch}`" for m, ch in c.routes]
            if c.outil:
                r.append(f"outil `{c.outil}`" + (f" → `{procs[c.outil]}`" if c.outil in procs else ""))
            L.append(f"| `{c.nom}` | {c.aide.replace('|', '/')} | {'<br>'.join(r) or 'Hub'} |")
        L.append("")
    nc = sum(1 for k in routes if k in par)
    L += ["## Routes HTTP et procédures tRPC", "",
          f"{len(http)} routes HTTP et {len(trpc)} procédures tRPC (requête en GET, mutation en POST sur `/api/trpc/<chemin>`) : "
          f"{nc} couvertes par une commande, {len(routes) - nc} réservées à l'écran ou à une machine, chacune avec sa raison.", "",
          "| Méthode | Route | Fichier | Couverte par |", "|---|---|---|---|"]
    for (m, ch) in sorted(routes, key=lambda k: (k[1], k[0])):
        couv = ", ".join(sorted(f"`{prog(c)}`" for c in par.get((m, ch), []))) or f"{cli.EXEMPTIONS.get((m, ch), '?')}"
        L.append(f"| {m} | `{ch}` | `{routes[(m, ch)]}` | {couv.replace('|', '/')} |")
    L += ["", "## Outils MCP (`builder outil <nom>`, `veridian builder <nom>`)", "",
          "Servis par `/api/mcp` derrière la porte du Hub (jeton du Hub, espace signé exigé). Un outil de procédure appelle la procédure "
          "tRPC de l'écran (`server/mcp/outils-procedures.ts`) : mêmes contrôles, mêmes plans.", "",
          "| Outil | Commande | Écrit | Procédure | Description |", "|---|---|---|---|---|"]
    for o in sorted(outils, key=lambda o: o["nom"]):
        c = cmd_outil.get(o["nom"])
        L.append(f"| `{o['nom']}` | {f'`builder {c.nom}`' if c else '—'} | {'oui' if o['ecriture'] else 'non'} | "
                 f"{('`' + procs[o['nom']] + '`') if o['nom'] in procs else '—'} | {o['description'].replace('|', '/')} |")
    return "\n".join(L) + "\n"


def main():
    ecrire = "--ecrire" in sys.argv
    src = os.environ.get("API_REF_SRC", SRC)
    try:
        http = {k: v for k, v in X.routes_http(os.path.join(src, "app"), RACINE).items() if k[1] not in TRPC}
        trpc = X.procedures_trpc(os.path.join(src, "server"), RACINE)
        table = X.outils_procedures(os.path.join(src, "server", "mcp", "outils-procedures.ts"))
        outils = X.outils_mcp(os.path.join(src, "server", "mcp", "outils.ts")) + table
    except (X.ExtractionSuspecte, OSError, ValueError) as e:
        non_abouti(f"extraction de l'API ({e})")
    for quoi, n in (("routes HTTP", len(http)), ("procédures tRPC", len(trpc)), ("outils MCP", len(outils))):
        if n < PLANCHERS[quoi]:
            non_abouti(f"extraction suspecte : {n} {quoi} (plancher {PLANCHERS[quoi]})")
    cli = charger_cli()
    routes = {**http, **trpc}
    fautes = []
    noms_outils = {o["nom"] for o in outils}
    procs: dict[str, tuple[str, str]] = {}
    for o in table:
        cible = next((k for k in trpc if k[1] == f"/api/trpc/{o['procedure']}"), None)
        if cible is None:
            fautes.append(f"outil MCP {o['nom']} : la procédure {o['procedure']} n'existe plus")
        else:
            procs[o["nom"]] = cible
    par = couvertes_par(cli, procs)
    for c in cli.COMMANDES:
        for m, ch in c.routes:
            if (m, ch) not in routes:
                fautes.append(f"commande {c.nom} : la route {m} {ch} n'existe pas dans le code")
            if c.mode != "admin" and ch.startswith(cli.PREFIXES_ADMIN):
                fautes.append(f"FUITE : la commande {c.mode} « {c.nom} » cite une route d'administration ({m} {ch})")
        if c.outil and c.outil not in noms_outils:
            fautes.append(f"commande {c.nom} : l'outil MCP {c.outil} n'existe pas dans le code")
        if c.outil and c.mode == "admin":
            fautes.append(f"commande {c.nom} : un outil MCP passe par la connexion du client, pas par builder-admin")
        if not c.aide.strip():
            fautes.append(f"commande {c.nom} sans aide")
    for k in routes:
        if k not in par and not cli.EXEMPTIONS.get(k, "").strip():
            fautes.append(f"route sans commande ni exemption motivée : {k[0]} {k[1]} ({routes[k]}) — ajouter une commande dans cli/builder_cli.py")
    for k in cli.EXEMPTIONS:
        if k not in routes:
            fautes.append(f"exemption d'une route qui n'existe plus : {k[0]} {k[1]}")
        elif k in par:
            fautes.append(f"exemption inutile, la route est couverte : {k[0]} {k[1]}")
    try:
        plans = X.plans_hub(os.path.join(src, "lib", "plans.ts"))
    except (X.ExtractionSuspecte, OSError) as e:
        non_abouti(f"plans ({e})")
    if list(cli.PLANS) != plans:
        fautes.append(f"le CLI ne propose pas les plans de l'app : PLANS {list(cli.PLANS)} ≠ PLANS_HUB {plans} (lib/plans.ts)")
    avec_cmd = {c.outil for c in cli.COMMANDES if c.outil}
    for o in outils:
        if not o["description"].strip():
            fautes.append(f"outil MCP sans description : {o['nom']}")
        if o["nom"] not in avec_cmd:
            fautes.append(f"outil MCP sans commande dans le CLI client : {o['nom']}")
    textes = X.procedures_trpc(os.path.join(src, "server"), RACINE, avec_texte=True)
    for (m, ch), (fichier, texte) in textes.items():
        faute = controle_identite(texte)
        if faute:
            fautes.append(f"IDENTITÉ NON CONTRÔLÉE : {m} {ch} ({fichier}) {faute} : une identité vient de la session, jamais de l'entrée")
    attendu = generer(http, trpc, outils, table, cli, procs)
    if ecrire:
        os.makedirs(os.path.dirname(DOC), exist_ok=True)
        with open(DOC, "w", encoding="utf-8") as h:
            h.write(attendu)
        print(f"écrit {os.path.relpath(DOC, RACINE)}")
    else:
        try:
            with open(DOC, encoding="utf-8") as h:
                actuel = h.read()
        except OSError:
            actuel = ""
        if actuel != attendu:
            fautes.append("docs/API.md n'est pas à jour : python3 scripts/ci/api-reference.py --ecrire")
    if fautes:
        print("ROUGE : API, CLI et doc divergent")
        for f in fautes:
            print("  - " + f)
        sys.exit(1)
    nc = sum(1 for k in routes if k in par)
    print(f"VERT : {len(http)} routes HTTP et {len(trpc)} procédures tRPC ({nc} par une commande, {len(routes) - nc} écran ou machine motivés), "
          f"{len(outils)} outils MCP, {len(cli.COMMANDES)} commandes, aucune fuite admin vers client, docs/API.md à jour")


if __name__ == "__main__":
    main()
