/**
 * Turn a machine key into a label a designer reads.
 *
 * Derived rather than mapped, so a key the engine adds is labelled without a
 * second list to keep in step: `fontFamily` → "Font family", `x` → "X",
 * `blendMode` → "Blend mode", `corner-radius` → "Corner radius".
 *
 * `fallback` is what an empty key becomes. A composite Token field always has
 * a key, so it takes the empty string; an override row derives its key from a
 * Property target that can be empty, so it takes "Property".
 */
export function humanizeKey(key: string, fallback = ''): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.length === 0
    ? fallback
    : words[0]!.toUpperCase() + words.slice(1);
}
