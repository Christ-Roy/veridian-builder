#!/usr/bin/env python3
"""CLI de Veridian Builder : UN code, DEUX commandes (Robert, 15/12/2026).

  builder-admin   Veridian seulement (bastion). Secret du Hub (HMAC v2) pour les routes du contrat Hub, gestes du Hub
                  (`hub` : comptes, organisations, membres), et `appliquer` (organisation as code).
  builder         Le client. Sa connexion Veridian (`veridian login`) et les outils MCP de Builder par la porte du Hub
                  (`veridian builder <outil>`). Ne lit JAMAIS un secret de Veridian ; une commande d'administration est
                  refusée AVANT tout appel réseau.

Le registre COMMANDES est la source unique : l'aide, la référence d'API (docs/API.md) et le garde de couverture
(scripts/ci/api-reference.py, Husky et CI) en sont tirés. Une commande client qui porte `outil=` couvre la procédure tRPC
que cet outil appelle (table OUTILS_PROCEDURES du code, lue par le garde, jamais recopiée ici).
Codes de sortie : 0 fait, 1 refusé par l'app ou partiel, 2 erreur ou non abouti.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import hmac
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Callable

BASE = os.environ.get("BUILDER_URL", "https://builder.app.veridian.site").rstrip("/")
SITES_DOMAINE = os.environ.get("BUILDER_SITES_DOMAINE", "agence-veridian.fr")
CREDS = os.path.expanduser(os.environ.get("VERIDIAN_CREDS", "~/credentials/.all-creds.env"))
# Plans que Builder accepte du Hub : MÊME liste que PLANS_HUB (apps/web/client/src/lib/plans.ts), vérifiée par le garde.
PLANS = ("free", "freemium", "starter", "pro", "enterprise", "lifetime_site_vitrine", "lifetime_partner", "internal", "provisionne_max")


def die(msg: str, code: int = 2):
    print(msg, file=sys.stderr)
    sys.exit(code)


def sortie(statut: int, corps) -> None:
    if isinstance(corps, (dict, list)):
        # Une réponse non JSON (page d'erreur HTML, corps vide) rangée dans un rapport : rendue en texte, jamais un plantage.
        print(json.dumps(corps, ensure_ascii=False, indent=2,
                         default=lambda o: o.decode("utf-8", "replace")[:500] if isinstance(o, bytes) else str(o)))
    elif isinstance(corps, bytes):
        sys.stdout.write(corps.decode("utf-8", "replace"))
    elif corps:
        print(corps)
    # 207 : fait en partie, c'est un refus partiel (1), jamais un succès.
    sys.exit(0 if 200 <= statut < 300 and statut != 207 else 1 if statut == 207 or 400 <= statut < 500 else 2)


# --------------------------------------------------------------------------- transports

def _secret_hub() -> str:
    s = os.environ.get("BUILDER_HUB_API_SECRET")
    if s:
        return s
    try:
        with open(CREDS, encoding="utf-8") as f:
            for ligne in f:
                ligne = ligne.strip()
                if ligne.startswith("export "):
                    ligne = ligne[7:]
                if ligne.startswith("BUILDER_HUB_API_SECRET="):
                    return ligne.split("=", 1)[1].strip().strip("'\"")
    except OSError:
        pass
    die("NON ABOUTI : BUILDER_HUB_API_SECRET absent (environnement ou coffre). builder-admin ne tourne que chez Veridian.")
    return ""


class _SansRedirection(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def _http(methode: str, url: str, corps: bytes | None, entetes: dict, suivre: bool = True):
    req = urllib.request.Request(url, data=corps, method=methode, headers={"user-agent": "veridian-builder-cli", **entetes})
    opener = urllib.request.build_opener() if suivre else urllib.request.build_opener(_SansRedirection)
    try:
        r = opener.open(req, timeout=120)
        statut, brut, h = r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        statut, brut, h = e.code, e.read(), e.headers
    except urllib.error.URLError as e:
        die(f"NON ABOUTI : {url} injoignable ({e.reason})")
    if "json" in (h.get("content-type") or ""):
        try:
            return statut, json.loads(brut or b"null"), h
        except ValueError:
            pass
    return statut, brut, h


def hmac_hub(methode: str, chemin: str, corps=None):
    """Appel signé comme le Hub (v2 : horodatage, méthode, chemin, requête, empreinte du corps). Usage unique."""
    x = json.dumps(corps).encode() if corps is not None else b""
    ts = str(int(time.time() * 1000))
    u = urllib.parse.urlsplit(BASE + chemin)
    a_signer = "\n".join([ts, methode, u.path, u.query, hashlib.sha256(x).hexdigest()])
    sig = hmac.new(_secret_hub().encode(), a_signer.encode(), hashlib.sha256).hexdigest()
    h = {"content-type": "application/json", "x-veridian-sig-version": "2", "x-veridian-timestamp": ts, "x-veridian-hub-signature": sig}
    st, r, _ = _http(methode, BASE + chemin, x or None, h)
    return st, r


def public(methode: str, chemin: str):
    st, r, _ = _http(methode, BASE + chemin, None, {})
    return st, r


def mcp(outil: str, args: dict, org: str | None = None):
    """Un outil MCP de Builder, par la porte du Hub, avec la connexion Veridian de la personne (`veridian login`)."""
    v = shutil.which("veridian")
    if not v:
        die("NON ABOUTI : le CLI `veridian` manque (installation : https://app.veridian.site, puis `veridian login`).")
    cmd = [v, "builder", outil, json.dumps(args, ensure_ascii=False)] + (["--org", org] if org else [])
    p = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    brut = (p.stdout or p.stderr).strip()
    # En échec, `veridian` préfixe la réponse de l'outil (« veridian : {...} ») : on rend l'objet, pas le texte.
    for texte in (brut, brut.split(" : ", 1)[-1]):
        try:
            r = json.loads(texte)
        except ValueError:
            continue
        if isinstance(r, dict) and r.get("error") == "tenant_requis" and not org:
            r["conseil"] = "ajoutez --org <organisation> (id ou nom) : Builder agit toujours dans un espace choisi"
        return (200 if p.returncode == 0 else 400), r
    return (200 if p.returncode == 0 else 400), (p.stdout + p.stderr).strip()


def hub_cli(*args: str):
    """Geste d'identité : seul le Hub crée un compte ou une organisation. On appelle son CLI d'administration."""
    h = shutil.which("hub") or os.path.expanduser("~/bin/hub")
    if not os.path.exists(h):
        die("NON ABOUTI : CLI `hub` introuvable (skill hub-admin).")
    p = subprocess.run([h, *args], capture_output=True, text=True, timeout=180)
    try:
        return p.returncode, json.loads(p.stdout)
    except ValueError:
        return p.returncode, (p.stdout + p.stderr).strip()


# --------------------------------------------------------------------------- registre

@dataclass
class Commande:
    nom: str
    mode: str  # "admin" | "client" | "commun"
    aide: str
    routes: list[tuple[str, str]]  # (MÉTHODE, chemin du dépôt, ex. /api/tenants/[id]/status)
    fn: Callable
    args: list[tuple[tuple, dict]] = field(default_factory=list)
    outil: str | None = None  # outil MCP appelé (client) : couvre la procédure tRPC qu'il délègue


COMMANDES: list[Commande] = []


def commande(nom, mode, aide, routes=(), args=(), outil=None):
    def deco(fn):
        COMMANDES.append(Commande(nom, mode, aide, list(routes), fn, list(args), outil))
        return fn
    return deco


def A(*n, **k):
    return (n, k)


def lire_json(v: str | None):
    if v is None:
        return None
    if v == "-":
        return json.load(sys.stdin)
    if v.startswith("@"):
        with open(v[1:], encoding="utf-8") as f:
            return json.load(f)
    return json.loads(v)


MCP = [("POST", "/api/mcp")]
ORG = A("--org", help="organisation (id ou nom) ; défaut : l'espace par défaut de votre compte")


# --- commun : public

@commande("sante", "commun", "État de l'app (base comprise) et version servie.", [("GET", "/api/health")])
def c_sante(a):
    sortie(*public("GET", "/api/health"))


@commande("site", "commun", f"Lit une page d'un site publié (<slug>.{SITES_DOMAINE}) ; --entetes : statut et en-têtes seuls (HEAD).",
          [("GET", "/site-publie/[[...chemin]]"), ("HEAD", "/site-publie/[[...chemin]]")],
          [A("slug"), A("chemin", nargs="?", default="/"), A("--entetes", action="store_true")])
def c_site(a):
    url = f"https://{a.slug}.{SITES_DOMAINE}/{a.chemin.lstrip('/')}"
    st, r, h = _http("HEAD" if a.entetes else "GET", url, None, {}, suivre=False)
    if a.entetes:
        sortie(st if st < 400 else st, {"statut": st, "url": url, **{k.lower(): v for k, v in h.items() if k.lower() in (
            "content-type", "content-length", "cache-control", "location", "etag", "last-modified")}})
    sortie(st, r)


@commande("fichier:public", "commun", "Télécharge un fichier public de l'app (image de produit, logo) : <bucket>/<chemin>.",
          [("GET", "/api/fichiers/[...cle]")], [A("cle"), A("--sortie", help="fichier où l'écrire (défaut : sortie standard)")])
def c_fichier_public(a):
    st, r, h = _http("GET", BASE + "/api/fichiers/" + "/".join(urllib.parse.quote(x) for x in a.cle.strip("/").split("/")), None, {})
    if st != 200 or not a.sortie:
        sortie(st, r if isinstance(r, (dict, list)) else (r if st == 200 else {"statut": st}))
    with open(a.sortie, "wb") as f:
        f.write(r if isinstance(r, bytes) else json.dumps(r).encode())
    sortie(200, {"fichier": a.sortie, "type": h.get("content-type"), "octets": os.path.getsize(a.sortie)})


# --- client : outils MCP par la porte du Hub (sa connexion Veridian)

def outil_simple(nom_cmd: str, outil: str, aide: str, args=(), corps: Callable | None = None):
    """Commande client qui appelle un outil MCP ; `corps(a)` construit ses arguments (défaut : projectId)."""
    def fn(a):
        sortie(*mcp(outil, corps(a) if corps else {"projectId": a.projet}, a.org))
    commande(nom_cmd, "client", aide, MCP, [*args, ORG], outil=outil)(fn)


@commande("outils", "client", "Les outils MCP de Builder ouverts à votre compte (`veridian builder`).", MCP)
def c_outils(a):
    v = shutil.which("veridian") or die("NON ABOUTI : CLI `veridian` absent")
    sys.exit(subprocess.run([v, "builder"]).returncode)


@commande("outil", "client", "Exécute un outil MCP par son nom : builder outil publication_etat '{\"projectId\":\"…\"}' [--org …].", MCP,
          [A("nom"), A("json", nargs="?", default="{}"), ORG])
def c_outil(a):
    sortie(*mcp(a.nom, lire_json(a.json) or {}, a.org))


P = A("projet", help="identifiant du projet (UUID, voir `builder projets`)")

outil_simple("projets", "projets_lister", "Vos projets Builder dans l'espace choisi.", (), lambda a: {})
outil_simple("projet:creer", "projet_creer", "Crée un projet vierge dans l'espace choisi (--org) ; l'atelier démarre à la première ouverture.",
             (A("nom"), A("--description")), lambda a: {"name": a.nom, **({"description": a.description} if a.description else {})})
outil_simple("projet", "projet_lire", "Un projet : nom, description, dates, aperçu.", (P,))
outil_simple("projet:renommer", "projet_modifier", "Renomme un projet (et sa description avec --description).",
             (P, A("nom"), A("--description")),
             lambda a: {"id": a.projet, "name": a.nom, **({"metadata": {"description": a.description}} if a.description else {})})
outil_simple("projet:supprimer", "projet_supprimer", "Supprime un projet dont vous êtes propriétaire (exige --confirmer).",
             (P, A("--confirmer", action="store_true")),
             lambda a: {"id": a.projet} if a.confirmer else die("refusé : ajouter --confirmer (suppression d'un projet)", 1))
outil_simple("fichiers", "fichiers_lister", "Fichiers d'un dossier du projet (vide = racine).", (P, A("dossier", nargs="?", default="")),
             lambda a: {"projet": a.projet, "dossier": a.dossier})
outil_simple("fichier:lire", "fichier_lire", "Lit un fichier texte du projet.", (P, A("chemin")),
             lambda a: {"projet": a.projet, "chemin": a.chemin})
outil_simple("fichier:ecrire", "fichier_ecrire", "Remplace un fichier du projet (exige un tour ouvert par Builder) : contenu par --contenu ou @fichier.",
             (P, A("chemin"), A("--contenu", required=True)),
             lambda a: {"projet": a.projet, "chemin": a.chemin, "contenu": _contenu(a.contenu)})
outil_simple("fichier:creer", "fichier_creer", "Crée un fichier du projet, refusé s'il existe (exige un tour ouvert par Builder).",
             (P, A("chemin"), A("--contenu", required=True)),
             lambda a: {"projet": a.projet, "chemin": a.chemin, "contenu": _contenu(a.contenu)})
outil_simple("apercu", "apercu_lancer", "Lance (ou relance avec --relancer) l'aperçu du projet et donne son adresse.",
             (P, A("--relancer", action="store_true")), lambda a: {"projet": a.projet, **({"relancer": True} if a.relancer else {})})
outil_simple("publication", "publication_etat", "État de publication du site du projet.", (P,))
outil_simple("publier", "publication_publier", f"Publie le site du projet sous <slug>.{SITES_DOMAINE} (plan requis).", (P, A("slug")),
             lambda a: {"projectId": a.projet, "slug": a.slug})
outil_simple("publication:revenir", "publication_revenir", "Remet en ligne la version publiée précédente.", (P,))
outil_simple("publication:retirer", "publication_retirer", "Retire le site publié (exige --confirmer).", (P, A("--confirmer", action="store_true")),
             lambda a: {"projectId": a.projet} if a.confirmer else die("refusé : ajouter --confirmer (retrait du site publié)", 1))
outil_simple("domaines", "domaines_lister", "Domaines du projet : aperçu et domaine publié.", (P,))
outil_simple("membres", "membres_lister", "Personnes qui ont accès au projet.", (P,))
outil_simple("invitations", "invitations_lister", "Invitations en attente sur le projet.", (P,))
outil_simple("boutique", "boutique_etat", "Boutique reliée au projet, ou aucune.", (P,))
outil_simple("boutique:delier", "boutique_delier", "Délie la boutique du projet (exige --confirmer ; la boutique elle-même ne change pas).",
             (P, A("--confirmer", action="store_true")),
             lambda a: {"projectId": a.projet} if a.confirmer else die("refusé : ajouter --confirmer (déliaison de la boutique)", 1))
outil_simple("boutique:gabarits", "boutique_fichiers", "Gabarits de la boutique posés dans le projet.", (P,))
APRES = A("--apres", help="curseur de la page suivante")
outil_simple("produits", "boutique_produits", "Produits de la boutique reliée (par page).", (P, APRES),
             lambda a: {"projectId": a.projet, **({"apres": a.apres} if a.apres else {})})
outil_simple("produit:creer", "boutique_produit_creer", "Ajoute un produit : --json '{\"nom\",\"prix\",…}' (ou @fichier.json).",
             (P, A("--json", required=True)), lambda a: {"projectId": a.projet, "produit": lire_json(a.json)})
outil_simple("produit:modifier", "boutique_produit_modifier", "Modifie un produit : --json '{…}' (champs de l'outil boutique_produit_modifier).",
             (P, A("--json", required=True)), lambda a: {"projectId": a.projet, **lire_json(a.json)})
outil_simple("commandes", "boutique_commandes", "Commandes de la boutique reliée (par page).", (P, APRES),
             lambda a: {"projectId": a.projet, **({"apres": a.apres} if a.apres else {})})
outil_simple("clients", "boutique_clients", "Clients de la boutique reliée (par page).", (P, APRES),
             lambda a: {"projectId": a.projet, **({"apres": a.apres} if a.apres else {})})
outil_simple("boutique:utilisateurs", "boutique_utilisateurs", "Utilisateurs du back-office de la boutique reliée.", (P,))


def _contenu(v: str) -> str:
    if v.startswith("@"):
        with open(v[1:], encoding="utf-8") as f:
            return f.read()
    return v


# --- admin : espaces (contrat Hub, HMAC)

@commande("espace:etat", "admin", "État d'un espace : plan, projets, sites publiés, boutiques reliées.", [("GET", "/api/tenants/[id]/status")],
          [A("tenant")])
def c_espace_etat(a):
    sortie(*hmac_hub("GET", f"/api/tenants/{urllib.parse.quote(a.tenant)}/status"))


@commande("espace:provisionner", "admin", "Crée ou confirme l'espace d'une organisation du Hub avec son plan (idempotent).",
          [("POST", "/api/tenants/provision")], [A("tenant"), A("proprietaire", help="adresse du propriétaire"), A("--plan", default="provisionne_max", choices=PLANS)])
def c_provision(a):
    sortie(*hmac_hub("POST", "/api/tenants/provision", {"tenant_id": a.tenant, "owner_email": a.proprietaire, "plan": a.plan}))


@commande("espace:plan", "admin", "Pose le plan d'un espace (un plan offert résiste à la facturation).", [("POST", "/api/tenants/update-plan")],
          [A("tenant"), A("plan", choices=PLANS), A("--source", default="hub", choices=["hub", "grant_manual", "stripe", "stripe_trial", "downgrade_auto"])])
def c_plan(a):
    sortie(*hmac_hub("POST", "/api/tenants/update-plan", {"tenant_id": a.tenant, "plan": a.plan, "plan_source": a.source}))


@commande("espace:supprimer", "admin", "Retire la copie du plan d'un espace (ses organisations retombent en freemium ; projets intacts).",
          [("DELETE", "/api/tenants/[id]")], [A("tenant"), A("--confirmer", action="store_true")])
def c_espace_supprimer(a):
    if not a.confirmer:
        die("refusé : ajouter --confirmer (retrait de l'espace)", 1)
    sortie(*hmac_hub("DELETE", f"/api/tenants/{urllib.parse.quote(a.tenant)}"))


@commande("projet:creer-pour", "admin", "Crée un projet vierge pour le propriétaire d'un espace (rejouable par le nom ; propriétaire connu de Builder exigé).",
          [("POST", "/api/tenants/[id]/projets")], [A("tenant"), A("nom"), A("--description")])
def c_projet_pour(a):
    sortie(*hmac_hub("POST", f"/api/tenants/{urllib.parse.quote(a.tenant)}/projets", {"nom": a.nom, **({"description": a.description} if a.description else {})}))


@commande("org:synchroniser", "admin", "Document d'organisation du Hub : l'appliquer (--json, ce que le Hub émet quand une organisation coche Builder) ou lire sa version servie (sans --json).",
          [("POST", "/api/hub/organisations/sync"), ("GET", "/api/hub/organisations/sync")], [A("tenant"), A("--json")])
def c_org_sync(a):
    if a.json:
        sortie(*hmac_hub("POST", "/api/hub/organisations/sync", lire_json(a.json)))
    sortie(*hmac_hub("GET", "/api/hub/organisations/sync?hub_tenant_id=" + urllib.parse.quote(a.tenant)))


@commande("utilisateur", "admin", "Un compte Builder par son adresse ou son hub_user_id : espace (organisation) retenu à l'entrée OIDC.",
          [("GET", "/api/users/by-email")], [A("qui", help="adresse ou hub_user_id")])
def c_user(a):
    cle = "email" if "@" in a.qui else "hub_user_id"
    sortie(*hmac_hub("GET", f"/api/users/by-email?{cle}=" + urllib.parse.quote(a.qui)))


# --- admin : organisation as code

CLES_FICHIER = {"nom", "responsable", "tenant", "type", "apps", "plan", "membres", "projets"}


def lire_description(chemin: str) -> dict:
    with open(chemin, encoding="utf-8") as f:
        if chemin.endswith((".yaml", ".yml")):
            try:
                import yaml
            except ImportError:
                die("NON ABOUTI : PyYAML absent ; écrire le fichier en JSON")
            d = yaml.safe_load(f) or {}
        else:
            d = json.load(f)
    if not isinstance(d, dict):
        die("fichier refusé : un objet est attendu (voir docs/ORGANISATION-AS-CODE.md)", 1)
    return d


def valider_description(d: dict) -> list[str]:
    """Toutes les fautes d'un fichier, AVANT le premier appel : un fichier faux ne fait rien à moitié."""
    f = []
    inconnues = set(d) - CLES_FICHIER
    if inconnues:
        f.append(f"clés inconnues : {sorted(inconnues)} (connues : {sorted(CLES_FICHIER)})")
    if not d.get("nom"):
        f.append("« nom » exigé")
    if not (d.get("responsable") or {}).get("email") or "@" not in str((d.get("responsable") or {}).get("email")):
        f.append("« responsable.email » exigé")
    if d.get("plan") is not None and d.get("plan") not in PLANS:
        f.append(f"plan inconnu : {d.get('plan')} (connus : {', '.join(PLANS)})")
    if d.get("type", "organisation") not in ("organisation", "individuel"):
        f.append("« type » : organisation ou individuel")
    apps = d.get("apps", ["builder"])
    if not isinstance(apps, list) or "builder" not in apps:
        f.append("« apps » doit contenir builder")
    for i, m in enumerate(d.get("membres") or []):
        email = m.get("email") if isinstance(m, dict) else m
        if not isinstance(email, str) or "@" not in email:
            f.append(f"membre {i + 1} : adresse invalide")
        if isinstance(m, dict) and m.get("role", "member") not in ("member", "admin"):
            f.append(f"membre {i + 1} : rôle member ou admin")
    noms = []
    for i, p in enumerate(d.get("projets") or []):
        nom_p = p.get("nom") if isinstance(p, dict) else p
        if not isinstance(nom_p, str) or not nom_p.strip() or len(nom_p) > 120:
            f.append(f"projet {i + 1} : « nom » exigé (120 caractères au plus)")
        elif nom_p in noms:
            f.append(f"projet {i + 1} : nom en double ({nom_p})")
        else:
            noms.append(nom_p)
        if isinstance(p, dict) and set(p) - {"nom", "description"}:
            f.append(f"projet {i + 1} : clés inconnues {sorted(set(p) - {'nom', 'description'})}")
    return f


