/**
 * Panneau Données (07/12) : gardes du connecteur de boutique (docs/CONTRAT-BOUTIQUE.md).
 * Chaque garde a été vue échouer en cassant le code qu'elle protège.
 */
import { randomBytes } from "node:crypto";
import {
  estEditionDeLaMarque,
  marqueDuCadre,
} from "../../src/components/store/editor/text/marque";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";

import {
  boutiquesConfigurees,
  chiffrer,
  cleMaitre,
  CleMaitreAbsente,
  cleMaitreDepuisEnv,
  sourceCleMaitre,
  dechiffrer,
} from "../../src/server/boutique/chiffre";
import {
  ConnecteurBoutique,
  ErreurBoutique,
  originesAutorisees,
  verifierOrigine,
} from "../../src/server/boutique/connecteur";
import {
  imageUrl,
  pourAffichage,
  produitCreation,
  produitModification,
  type Produit,
} from "../../src/server/boutique/contrat";
import {
  ACCUEIL_BOUTIQUE,
  CHEMIN_ACCUEIL,
  GABARITS,
  instantane,
} from "../../src/server/boutique/gabarit";
import {
  attendreImageServie,
  cheminPhoto,
  enCentimes,
  estAccueilVierge,
  slugDe,
  urlImageApercu,
} from "../../src/app/project/[id]/_components/left-panel/design-panel/donnees-tab/outils";

const PRODUIT: Produit = {
  id: "p1",
  slug: "table-chene",
  nom: "Table en chêne",
  description: "Massif",
  prix_cents: 89000,
  devise: "eur",
  vendable: true,
  image_url: "/produits/table.png",
  statut: "publie",
  maj_le: "2026-12-07T20:00:00.000Z",
};

describe("clé privée chiffrée au repos", () => {
  const cle = randomBytes(32);
  test("aller-retour", () => {
    expect(dechiffrer(cle, chiffrer(cle, "cle-privee-du-site-123456"))).toBe(
      "cle-privee-du-site-123456",
    );
  });
  test("deux chiffrements du même secret diffèrent (iv aléatoire)", () => {
    expect(chiffrer(cle, "x".repeat(20))).not.toBe(
      chiffrer(cle, "x".repeat(20)),
    );
  });
  test("texte altéré refusé", () => {
    const s = chiffrer(cle, "cle-privee-du-site-123456");
    const [v, iv, tag, c] = s.split(".") as [string, string, string, string];
    const altere = [v, iv, tag, (c[0] === "A" ? "B" : "A") + c.slice(1)].join(
      ".",
    );
    expect(() => dechiffrer(cle, altere)).toThrow();
  });
  test("autre clé maîtresse refusée", () => {
    expect(() =>
      dechiffrer(randomBytes(32), chiffrer(cle, "cle-privee-du-site-123456")),
    ).toThrow();
  });
  test("clé maîtresse absente ou de mauvaise taille : boutiques éteintes", () => {
    expect(() => cleMaitre(undefined)).toThrow(CleMaitreAbsente);
    expect(() => cleMaitre(randomBytes(16).toString("base64"))).toThrow(
      CleMaitreAbsente,
    );
    expect(cleMaitre(randomBytes(32).toString("base64")).length).toBe(32);
  });
});

describe("clé maîtresse depuis l environnement", () => {
  const atelier = "a".repeat(48);
  test("dérivée d ATELIER_SECRET, stable, distincte du secret", () => {
    const k1 = cleMaitreDepuisEnv({ ATELIER_SECRET: atelier });
    expect(k1.length).toBe(32);
    expect(k1.equals(cleMaitreDepuisEnv({ ATELIER_SECRET: atelier }))).toBe(
      true,
    );
    expect(k1.toString("utf8")).not.toContain("aaaa");
    expect(
      k1.equals(cleMaitreDepuisEnv({ ATELIER_SECRET: "b".repeat(48) })),
    ).toBe(false);
  });
  test("BOUTIQUES_CLE prime sur la dérivation", () => {
    const dediee = randomBytes(32);
    expect(
      cleMaitreDepuisEnv({
        BOUTIQUES_CLE: dediee.toString("base64"),
        ATELIER_SECRET: atelier,
      }).equals(dediee),
    ).toBe(true);
  });
  test("source journalisée au démarrage, jamais la valeur", () => {
    expect(sourceCleMaitre({ BOUTIQUES_CLE: randomBytes(32).toString("base64") })).toBe("BOUTIQUES_CLE");
    expect(sourceCleMaitre({ ATELIER_SECRET: atelier })).toBe("repli ATELIER_SECRET");
    expect(sourceCleMaitre({ BOUTIQUES_CLE: "trop-court" })).toBe("absente");
    expect(sourceCleMaitre({})).toBe("absente");
  });
  test("ni l une ni l autre : boutiques éteintes", () => {
    expect(() => cleMaitreDepuisEnv({})).toThrow(CleMaitreAbsente);
    expect(() => cleMaitreDepuisEnv({ ATELIER_SECRET: "court" })).toThrow(
      CleMaitreAbsente,
    );
    expect(boutiquesConfigurees({})).toBe(false);
    expect(boutiquesConfigurees({ ATELIER_SECRET: atelier })).toBe(true);
  });
});

