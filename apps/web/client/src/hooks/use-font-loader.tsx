const injectedFonts = new Set<string>();

export function ensureFontLoaded(raw?: string): string | null {
  if (!raw || typeof document === "undefined") return null;

  const fontFamily = raw
    .split(",")[0]
    ?.trim()
    .replace(/^['"]|['"]$/g, "")
    .replace(/^_+|_Fallback_[\da-z]+$|_[\da-z]+$/gi, "")
    .replace(/_/g, " ")
    .trim();

  // Toute la pile, pas le seul premier nom : `ui-sans-serif` seul n'existe pas sous Linux et l'éditeur sur place
  // retombait sur une police à empattements (07/12). Une famille générique ne se demande jamais à Google Fonts.
  const pile = premierNomDevant(fontFamily, raw);
  if (!fontFamily || FAMILLES_GENERIQUES.test(fontFamily) || injectedFonts.has(fontFamily)) return pile;

  const apiName = encodeURIComponent(fontFamily).replace(/%20/g, "+");
  const link = document.createElement("link");

  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?family=${apiName}:wght@400;700&display=swap`;
  document.head.append(link);
  injectedFonts.add(fontFamily);

  return pile;
}

const FAMILLES_GENERIQUES =
  /^(ui-[a-z-]+|system-ui|-apple-system|blinkmacsystemfont|sans-serif|serif|monospace|cursive|fantasy|emoji|math|fangsong)$/i;

/** Pile de polices pour l'éditeur : le nom nettoyé (police next/font) devant la pile calculée, qui garde ses replis. */
export function premierNomDevant(nom: string | undefined, pile: string): string {
  if (!nom || FAMILLES_GENERIQUES.test(nom)) return pile;
  return `"${nom}", ${pile}`;
}