@commande("appliquer", "admin",
          "Organisation as code : applique un fichier YAML ou JSON (organisation et responsable au Hub, autres apps cochées, espace "
          "Builder et plan, membres pré-inscrits, projets vierges préremplis). Rejouable : ne refait que ce qui manque. --a-blanc : le plan seul.",
          [("GET", "/api/tenants/[id]/status"), ("POST", "/api/tenants/provision"), ("POST", "/api/tenants/update-plan"),
           ("POST", "/api/tenants/[id]/projets")],
          [A("fichier"), A("--a-blanc", action="store_true"),
           A("--adresse-de-test-prouvee", action="store_true", help="espace jetable : responsable e2e-…@test.veridian.site prouvé d'office")])
def c_appliquer(a):
    d = lire_description(a.fichier)
    fautes = valider_description(d)
    if fautes:
        die("fichier refusé, rien n'a été fait :\n  - " + "\n  - ".join(fautes), 1)
    nom, resp = d["nom"], d["responsable"]
    plan_voulu = d.get("plan", "provisionne_max")
    plan: list[dict] = []

    def etape(quoi, etat, detail=None):
        plan.append({"etape": quoi, "etat": etat, **({"detail": detail} if detail not in (None, "", [], {}) else {})})

    # 1. Organisation au Hub (seul à créer une identité).
    T = d.get("tenant")
    hub_user_id = None
    if not T:
        if a.a_blanc:
            etape("organisation au Hub", "a_verifier", "créée ou retrouvée avec le compte du responsable")
        else:
            rc, r = hub_cli("users:create", resp["email"], "--organisation", *(["--name", resp["nom"]] if resp.get("nom") else []),
                            *(["--adresse-de-test-prouvee"] if a.adresse_de_test_prouvee else []))
            T = (r.get("organisation") or {}).get("tenant_id") if isinstance(r, dict) else None
            hub_user_id = r.get("supabase_user_id") if isinstance(r, dict) else None
            etape("organisation au Hub", ("deja" if isinstance(r, dict) and r.get("already_existed") else "fait") if T else "echec", None if T else r)
            if not T:
                sortie(500, {"plan": plan})
    # 2-3. Espace Builder et plan, lus tels qu'ils sont.
    etat = None
    if T:
        st, etat = hmac_hub("GET", f"/api/tenants/{urllib.parse.quote(T)}/status")
        if st != 200 or not isinstance(etat, dict):
            etape("espace Builder", "echec", {"statut": st, "reponse": etat})
            etat = None
    if etat is not None and not etat.get("relie"):
        if a.a_blanc:
            etape("espace Builder", "a_creer", {"plan": plan_voulu})
        else:
            st, r = hmac_hub("POST", "/api/tenants/provision", provision(T, resp, plan_voulu, nom, hub_user_id))
            etape("espace Builder", "fait" if st == 200 else "echec", None if st == 200 else r)
            etat = {"relie": st == 200, "plan": plan_voulu if st == 200 else None,
                    "proprietaire_connu": st == 200 and isinstance(r, dict) and bool(r.get("proprietaire")), "liste_projets": []}
    elif etat is not None:
        etape("espace Builder", "deja", {"projets": etat.get("projets"), "sites": len(etat.get("sites", []))})
        # Espace déjà là mais propriétaire inconnu de Builder : la provision (idempotente) pose sa copie, s'il est connu du Hub.
        if not etat.get("proprietaire_connu") and hub_user_id and not a.a_blanc and (d.get("projets") or []):
            st, r = hmac_hub("POST", "/api/tenants/provision", provision(T, resp, etat.get("plan") or plan_voulu, nom, hub_user_id))
            etat["proprietaire_connu"] = st == 200 and isinstance(r, dict) and bool(r.get("proprietaire"))
            etape("copie du propriétaire dans Builder", "fait" if etat["proprietaire_connu"] else "echec", None if etat["proprietaire_connu"] else r)
    if etat is not None and etat.get("relie") and etat.get("plan") != plan_voulu:
        if a.a_blanc:
            etape(f"plan {plan_voulu}", "a_faire", {"actuel": etat.get("plan")})
        else:
            st, r = hmac_hub("POST", "/api/tenants/update-plan", {"tenant_id": T, "plan": plan_voulu, "plan_source": "hub"})
            etape(f"plan {plan_voulu}", "fait" if st == 200 else "echec", r if st != 200 else {"avant": r.get("previous_plan")})
    elif etat is not None and etat.get("relie"):
        etape(f"plan {plan_voulu}", "deja")
    elif a.a_blanc and not T:
        etape("espace Builder", "a_creer", {"plan": plan_voulu})
    # 4. Organisation réglée au Hub avec ses apps, Builder compris (module du Hub depuis le 16/12) : le Hub émet son document
    # vers chaque app ; pour Builder, POST /api/hub/organisations/sync puis relecture de la version servie (« applique »).
    # Après l'étape 3 : sans espace Builder, l'émission serait refusée (tenant_not_linked).
    modules_hub = list(d.get("apps", ["builder"]))
    args_org = ["org", "regler", T or "-", "--type", d.get("type", "organisation"), "--nom", nom, "--modules", ",".join(modules_hub)]
    if not T:
        etape("organisation réglée au Hub", "a_faire", {"apps": modules_hub})
    elif a.a_blanc:
        rc, r = hub_cli(*args_org, "--a-blanc")
        premiere = isinstance(r, dict) and r.get("error") == "organisation_non_reglee"
        etape("organisation réglée au Hub", "a_faire" if rc == 0 or premiere else "echec", {"apps": modules_hub} if premiere else r)
    else:
        rc, r = hub_cli(*args_org)
        emissions = r.get("emissions", []) if isinstance(r, dict) else []
        ok = rc == 0 and all(e.get("etat") == "applique" for e in emissions)
        vers_builder = next((e for e in emissions if e.get("app") == "builder"), None)
        etape("organisation réglée au Hub", "fait" if ok else "echec",
              {"builder": vers_builder.get("etat")} if ok and vers_builder else (None if ok else r))
    # 5. Membres : pré-inscrits au Hub (ils entrent avec leur adresse prouvée, puis rejoignent l'organisation).
    membres = [{"email": m["email"].strip().lower(), "role": m.get("role", "member")} if isinstance(m, dict) else {"email": m.strip().lower(), "role": "member"}
               for m in d.get("membres") or []]
    if membres and T:
        with tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False) as f:
            w = csv.writer(f)
            w.writerow(["email", "role"])
            for m in membres:
                w.writerow([m["email"], m["role"]])
        rc, r = hub_cli("org", "importer", T, f.name, *(["--a-blanc"] if a.a_blanc else []))
        os.unlink(f.name)
        lignes = r.get("lignes", []) if isinstance(r, dict) else []
        etape("membres", ("a_faire" if a.a_blanc else "fait") if rc == 0 else "echec", [[l.get("email"), l.get("etat")] for l in lignes] or r)
    elif membres:
        etape("membres", "a_faire", [m["email"] for m in membres])
    # 6. Projets vierges préremplis, pour le propriétaire, dans CET espace (rejouables par le nom).
    existants = {p.get("nom") for p in (etat or {}).get("liste_projets", [])}
    for p in d.get("projets") or []:
        nom_p, desc = (p.get("nom"), p.get("description")) if isinstance(p, dict) else (p, None)
        quoi = f"projet « {nom_p} »"
        if nom_p in existants:
            etape(quoi, "deja")
        elif a.a_blanc or not T or not (etat or {}).get("relie"):
            etape(quoi, "a_faire")
        else:
            st, r = hmac_hub("POST", f"/api/tenants/{urllib.parse.quote(T)}/projets", {"nom": nom_p, **({"description": desc} if desc else {})})
            if st in (200, 201) and isinstance(r, dict):
                etape(quoi, "fait" if r.get("cree") else "deja", {"id": (r.get("projet") or {}).get("id")})
            elif isinstance(r, dict) and r.get("error") == "proprietaire_inconnu":
                etape(quoi, "en_attente", "propriétaire inconnu de Builder : rejouer après sa première connexion")
            else:
                etape(quoi, "echec", r)
    echecs = [e for e in plan if e["etat"] == "echec"]
    sortie(500 if echecs and len(echecs) == len(plan) else 207 if echecs else 200,
           {"organisation": T, "a_blanc": a.a_blanc, "plan": plan,
            "entree": f"Chaque personne va sur {BASE}, clique « Se connecter » et entre avec SON adresse ; elle arrive dans l'espace de l'organisation."})