describe("borne des origines (anti-SSRF)", () => {
  const autorisees = originesAutorisees("https://passerelle.veridian.site");
  test("l origine autorisée passe, normalisée", () => {
    expect(
      verifierOrigine("https://passerelle.veridian.site/v1", autorisees),
    ).toBe("https://passerelle.veridian.site");
  });
  test.each([
    ["http://passerelle.veridian.site"],
    ["https://passerelle.veridian.site.evil.test"],
    ["https://127.0.0.1"],
    ["https://user:mdp@passerelle.veridian.site"],
    ["file:///etc/passwd"],
    ["pas une url"],
  ])("refusée : %s", (url) => {
    expect(() => verifierOrigine(url, autorisees)).toThrow(ErreurBoutique);
  });
  test("liste : https seulement, sans chemin", () => {
    expect(
      originesAutorisees(
        "https://a.test, http://b.test, https://c.test/chemin",
      ),
    ).toEqual(["https://a.test"]);
    expect(originesAutorisees(undefined)).toEqual([
      "https://passerelle.veridian.site",
    ]);
  });
});

describe("contrat : saisies refusées", () => {
  test.each([
    ["javascript:alert(1)"],
    ["data:image/png;base64,AAAA"],
    ["//evil.test/x.png"],
    ["http://x.test/a.png"],
  ])("image_url refusée : %s", (v) => {
    expect(imageUrl.safeParse(v).success).toBe(false);
  });
  test("image_url acceptée : chemin du site ou https", () => {
    expect(imageUrl.safeParse("/produits/a.png").success).toBe(true);
    expect(imageUrl.safeParse("https://cdn.exemple.fr/a.png").success).toBe(
      true,
    );
  });
  test("champ inconnu refusé (création et modification)", () => {
    expect(
      produitCreation.safeParse({
        slug: "a",
        nom: "A",
        prix_cents: 1,
        id: "force",
      }).success,
    ).toBe(false);
    expect(
      produitModification.safeParse({
        si_maj_le: "x",
        statut: "publie",
        prix: 3,
      }).success,
    ).toBe(false);
  });
  test("prix en centimes entiers, jamais un flottant", () => {
    expect(
      produitCreation.safeParse({ slug: "a", nom: "A", prix_cents: 12.5 })
        .success,
    ).toBe(false);
  });
  test("modification sans si_maj_le refusée (écriture concurrente)", () => {
    expect(produitModification.safeParse({ nom: "B" }).success).toBe(false);
  });
});

function reponse(statut: number, corps: unknown): Response {
  return new Response(JSON.stringify(corps), {
    status: statut,
    headers: { "content-type": "application/json" },
  });
}

function connecteur(f: typeof fetch) {
  return new ConnecteurBoutique({
    origine: "https://passerelle.veridian.site",
    clePrivee: "cle-privee-0123456789",
    clePublique: "cle-publique-0123456789",
    acteur: "hub-1 alice@exemple.fr",
    f,
  });
}

