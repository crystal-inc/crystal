/** A CSS string safe in both a style element and an escaped style attribute. */
export function cssString(value: string): string {
  const escaped = Array.from(value, (char) => {
    const code = char.codePointAt(0)!;
    return code <= 31 || code === 127 || '\\"<>'.includes(char)
      ? `\\${code.toString(16)} `
      : char;
  }).join('');
  return `"${escaped}"`;
}

/**
 * Authored CSS made safe as `<style>` element text. `<` is only meaningful in
 * CSS inside a string or a comment, where the `\3c ` escape keeps its value,
 * so no `</style` (or any other tag) can survive.
 */
export function styleText(css: string): string {
  return css.replace(/</g, '\\3c ');
}
