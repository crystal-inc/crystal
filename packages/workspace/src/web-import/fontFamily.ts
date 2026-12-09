/** Maps a captured CSS font family to a family available to the importer. */
export type FontFamilyResolver = (family: string | null | undefined) => string;

export const DEFAULT_IMPORT_FONT_FAMILY = 'Inter';

function stackNames(family: string | null | undefined): string[] {
  return (family ?? '')
    .split(',')
    .map((raw) =>
      raw
        .trim()
        .replace(/^["']|["']$/g, '')
        .trim(),
    )
    .filter((name) => name.length > 0);
}

/** Resolve the first family present in a catalogue, preserving its casing. */
export function createCatalogFontResolver(
  families: readonly string[],
  fallback: string = DEFAULT_IMPORT_FONT_FAMILY,
): FontFamilyResolver {
  const available = new Map(
    families.map((family) => [family.toLowerCase(), family]),
  );
  return (family) => {
    for (const name of stackNames(family)) {
      const canonical = available.get(name.toLowerCase());
      if (canonical) return canonical;
    }
    return fallback;
  };
}

/** A catalogue-free default for callers that cannot supply a resolver. */
export function firstFontFamily(family: string | null | undefined): string {
  return stackNames(family)[0] ?? DEFAULT_IMPORT_FONT_FAMILY;
}
