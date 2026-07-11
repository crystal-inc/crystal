/**
 * Load a single `(family, weight, italic)` MSDF atlas pair produced by a
 * static msdf-bmfont-xml bake (e.g. `apps/web/scripts/build-bundled-msdf-atlases.mjs`).
 * Translates the JSON shape into the `BitmapFontData` shape PixiJS 8's
 * `new BitmapFont({ data, textures })` constructor expects, then returns
 * the BitmapFont ready for caller-driven registration.
 *
 * The renderer-side helper `registerStaticMsdfAtlas` wraps `loadStaticMsdfAtlas`
 * with the `Cache.set(...)` + `registerMsdfFont(...)` pair using the canonical
 * key shape — so apps that ship bundled atlases never have to know the
 * key conventions or import `pixi.js` directly.
 */
import axios from 'axios';
import { Assets, BitmapFont, type Texture } from 'pixi.js';
import { registerMsdfFont } from './msdfFontRegistry';
import { msdfBitmapFontFamily } from '../keys';
import type { SdfBitmapFontStore } from '../sdf/sdfBitmapFontStore';
import { replaceCachedBitmapFont } from '../sdf/replaceCachedBitmapFont';

/**
 * Raw shape of msdf-bmfont-xml's `.json` output (subset of fields we
 * consume). Arrays of chars + kernings are flat — PixiJS expects them
 * keyed by letter, so the mapper reshapes them.
 */
interface MsdfBmfontJson {
  pages: string[];
  chars: Array<{
    id: number;
    char: string;
    width: number;
    height: number;
    xoffset: number;
    yoffset: number;
    xadvance: number;
    x: number;
    y: number;
    page: number;
  }>;
  info: { face: string; size: number; padding: number[] };
  common: { lineHeight: number; base: number; scaleW: number; scaleH: number };
  distanceField: { fieldType: string; distanceRange: number };
  kernings: Array<{ first: number; second: number; amount: number }>;
}

export interface StaticAtlasInput {
  jsonUrl: string;
  /**
   * Maps onto `BitmapFontData.fontFamily` — must follow the runtime
   * convention `msdfBitmapFontFamily` (shapes/text/keys.ts) so the MSDF
   * dispatch path resolves it via Cache lookup.
   */
  fontFamily: string;
}

/** Mapper output type — matches the PixiJS BitmapFont char dict entry. */
interface PixiCharEntry {
  id: number;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  xOffset: number;
  yOffset: number;
  xAdvance: number;
  letter: string;
  kerning: Record<string, number>;
}

/**
 * Reshape an msdf-bmfont-xml JSON payload into a PixiJS-compatible
 * `BitmapFontData`. Pure, side-effect free — exposed so the unit test
 * can exercise the field renames without touching the network or
 * Assets.load.
 */
export function reshapeMsdfBmfontJson(json: MsdfBmfontJson): {
  pages: Array<{ id: number; file: string }>;
  chars: Record<string, PixiCharEntry>;
  fontSize: number;
  lineHeight: number;
  baseLineOffset: number;
  distanceField: { type: 'msdf'; range: number };
} {
  const chars: Record<string, PixiCharEntry> = {};
  for (const c of json.chars) {
    chars[c.char] = {
      id: c.id,
      page: c.page,
      x: c.x,
      y: c.y,
      width: c.width,
      height: c.height,
      xOffset: c.xoffset,
      yOffset: c.yoffset,
      xAdvance: c.xadvance,
      letter: c.char,
      kerning: {},
    };
  }
  // Kerning pairs key by codepoint in the source JSON; PixiJS expects
  // them attached to the LEFT char's `kerning` dict keyed by the RIGHT
  // char string. msdf-bmfont-xml emits zero kernings for Inter today,
  // but the shape is preserved for fonts that ship kerning tables.
  for (const k of json.kernings) {
    const left = String.fromCodePoint(k.first);
    const right = String.fromCodePoint(k.second);
    if (chars[left]) chars[left].kerning[right] = k.amount;
  }
  // The MSDF shader path assumes a true multi-channel field. msdf-bmfont-xml
  // can emit 'sdf'/'psdf'/'msdf' depending on --field-type; if the static
  // bake ever changes type, an unchecked cast would silently lie and PixiJS
  // would render garbage. Fail loudly at load time instead.
  if (json.distanceField.fieldType !== 'msdf') {
    throw new Error(
      `reshapeMsdfBmfontJson: expected fieldType 'msdf', got '${json.distanceField.fieldType}'`,
    );
  }
  return {
    pages: json.pages.map((file, id) => ({ id, file })),
    chars,
    fontSize: json.info.size,
    lineHeight: json.common.lineHeight,
    // PixiJS's own `.fnt` parsers define `baseLineOffset = lineHeight - base`
    // (the gap BELOW the baseline: descent + line-gap), NOT `base` itself, and
    // render each glyph at `baseLineOffset + char.yOffset` with a RAW
    // cell-top-relative `yOffset`. We mirror that exactly so the static atlas
    // shares one convention with (a) the runtime worker bake whose glyphs get
    // appended into this same BitmapFont, and (b) `baselineAlignment.ts` which
    // derives `base = lineHeight - baseLineOffset`. Using `common.base` here
    // (the old value) made static glyphs sit ~(2·base - lineHeight) px below
    // the worker-appended ones in the same font.
    baseLineOffset: json.common.lineHeight - json.common.base,
    distanceField: {
      type: 'msdf',
      range: json.distanceField.distanceRange,
    },
  };
}

