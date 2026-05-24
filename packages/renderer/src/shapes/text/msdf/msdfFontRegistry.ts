/**
 * Maps (family, weight, italic) → the BitmapFont family name that PixiJS
 * resolves through `BitmapFont.install`. Populated at app boot by
 * `bootstrapMsdfFonts.ts` after `Assets.load(...)` resolves each .fnt.
 *
 * The bitmapFontFamily name is whatever the `.fnt` declares (AssetPack
 * defaults to the file stem, e.g. 'Inter-Regular'). We index by the CSS
 * family + weight + italic triple so TextShape.buildSprites can dispatch
 * per-run without caring about MSDF naming.
 */

export interface MsdfFontEntry {
  family: string;       // CSS family, e.g. 'Inter'
  weight: number;       // 100..900
  italic: boolean;
  bitmapFontFamily: string;  // PixiJS BitmapFont fontFamily as declared in the .fnt
}

const registry = new Map<string, MsdfFontEntry>();

function keyOf(family: string, weight: number, italic: boolean): string {
  return `${family}|${weight}|${italic ? 'italic' : 'normal'}`;
}

export function registerMsdfFont(entry: MsdfFontEntry): void {
  registry.set(keyOf(entry.family, entry.weight, entry.italic), entry);
}

export function hasMsdfFont(family: string, weight: number, italic: boolean): boolean {
  return registry.has(keyOf(family, weight, italic));
}

export function getMsdfFontFamily(family: string, weight: number, italic: boolean): string | null {
  return registry.get(keyOf(family, weight, italic))?.bitmapFontFamily ?? null;
}

/** Test-only — wipe the registry between tests. */
export function clearMsdfRegistry(): void {
  registry.clear();
}
