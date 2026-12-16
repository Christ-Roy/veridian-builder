#!/usr/bin/env python3
"""Le garde api-reference.py vu ROUGE sur chaque violation, puis vert sur le dépôt réel. `python3 scripts/ci/test_api_reference.py`."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

RACINE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
SRC = "apps/web/client/src"


def copie():
    d = tempfile.mkdtemp(prefix="apiref-")
    for x in (f"{SRC}/app", f"{SRC}/server", f"{SRC}/lib/plans.ts", "cli", "scripts/ci", "docs/API.md", "exemples"):
        s, t = os.path.join(RACINE, x), os.path.join(d, x)
        os.makedirs(os.path.dirname(t), exist_ok=True)
        (shutil.copytree if os.path.isdir(s) else shutil.copy)(s, t)
    return d


def jouer(d):
    p = subprocess.run([sys.executable, os.path.join(d, "scripts/ci/api-reference.py")], capture_output=True, text=True)
    return p.returncode, p.stdout + p.stderr


def remplacer(d, fichier, avant, apres):
    f = os.path.join(d, fichier)
    with open(f, encoding="utf-8") as h:
        s = h.read()
    assert avant in s, (fichier, avant)
    with open(f, "w", encoding="utf-8") as h:
        h.write(s.replace(avant, apres, 1))


SANS_RESEAU = {**os.environ, "BUILDER_URL": "http://127.0.0.1:9", "BUILDER_HUB_API_SECRET": "", "VERIDIAN_CREDS": "/nonexistent",
               "PATH": "/usr/bin:/bin"}


class Garde(unittest.TestCase):
    def setUp(self):
        self.d = copie()

    def tearDown(self):
        shutil.rmtree(self.d)

    def test_vert_sur_le_depot(self):
        rc, out = jouer(self.d)
        self.assertEqual(rc, 0, out)
        self.assertIn("VERT", out)

    def test_route_neuve_sans_commande(self):
        os.makedirs(os.path.join(self.d, f"{SRC}/app/api/neuve"))
        with open(os.path.join(self.d, f"{SRC}/app/api/neuve/route.ts"), "w") as f:
            f.write("export async function GET() {}\n")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("GET /api/neuve", out)

    def test_methode_neuve_sur_route_couverte(self):
        remplacer(self.d, f"{SRC}/app/api/health/route.ts", "export async function GET", "export async function DELETE() {}\nexport async function GET")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("DELETE /api/health", out)

    def test_procedure_trpc_neuve(self):
        remplacer(self.d, f"{SRC}/server/api/routers/publish/index.ts", "    etat: protectedProcedure",
                  "    historique: protectedProcedure.input(z.object({ projectId: z.string() })).query(async () => []),\n    etat: protectedProcedure")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("GET /api/trpc/publish.historique", out)

    def test_routeur_trpc_neuf_monte(self):
        remplacer(self.d, f"{SRC}/server/api/root.ts", "    tour: tourRouter,",
                  "    tour: tourRouter,\n    neuf: createTRPCRouter({ faire: protectedProcedure.mutation(async () => 1) }),")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("POST /api/trpc/neuf.faire", out)

    def test_fuite_admin_vers_client(self):
        remplacer(self.d, "cli/builder_cli.py", '[("GET", "/api/health")]', '[("GET", "/api/health"), ("POST", "/api/tenants/provision")]')
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("FUITE", out)

    def test_doc_en_retard(self):
        remplacer(self.d, "cli/builder_cli.py", "État de l'app (base comprise) et version servie.", "Santé (aide changée).")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("docs/API.md", out)

    def test_route_disparue(self):
        shutil.rmtree(os.path.join(self.d, f"{SRC}/app/api/users/by-email"))
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("/api/users/by-email", out)

    def test_procedure_disparue_sous_un_outil(self):
        remplacer(self.d, f"{SRC}/server/mcp/outils-procedures.ts", "procedure: 'publish.etat'", "procedure: 'publish.etatDisparu'")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("publish.etatDisparu", out)

    def test_outil_sans_description(self):
        remplacer(self.d, f"{SRC}/server/mcp/outils-procedures.ts", "description: 'Personnes qui ont accès", "description: '', x: 'Personnes qui ont accès")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("membres_lister", out)

    def test_outil_sans_commande(self):
        remplacer(self.d, f"{SRC}/server/mcp/outils-procedures.ts", "export const OUTILS_PROCEDURES: readonly OutilProcedure[] = [",
                  "export const OUTILS_PROCEDURES: readonly OutilProcedure[] = [\n    { nom: 'usage_lire', procedure: 'usage.get', cleProjet: 'projectId', lecture: true,\n        description: 'Compteur.' },")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("outil MCP sans commande dans le CLI client : usage_lire", out)

    def test_exemption_inutile(self):
        remplacer(self.d, "cli/builder_cli.py", "EXEMPTIONS: dict[tuple[str, str], str] = {",
                  'EXEMPTIONS: dict[tuple[str, str], str] = {\n    ("GET", "/api/health"): "écran : sabotage.",')
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("exemption inutile", out)

    def test_identite_prise_dans_l_entree_sans_controle(self):
        remplacer(self.d, f"{SRC}/server/api/routers/publish/index.ts", "    etat: protectedProcedure",
                  "    voler: protectedProcedure.input(z.object({ projectId: z.string() })).query(async ({ ctx, input }) =>\n"
                  "        ctx.db.query.projects.findFirst({ where: eq(projects.id, input.projectId) })),\n    etat: protectedProcedure")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("IDENTITÉ NON CONTRÔLÉE : GET /api/trpc/publish.voler", out)

    def test_identite_utilisateur_prise_dans_l_entree(self):
        # La faille d'origine : project.create sans la comparaison de userId à la session.
        f = f"{SRC}/server/api/routers/project/project.ts"
        remplacer(self.d, f, "if (input.userId !== ctx.user.id) {", "if (false) {")
        remplacer(self.d, f, "return creerProjetPour(ctx.db, ctx.user, input);", "return creerProjetPour(ctx.db, { ...ctx.user, id: input.userId }, input);")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("POST /api/trpc/project.create", out)
        self.assertIn("input.userId", out)

    def test_plan_neuf_dans_l_app_sans_le_cli(self):
        remplacer(self.d, f"{SRC}/lib/plans.ts", "    'provisionne_max',\n] as const;", "    'provisionne_max',\n    'business',\n] as const;")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("PLANS_HUB", out)

    def test_extraction_suspecte_non_aboutie(self):
        remplacer(self.d, f"{SRC}/server/api/root.ts", "export const appRouter", "export const autreRouter")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 2, out)
        self.assertIn("NON ABOUTI", out)

    def test_client_refuse_admin_avant_reseau(self):
        p = subprocess.run([sys.executable, os.path.join(self.d, "cli/builder"), "espace:supprimer", "x", "--confirmer"],
                           capture_output=True, text=True, env=SANS_RESEAU)
        self.assertEqual(p.returncode, 1, p.stderr)
        self.assertIn("réservée à Veridian", p.stderr)

    def test_appliquer_refuse_un_fichier_faux_avant_reseau(self):
        f = os.path.join(self.d, "org.json")
        with open(f, "w", encoding="utf-8") as h:
            json.dump({"nom": "X", "responsable": {"email": "a@b.test"}, "plan": "illimite", "inconnu": 1,
                       "membres": [{"email": "pas-une-adresse"}]}, h)
        p = subprocess.run([sys.executable, os.path.join(self.d, "cli/builder-admin"), "appliquer", f], capture_output=True, text=True, env=SANS_RESEAU)
        self.assertEqual(p.returncode, 1, p.stderr)
        for attendu in ("clés inconnues", "plan inconnu", "membre 1"):
            self.assertIn(attendu, p.stderr)

    def test_exemple_d_organisation_valide(self):
        sys.path.insert(0, os.path.join(self.d, "cli"))
        import builder_cli
        try:
            import yaml  # noqa: F401
        except ImportError:
            self.skipTest("PyYAML absent sur ce nœud : le CLI le dit lui-même (NON ABOUTI) ; le bastion l'a")
        d = builder_cli.lire_description(os.path.join(self.d, "exemples/organisation.exemple.yaml"))
        self.assertEqual(builder_cli.valider_description(d), [])
        self.assertTrue(d["membres"])


if __name__ == "__main__":
    unittest.main(verbosity=1)