def provision(T: str, resp: dict, plan: str, nom: str, hub_user_id: str | None) -> dict:
    """Corps de /api/tenants/provision ; avec l'identifiant Hub du responsable, Builder pose sa copie locale (projets préremplis)."""
    return {"tenant_id": T, "owner_email": resp["email"].lower(), "plan": plan, "workspace_name": nom,
            **({"metadata": {"hub_user_id": hub_user_id}} if hub_user_id else {})}


# --------------------------------------------------------------------------- exemptions (écran ou machine, jamais un humain en CLI)
# Chaque route ou procédure sans commande est listée ICI avec sa raison et l'équivalent en CLI s'il existe. Le garde refuse
# une route ni couverte ni listée, et une exemption d'une route disparue ou déjà couverte.

CANEVAS = "écran : canevas de l'éditeur (cadres, vues, positions) ; sans objet hors du navigateur."
CHAT = ("écran : fil du chat de l'éditeur, écrit par le navigateur au fil d'un tour (abonnement : jamais hors d'une action de "
        "l'utilisateur dans l'éditeur) ; en CLI, l'IA agit par `builder fichier:*` dans un tour ouvert par Builder.")
ATELIER = "écran : cycle de l'atelier piloté par l'éditeur ouvert (création, réveil, veille, branches) ; en CLI : `builder apercu`."
TOUR = "écran : un tour naît d'un message du chat dans l'éditeur, jamais d'un script (règle de l'abonnement Claude)."
DOMAINE = "écran : domaine personnalisé, vérification DNS guidée pas à pas ; en CLI : `builder domaines` (lecture)."
GITHUB = "écran : installation de la GitHub App (redirections GitHub) ; lot « GitHub aller-retour »."
PARTAGE = "écran : partage d'un projet (lien reçu par mail, choix des personnes) ; en CLI : `builder membres`, `builder invitations`."
COMPTE = "écran : compte et préférences ; l'identité vit au Hub (`veridian whoami`)."

