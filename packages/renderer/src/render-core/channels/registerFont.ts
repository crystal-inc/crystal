/**
 * Push a font's TTF bytes into render-core's FontStore over the SEPARATE font
 * channel (D14) — bytes never travel in the scene delta. Mirrors registerAsset.
 * The alias `{id}-{weight}-{style}` MUST match Rust's render-engine `font_alias`.
 */
export interface RenderCoreFontExports {
  _register_font(id: number, ptr: number, len: number, weight: number, style: number, flags: number): void;
  _unregister_font(id: number, weight: number, style: number): void;
  _malloc(n: number): number;
  _free(p: number): void;
  HEAPU8: Uint8Array;
}

export function fontAlias(id: number, weight: number, italic: boolean): string {
  return `${id}-${weight}-${italic ? 'italic' : 'normal'}`;
}

export function registerFont(
  mod: RenderCoreFontExports,
  id: number,
  bytes: Uint8Array,
  opts: { weight: number; italic: boolean; isFallback?: boolean; isEmoji?: boolean },
): void {
  const ptr = mod._malloc(bytes.length);
  mod.HEAPU8.set(bytes, ptr);
  const flags = (opts.isFallback ? 1 : 0) | (opts.isEmoji ? 2 : 0);
  mod._register_font(id, ptr, bytes.length, opts.weight, opts.italic ? 1 : 0, flags);
  mod._free(ptr);
}