describe("connecteur", () => {
  test("écriture : clé privée et acteur envoyés, aucune redirection suivie", async () => {
    let vu: RequestInit | undefined;
    const c = connecteur((async (_u: string, init?: RequestInit) => {
      vu = init;
      return reponse(201, PRODUIT);
    }) as typeof fetch);
    await c.creerProduit(
      produitCreation.parse({
        slug: "table-chene",
        nom: "Table",
        prix_cents: 1,
      }),
    );
    const h = vu?.headers as Record<string, string>;
    expect(h["x-site-cle"]).toBe("cle-privee-0123456789");
    expect(h["x-acteur"]).toBe("hub-1 alice@exemple.fr");
    expect(vu?.redirect).toBe("manual");
  });
  test("lecture : pas d acteur", async () => {
    let vu: RequestInit | undefined;
    const c = connecteur((async (_u: string, init?: RequestInit) => {
      vu = init;
      return reponse(200, { produits: [] });
    }) as typeof fetch);
    await c.listerProduits();
    expect((vu?.headers as Record<string, string>)["x-acteur"]).toBeUndefined();
  });
  test("réponse hors contrat : panne de la boutique, pas une donnée", async () => {
    const c = connecteur((async () =>
      reponse(200, { produits: [{ id: 1 }] })) as unknown as typeof fetch);
    await expect(c.listerProduits()).rejects.toMatchObject({
      code: "hors_contrat",
    });
  });
  test.each([
    [401, { erreur: "cle_inconnue" }, "cle_refusee"],
    [404, { erreur: "introuvable" }, "introuvable"],
    [409, { erreur: "slug_pris" }, "slug_pris"],
    [409, { erreur: "modifie_ailleurs" }, "modifie_ailleurs"],
    [400, { erreur: "validation", champs: ["prix_cents"] }, "validation"],
    [429, { erreur: "debit" }, "debit"],
    [302, {}, "hors_contrat"],
    [503, { erreur: "indisponible" }, "indisponible"],
  ])("statut %i → %s", async (statut, corps, code) => {
    const c = connecteur((async () =>
      reponse(statut, corps)) as unknown as typeof fetch);
    await expect(c.lireProduit("p1")).rejects.toMatchObject({ code });
  });
  test("pagination : toutes les pages lues", async () => {
    const pages = [
      { produits: [PRODUIT], suivant: "p1" },
      { produits: [{ ...PRODUIT, id: "p2", slug: "chaise" }], suivant: null },
    ];
    let i = 0;
    const c = connecteur((async () =>
      reponse(200, pages[i++])) as unknown as typeof fetch);
    expect((await c.tousLesProduits()).map((p) => p.id)).toEqual(["p1", "p2"]);
  });
});

describe("instantané et gabarits du projet", () => {
  test("les brouillons ne sortent jamais dans l instantané publié", () => {
    const affiches = pourAffichage([
      PRODUIT,
      { ...PRODUIT, id: "p2", slug: "brouillon", statut: "brouillon" },
    ]);
    expect(affiches.map((p) => p.id)).toEqual(["p1"]);
    expect(JSON.parse(instantane(affiches)).produits[0]).not.toHaveProperty(
      "statut",
    );
  });
  test("la fiche est UN gabarit dynamique, statique à l export", () => {
    const fiche = GABARITS["app/produit/[slug]/page.tsx"] ?? "";
    expect(fiche).toContain("generateStaticParams");
    expect(fiche).toContain("dynamicParams = false");
    expect(Object.values(GABARITS).join("\n")).not.toContain("from '@/");
  });
  test("chaque import relatif des gabarits et de l accueil vise un fichier posé", () => {
    const poses = { ...GABARITS, [CHEMIN_ACCUEIL]: ACCUEIL_BOUTIQUE };
    const existants = new Set([...Object.keys(poses), "data/produits.json"]);
    for (const [chemin, contenu] of Object.entries(poses)) {
      for (const [, spec] of contenu.matchAll(/from '(\.\.?\/[^']+)'/g)) {
        const cible = path.posix.normalize(
          path.posix.join(path.posix.dirname(chemin), spec ?? ""),
        );
        const trouve = ["", ".ts", ".tsx"].some((x) => existants.has(cible + x));
        expect(trouve ? cible : `${chemin} → ${cible} introuvable`).toBe(cible);
      }
    }
  });
  test("accueil : seule la page vierge réelle du gabarit de projet est remplacée", () => {
    const vierge = readFileSync(
      path.join(import.meta.dir, "../../../../atelier/template/app/page.tsx"),
      "utf8",
    );
    expect(estAccueilVierge(vierge)).toBe(true);
    expect(estAccueilVierge(vierge.replace("Votre projet est prêt", "Chez Paul"))).toBe(false);
    expect(estAccueilVierge(ACCUEIL_BOUTIQUE)).toBe(false);
    expect(ACCUEIL_BOUTIQUE).toContain("GrilleProduits");
  });
});