/**
 * Fetch + load a `.json` / `.png` pair and produce a PixiJS BitmapFont.
 * Caller is responsible for registering the result via Cache + the MSDF
 * registry; `registerStaticMsdfAtlas` (below) handles both for callers
 * that don't have their own registration flow.
 */
export async function loadStaticMsdfAtlas(input: StaticAtlasInput): Promise<BitmapFont> {
  const { data: json } = await axios.get<MsdfBmfontJson>(input.jsonUrl);
  const reshaped = reshapeMsdfBmfontJson(json);
  // Page filenames in the JSON are bare (no directory). Resolve each against
  // the JSON's own directory so a MULTI-PAGE atlas (inter-{slot}.0.png,
  // .1.png, …) loads every page, not just page 0. Load in `reshaped.pages`
  // order (id === index) so each char's `page` index lines up with the
  // textures array PixiJS receives — a mismatch would paint glyphs from the
  // wrong page.
  const baseDir = input.jsonUrl.slice(0, input.jsonUrl.lastIndexOf('/') + 1);
  const textures = await Promise.all(
    reshaped.pages.map(async ({ file }) => {
      // Resolve each page URL to a fully-qualified absolute URL BEFORE handing
      // it to PixiJS. PixiJS's `path.toAbsolute` resolves a root-relative URL
      // (e.g. `/fonts/inter-msdf/inter-regular.0.png`) against the document
      // origin via `path.rootname`, whose `isUrl` check only recognizes
      // `http(s):` — so under a non-http origin it drops the authority. On the
      // Tauri iOS dev build the origin is `tauri://localhost`, and PixiJS
      // mangles the path to `tauri://fonts/inter-msdf/inter-regular.0.png`
      // (host `fonts`, no `localhost`); Tauri's dev-server proxy then fails its
      // `strip_prefix("tauri://localhost")`, serves `index.html`, and the HTML
      // body kills `createImageBitmap` ("Cannot decode"). Passing an already-
      // absolute URL makes PixiJS pass it through unchanged (`isAbsolute` →
      // returned as-is). No-op on the web/macOS http(s) origin.
      const pageUrl = baseDir + file;
      const absolutePageUrl =
        typeof document !== 'undefined'
          ? new URL(pageUrl, document.baseURI).href
          : pageUrl;
      const texture = await Assets.load<Texture>(absolutePageUrl);
      // PixiJS's SdfShader expects linear filtering on the atlas texture;
      // Assets.load defaults to linear, but spell it out for clarity and to
      // survive a future PixiJS default-flip.
      texture.source.scaleMode = 'linear';
      return texture;
    }),
  );
  return new BitmapFont({
    data: {
      pages: reshaped.pages,
      chars: reshaped.chars,
      fontSize: reshaped.fontSize,
      lineHeight: reshaped.lineHeight,
      baseLineOffset: reshaped.baseLineOffset,
      fontFamily: input.fontFamily,
      distanceField: reshaped.distanceField,
    },
    textures,
  });
}

export interface RegisterStaticMsdfAtlasInput {
  /** CSS family name (e.g. 'Inter'). Used for the MSDF registry key. */
  cssFamily: string;
  weight: number;
  italic: boolean;
  /**
   * URL of the atlas `.json`. Page PNG(s) are resolved relative to it from
   * the JSON's `pages` array — multi-page atlases need no extra URLs.
   */
  jsonUrl: string;
  /**
   * Optional bitmap font store. When provided, the deferred-destroy of the
   * prior BitmapFont (under the same cache key) is routed through
   * `store.scheduleDeferredDestroy(oldFont)` so the timer is tracked and
   * flushed on `store.destroy()`. Without it, the timer is set inline and
   * outlives a torn-down store — fine for callers that don't tear down
   * mid-session, but a small leak otherwise. Production callers should
   * pass the shared store.
   */
  fontStore?: SdfBitmapFontStore;
}

/**
 * One-call host-app entry point: fetch a static atlas pair, place the
 * resulting BitmapFont in PixiJS's global Cache under the canonical
 * `msdfBitmapCacheKey` (shapes/text/keys.ts), and register it with
 * the MSDF registry so `TextShape` dispatch picks it up.
 *
 * Idempotent — `Cache.set` overwrites on the rare second call (e.g. a
 * host-app reload re-runs the bootstrap before the prior atlas has been
 * evicted); the registry handles duplicate registration via map upsert.
 * The prior BitmapFont's GPU textures are released after a short
 * deferred-destroy window so live BitmapText sprites can swap to the new
 * font via the MSDF registry's onMsdfRegistered listener first.
 */
export async function registerStaticMsdfAtlas(
  input: RegisterStaticMsdfAtlasInput,
): Promise<void> {
  const fontFamily = msdfBitmapFontFamily(input.cssFamily, input.weight, input.italic);
  const bitmapFont = await loadStaticMsdfAtlas({
    jsonUrl: input.jsonUrl,
    fontFamily,
  });
  // Swap the new atlas into PixiJS's Cache and schedule the prior entry's
  // GPU teardown after the swap window. Without this, repeated calls under
  // the same (family, weight, italic) leak prior atlas page textures. The
  // deferred destroy lets live BitmapText sprites rebuild from the MSDF
  // registry's notification before the old pages release.
  replaceCachedBitmapFont(fontFamily, bitmapFont, input.fontStore);
  registerMsdfFont({
    family: input.cssFamily,
    weight: input.weight,
    italic: input.italic,
    bitmapFontFamily: fontFamily,
  });
}