EXEMPTIONS: dict[tuple[str, str], str] = {
    # HTTP
    ("GET", "/api/auth/login"): "écran : départ vers le Hub pour se connecter ; en CLI : `veridian login`.",
    ("POST", "/api/auth/logout"): "écran : bouton « Se déconnecter » ; en CLI : `veridian logout`.",
    ("POST", "/api/auth/backchannel-logout"): "machine : déconnexion OIDC poussée par le Hub (jeton de déconnexion signé).",
    ("GET", "/auth/callback"): "écran : retour OIDC du Hub (code + PKCE) ; en CLI : `veridian login`.",
    ("POST", "/api/chat"): "écran : flux du chat IA de l'éditeur (outils exécutés dans le navigateur, initiative de l'utilisateur) ; jamais en script.",
    ("GET", "/api/mcp"): "machine : 405, le MCP ne se sert qu'en POST (`builder outils`).",
    # tRPC : canevas
    **{("GET" if p.split(".")[-1].startswith("get") else "POST", f"/api/trpc/{p}"): CANEVAS for p in (
        "frame.create", "frame.delete", "frame.get", "frame.getByCanvas", "frame.update",
        "userCanvas.get", "userCanvas.getWithFrames", "userCanvas.update")},
    ("GET", "/api/trpc/project.getProjectWithCanvas"): CANEVAS,
    ("POST", "/api/trpc/project.captureScreenshot"): "écran : vignette du projet prise dans le navigateur.",
    # tRPC : chat
    **{(m, f"/api/trpc/chat.{p}"): CHAT for m, p in (
        ("POST", "conversation.delete"), ("POST", "conversation.generateTitle"), ("GET", "conversation.get"),
        ("GET", "conversation.getAll"), ("POST", "conversation.update"), ("POST", "conversation.upsert"),
        ("POST", "message.delete"), ("GET", "message.getAll"), ("POST", "message.replaceConversationMessages"),
        ("POST", "message.update"), ("POST", "message.updateCheckpoints"), ("POST", "message.upsert"),
        ("POST", "message.upsertMany"), ("POST", "suggestions.generate"))},
    # tRPC : atelier
    **{(m, f"/api/trpc/{p}"): ATELIER for m, p in (
        ("GET", "sandbox.apercu"), ("POST", "sandbox.create"), ("POST", "sandbox.createFromGitHub"), ("POST", "sandbox.delete"),
        ("POST", "sandbox.fork"), ("POST", "sandbox.hibernate"), ("GET", "sandbox.porte"), ("POST", "sandbox.start"),
        ("POST", "branch.create"), ("POST", "branch.createBlank"), ("POST", "branch.delete"), ("POST", "branch.fork"),
        ("GET", "branch.getByProjectId"), ("POST", "branch.update"),
        ("GET", "project.createRequest.getPendingRequest"), ("POST", "project.createRequest.updateStatus"))},
    ("POST", "/api/trpc/project.create"): ("écran : un projet naît d'un atelier tout juste créé par le navigateur (identifiant et "
                                           "adresse de l'atelier) ; en CLI : pas encore (lot « projet créé côté serveur » pour `appliquer`)."),
    ("POST", "/api/trpc/project.fork"): "écran : duplication d'un projet avec son atelier ; même lot que project.create.",
    ("POST", "/api/trpc/project.generateName"): "machine : nom proposé par l'IA à la création (initiative automatique, refusée en abonnement).",
    ("GET", "/api/trpc/project.hasAccess"): "écran : garde de la page du projet ; en CLI : `builder projet` (refusé sans accès).",
    ("GET", "/api/trpc/project.getPreviewProjects"): "écran : liste de la page d'accueil ; en CLI : `builder projets`.",
    ("GET", "/api/trpc/project.list"): "écran : liste des projets de l'éditeur ; en CLI : `builder projets` (outil projets_lister, filtré par espace).",
    ("POST", "/api/trpc/project.addTag"): "écran : étiquettes de la liste des projets.",
    ("POST", "/api/trpc/project.removeTag"): "écran : étiquettes de la liste des projets.",
    # tRPC : tours
    **{(m, f"/api/trpc/tour.{p}"): TOUR for m, p in (("POST", "annuler"), ("POST", "fermer"), ("GET", "fichiers"), ("POST", "ouvrir"))},
    # tRPC : domaines
    **{(m, f"/api/trpc/domain.{p}"): DOMAINE for m, p in (
        ("GET", "custom.get"), ("GET", "custom.getOwnedDomains"), ("POST", "custom.remove"),
        ("POST", "preview.create"), ("GET", "preview.get"),
        ("POST", "verification.create"), ("GET", "verification.getActive"), ("POST", "verification.remove"),
        ("POST", "verification.verify"), ("POST", "verification.verifyOwnedDomain"))},
    # tRPC : GitHub
    **{(m, f"/api/trpc/github.{p}"): GITHUB for m, p in (
        ("GET", "checkGitHubAppInstallation"), ("POST", "generateInstallationUrl"), ("GET", "getOrganizations"), ("GET", "getRepo"),
        ("GET", "getRepoFiles"), ("GET", "getRepositoriesWithApp"), ("POST", "handleInstallationCallbackUrl"), ("POST", "validate"))},
    # tRPC : partage
    **{(m, f"/api/trpc/{p}"): PARTAGE for m, p in (
        ("POST", "invitation.accept"), ("POST", "invitation.create"), ("POST", "invitation.delete"), ("GET", "invitation.get"),
        ("GET", "invitation.getWithoutToken"), ("GET", "invitation.suggested"), ("POST", "member.remove"))},
    # tRPC : réglages, compteurs, compte
    ("POST", "/api/trpc/settings.delete"): "écran : réglages d'exécution du projet (commandes de l'atelier).",
    ("GET", "/api/trpc/settings.get"): "écran : réglages d'exécution du projet (commandes de l'atelier).",
    ("POST", "/api/trpc/settings.upsert"): "écran : réglages d'exécution du projet (commandes de l'atelier).",
    ("GET", "/api/trpc/usage.get"): "écran : compteur d'usage affiché dans l'éditeur.",
    ("POST", "/api/trpc/usage.increment"): "machine : compteur d'usage tenu par l'éditeur à chaque message.",
    ("POST", "/api/trpc/usage.revertIncrement"): "machine : compteur d'usage tenu par l'éditeur (message annulé).",
    ("GET", "/api/trpc/user.get"): COMPTE,
    ("GET", "/api/trpc/user.getById"): COMPTE,
    ("GET", "/api/trpc/user.settings.get"): COMPTE,
    ("POST", "/api/trpc/user.settings.upsert"): COMPTE,
    ("POST", "/api/trpc/user.delete"): "refusé par l'app : un compte se supprime au Hub (`hub delete-tenant`).",
    ("POST", "/api/trpc/boutique.relier"): ("écran : la clé privée de la boutique se saisit dans l'écran ; elle ne transite jamais par la "
                                            "porte MCP ni un journal."),
}


