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
const registrationListeners = new Set<(entry: MsdfFontEntry) => void>();

function keyOf(family: string, weight: number, italic: boolean): string {
  return `${family}|${weight}|${italic ? 'italic' : 'normal'}`;
}

export function registerMsdfFont(entry: MsdfFontEntry): void {
  registry.set(keyOf(entry.family, entry.weight, entry.italic), entry);
  // Notify subscribers (typically the engine) that an MSDF font landed —
  // text nodes that had no MSDF at their last recompute now do, and the
  // engine needs a re-render kick because the registry sits entirely
  // outside PixiJS's `document.fonts` loading-done events (BitmapFont
  // registers via Assets.load, not via the CSS FontFaceSet).
  for (const listener of registrationListeners) {
    try {
      listener(entry);
    } catch (e) {
      console.warn('msdfFontRegistry registration listener threw', e);
    }
  }
}

export function hasMsdfFont(family: string, weight: number, italic: boolean): boolean {
  return registry.has(keyOf(family, weight, italic));
}

export function getMsdfFontFamily(family: string, weight: number, italic: boolean): string | null {
  return registry.get(keyOf(family, weight, italic))?.bitmapFontFamily ?? null;
}

/**
 * Subscribe to MSDF font registrations. The listener fires AFTER each
 * `registerMsdfFont` populates the map. Used by the engine wiring layer to
 * trigger a full-scene re-render when a BitmapFont becomes available — text
 * runs that previously skipped (no MSDF) can now paint.
 *
 * Returns an unsubscribe function.
 */
export function onMsdfRegistered(listener: (entry: MsdfFontEntry) => void): () => void {
  registrationListeners.add(listener);
  return () => {
    registrationListeners.delete(listener);
  };
}

/** Test-only — wipe the registry between tests. */
export function clearMsdfRegistry(): void {
  registry.clear();
  registrationListeners.clear();
}