describe("saisie du panneau", () => {
  test.each([
    ["12,50", 1250],
    ["12.5", 1250],
    ["890 €", 89000],
    ["0", 0],
  ])("prix %s → %i centimes", (s, c) => {
    expect(enCentimes(s)).toBe(c);
  });
  test.each([["12,555"], ["-3"], ["à partir de 30"], [""]])(
    "prix refusé : %s",
    (s) => {
      expect(enCentimes(s)).toBeNull();
    },
  );
  test("slug proposé depuis le nom", () => {
    expect(slugDe("Table en chêne — 2 m")).toBe("table-en-chene-2-m");
  });
});

describe('attendreImageServie (11/12 : photo neuve en 404 quelques secondes sur l aperçu)', () => {
    test('réessaie avec une adresse neuve jusqu au chargement', async () => {
        const vus: string[] = [];
        let t = 0;
        const ok = await attendreImageServie('https://p-x.exemple/produits/a.jpg', async (u) => (vus.push(u), vus.length >= 3), {
            maintenant: () => t,
            dormir: async (ms) => void (t += ms),
        });
        expect(ok).toBe(true);
        expect(new Set(vus).size).toBe(3);
    });
    test('rend false au délai dépassé, sans boucler sans fin', async () => {
        let t = 0;
        let n = 0;
        const ok = await attendreImageServie('https://p-x.exemple/a.jpg', async () => (n++, false), {
            delaiMs: 5_000,
            pasMs: 1_000,
            maintenant: () => t,
            dormir: async (ms) => void (t += ms),
        });
        expect(ok).toBe(false);
        expect(n).toBeLessThanOrEqual(6);
    });
    test('urlImageApercu : chemin du projet sur l origine du cadre, rien sinon', () => {
        expect(urlImageApercu('https://p-x.exemple/produit/a', '/produits/b.jpg')).toBe('https://p-x.exemple/produits/b.jpg');
        expect(urlImageApercu('https://p-x.exemple/', null)).toBeNull();
        expect(urlImageApercu('https://p-x.exemple/', 'https://ailleurs/x.jpg')).toBeNull();
    });
});

describe('cheminPhoto (11/12 : image en échec resservie par le cache mémoire du cadre)', () => {
    test('chaque envoi donne une adresse neuve, sous /produits/', () => {
        const a = cheminPhoto('plaid-lin.jpg', 1_000);
        const b = cheminPhoto('plaid-lin.jpg', 2_000);
        expect(a.startsWith('/produits/plaid-lin.jpg?v=')).toBe(true);
        expect(a).not.toBe(b);
        expect(urlImageApercu('https://p-x.exemple/', a)).toBe(`https://p-x.exemple${a}`);
    });
});

describe('nom de la boutique édité sur place → titre de l onglet (11/12)', () => {
    const cadre = GABARITS['components/boutique/cadre.tsx'] ?? '';
    test('la marque est le premier lien du cadre posé', () => {
        expect(marqueDuCadre(cadre)).toBe('Ma boutique');
    });
    test('seul le nom de la boutique déclenche le titre, pas les liens du menu ni un autre fichier', () => {
        expect(estEditionDeLaMarque('components/boutique/cadre.tsx', cadre, 'Ma boutique', 'Atelier Terre & Lin')).toBe(true);
        expect(estEditionDeLaMarque('components/boutique/cadre.tsx', cadre.replace('Ma boutique', 'Atelier Terre & Lin'), 'Ma boutique', 'Atelier Terre & Lin')).toBe(true);
        expect(estEditionDeLaMarque('components/boutique/cadre.tsx', cadre, 'Accueil', 'Maison')).toBe(false);
        expect(estEditionDeLaMarque('app/page.tsx', cadre, 'Ma boutique', 'Autre')).toBe(false);
        expect(estEditionDeLaMarque('components/boutique/cadre.tsx', cadre, 'Ma boutique', '  ')).toBe(false);
    });
    test('les pages de la boutique ont un titre (accueil, liste, fiche)', () => {
        expect(ACCUEIL_BOUTIQUE).toContain("export const metadata = { title: 'Ma boutique' }");
        expect(GABARITS['app/boutique/page.tsx']).toContain("title: 'Tous les produits'");
        expect(GABARITS['app/produit/[slug]/page.tsx']).toContain('generateMetadata');
    });
});