def couverture() -> dict:
    return {
        "commandes": [{"nom": c.nom, "mode": c.mode, "aide": c.aide, "routes": [list(r) for r in c.routes], "outil": c.outil} for c in COMMANDES],
        "exemptions": [{"route": list(k), "raison": v} for k, v in EXEMPTIONS.items()],
    }


# Routes que SEUL le Hub (ou l'opérateur) peut appeler : une commande client qui en citerait une est une fuite.
PREFIXES_ADMIN = ("/api/tenants", "/api/users/", "/api/hub/", "/api/sso/")


# --------------------------------------------------------------------------- entrée

def main(mode: str) -> None:
    prog = "builder-admin" if mode == "admin" else "builder"
    visibles = [c for c in COMMANDES if c.mode in (mode, "commun")]
    if len(sys.argv) > 1 and sys.argv[1] == "__couverture":
        print(json.dumps(couverture(), ensure_ascii=False, indent=2))
        return
    if len(sys.argv) > 1 and mode == "client" and any(c.nom == sys.argv[1] and c.mode == "admin" for c in COMMANDES):
        die(f"commande « {sys.argv[1]} » refusée par builder : réservée à Veridian (builder-admin).", 1)
    p = argparse.ArgumentParser(prog=prog, description=(
        "Veridian Builder, administration Veridian (secret du Hub, gestes du Hub, organisation as code)." if mode == "admin" else
        "Veridian Builder pour votre organisation : votre connexion Veridian (`veridian login`) et les outils de Builder."),
        epilog=f"Cible : {BASE} (BUILDER_URL). Référence complète : docs/API.md du dépôt. Codes : 0 fait, 1 refusé, 2 erreur.")
    sous = p.add_subparsers(dest="cmd", metavar="commande")
    for c in visibles:
        sp = sous.add_parser(c.nom, help=c.aide, description=c.aide)
        for n, k in c.args:
            sp.add_argument(*n, **k)
        sp.set_defaults(fn=c.fn)
    a = p.parse_args()
    if not getattr(a, "fn", None):
        p.print_help()
        sys.exit(2)
    a.fn(a)


if __name__ == "__main__":
    main("admin" if os.path.basename(sys.argv[0]).startswith("builder-admin") else "client")
