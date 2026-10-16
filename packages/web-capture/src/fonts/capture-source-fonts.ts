import type {
  CaptureWarning,
  WebImportFontAsset,
  WebImportLayerNode,
  WebImportLayerTree,
} from '@repo/api-contracts';
import { CaptureLimitError, type CaptureHost } from '../capture-host';
import { withinMs } from '../capture-deadline';
import type { CaptureLimits } from '../capture-limits';
import type { NormalizedFont } from './font-normalizer';
import {
  declaredFontWeights,
  rankFontFacesByWeight,
  type FontWeightRange,
} from './match-font-face';
import { readVariationAxes, type VariationAxis } from './sfnt';
import { collectSourceFontFaces } from './source-font-faces';

/**
 * Real, renderer-ready font bytes for the typography used by editable source nodes. The tree is
 * NOT touched here: `apply()` rewrites the text nodes' families and weights to the published
 * faces, so a caller that gave up on this work (a timeout) leaves its tree exactly as captured.
 */
export async function captureSourceFonts(
  host: CaptureHost,
  tree: WebImportLayerTree,
  limits: CaptureLimits,
) {
  const usages = new Map<
    string,
    {
      families: string[];
      weight: number;
      italic: boolean;
      fontSize: number;
      optical: boolean;
      variations: Readonly<Record<string, number>>;
      /** False when the page forbids a synthesized bold (`font-synthesis-weight: none`). */
      synthesizesWeight: boolean;
      nodes: Extract<WebImportLayerNode, { kind: 'text' }>[];
    }
  >();
  const stack: WebImportLayerNode[] = [tree.root];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.kind === 'frame') stack.push(...node.children);
    if (node.kind !== 'text') continue;
    const families = node.text.fontFamily
      .split(',')
      .map((value) => value.trim().replace(/^["']|["']$/g, ''));
    const usage = {
      families,
      weight: node.text.fontWeight ?? 400,
      italic: node.text.fontStyle === 'italic',
      fontSize: node.text.fontOpticalSize ?? node.text.fontSize,
      optical: node.text.fontOpticalSizing ?? false,
      variations: node.text.fontVariations ?? {},
      synthesizesWeight: node.text.fontSynthesisWeight !== false,
    };
    const key = JSON.stringify(usage),
      existing = usages.get(key);
    if (existing) existing.nodes.push(node);
    else usages.set(key, { ...usage, nodes: [node] });
  }
  const families = [
    ...new Set([...usages.values()].flatMap((usage) => usage.families)),
  ];
  const faces = await collectSourceFontFaces(
    host,
    await host.readStyleSheets(),
    families,
    256,
  ).catch((error: unknown) => {
    if (
      error instanceof Error &&
      error.message.includes('CRYSTAL_CAPTURE_FONT_FACE_LIMIT')
    )
      throw new CaptureLimitError(
        'source font face metadata exceeded the design budget',
      );
    throw error;
  });
  // Call-local memos, bounded by the faces and usages of this one capture.
  const sources = new Map<string, Uint8Array | null>();
  const normalized = new Map<string, NormalizedFont | null>();
  const fonts: WebImportFontAsset[] = [];
  const rewrites: {
    node: Extract<WebImportLayerNode, { kind: 'text' }>;
    fontFamily: string;
    fontWeight: number;
  }[] = [];
  const warnings: CaptureWarning[] = [];
  const published = new Set<string>();
  const synthesisWarned = new Set<string>(); // call-local; once per family, weight and style
  let decodedBytes = 0;
  let assetBytes = tree.assets.reduce(
    (total, asset) => total + asset.dataUrl.length,
    0,
  );
  /** The bytes the page loaded for `url`, or null when they are unavailable or unreadable. */
  const readSource = async (url: string): Promise<Uint8Array | null> => {
    if (sources.has(url)) return sources.get(url) ?? null;
    const dataUrl = url.startsWith('data:')
      ? url
      : await withinMs(
          host.readLoadedAsset(url, 'Font'),
          limits.maxEvaluateMs,
          'read loaded font',
        ).catch(() => null);
    let bytes: Uint8Array | null = null;
    if (dataUrl) {
      if (
        dataUrl.length >
        Math.ceil((limits.maxSingleResourceBytes * 4) / 3) + 1024
      )
        throw new CaptureLimitError(
          'source font exceeds the encoded byte budget',
        );
      bytes = decodeBase64DataUrl(dataUrl);
    }
    sources.set(url, bytes);
    return bytes;
  };
  for (const usage of usages.values()) {
    // Every rendered axis except the weight is pinned; an optically sized face renders at its size.
    const variations: Record<string, number> = { ...usage.variations };
    if (usage.optical && variations.opsz === undefined)
      variations.opsz = usage.fontSize;
    const variationKey = JSON.stringify(
      Object.entries(variations).sort(([a], [b]) => a.localeCompare(b)),
    );
    // The browser draws the first listed family the page declares faces for; only that one
    // can be synthesized, whichever family Crystal ends up embedding.
    let drawnFamilyChecked = false;
    for (const family of usage.families) {
      const candidates = rankFontFacesByWeight(
        faces.filter(
          (face) =>
            face.family.toLowerCase() === family.toLowerCase() &&
            face.italic === usage.italic,
        ),
        usage.weight,
        // An undeclared range is the font's own, unknown until its bytes are read; it ranks as
        // `normal`, which is what such a face almost always is alone in its family.
        (face) => rangeOrNormal(declaredFontWeights(face.weight)),
      );
      const matchedFace = candidates[0];
      let chosen: NormalizedFont | null = null;
      let matchedFont: NormalizedFont | null = null;
      for (const face of candidates) {
        for (const url of face.urls) {
          const key = `${url}\n${family}\n${variationKey}`;
          if (!normalized.has(key)) {
            const source = await readSource(url);
            // A font that cannot be normalized degrades to the CSS family, never fails the capture.
            const font = source
              ? await host
                  .normalizeFont(source, {
                    family,
                    variations,
                    maxBytes: limits.maxSingleResourceBytes,
                  })
                  .catch((error: unknown) => {
                    if (error instanceof CaptureLimitError) throw error;
                    return null;
                  })
              : null;
            if (font) {
              decodedBytes += font.bytes.byteLength;
              if (decodedBytes > limits.maxTotalAssetBytes)
                throw new CaptureLimitError(
                  'source fonts exceed the decoded resource budget',
                );
            }
            normalized.set(key, font);
          }
          chosen = normalized.get(key) ?? null;
          if (chosen) break;
        }
        if (chosen) {
          if (face === matchedFace) matchedFont = chosen;
          break;
        }
      }
      if (matchedFace && !drawnFamilyChecked) {
        drawnFamilyChecked = true;
        const synthesized = synthesizedBold(
          usage,
          matchedFace.weight,
          matchedFont,
          host.fontFaceAutoWeight ?? 'normal',
        );
        const synthesisKey = `${family.toLowerCase()}:${usage.weight}:${usage.italic}`;
        if (
          synthesized &&
          !synthesisWarned.has(synthesisKey) &&
          warnings.length < 100
        ) {
          synthesisWarned.add(synthesisKey);
          const declared =
            synthesized.declaredMax === null
              ? `declares no weight for ${family}`
              : `declares ${family} only up to weight ${synthesized.declaredMax}`;
          warnings.push({
            code: 'STYLE_UNSUPPORTED',
            severity: 'warning',
            message: `The page ${declared}, so the browser draws its ${usage.weight} as a synthesized bold; Crystal cannot draw one, so this text's weight and widths can differ from the page`,
            path: [family],
          });
        }
      }
      if (chosen) {
        const weightAxis = variationAxes(chosen.bytes).wght,
          explicitWeight = usage.variations.wght;
        const weight =
          explicitWeight === undefined
            ? usage.weight
            : Math.round(
                weightAxis
                  ? Math.min(
                      weightAxis.max,
                      Math.max(weightAxis.min, explicitWeight),
                    )
                  : usage.weight,
              );
        const capturedFamily = chosen.family;
        for (const node of usage.nodes)
          rewrites.push({ node, fontFamily: capturedFamily, fontWeight: weight });
        const key = `${capturedFamily.toLowerCase()}:${weight}:${usage.italic}`;
        if (!published.has(key)) {
          const mime = chosen.format === 'otf' ? 'font/otf' : 'font/ttf';
          const dataUrl = `data:${mime};base64,${encodeBase64(chosen.bytes)}`;
          assetBytes += dataUrl.length;
          if (assetBytes > limits.maxTotalAssetBytes || fonts.length >= 256)
            throw new CaptureLimitError(
              'exact source fonts exceed the design asset budget',
            );
          fonts.push({
            family: capturedFamily,
            weight,
            italic: usage.italic,
            dataUrl,
          });
          published.add(key);
        }
        break;
      }
      if (candidates.length && warnings.length < 100)
        warnings.push({
          code: 'EXTRACTOR_PARTIAL',
          severity: 'warning',
          message: `Original font bytes unavailable for ${family}; editable text may use a substituted face`,
          path: [family],
        });
    }
  }
  return {
    fonts,
    warnings,
    apply: (): void => {
      for (const { node, fontFamily, fontWeight } of rewrites) {
        node.text.fontFamily = fontFamily;
        node.text.fontWeight = fontWeight;
      }
      if (fonts.length) tree.fonts = fonts;
    },
  };
}

/**
 * The weight from which a browser synthesizes bold over a face declared lighter. MEASURED in
 * WebKit over variable Inter declared `normal`: 600 is emboldened (777.5 px against the real
 * 600's 732.2), 500 is not (715.7, the real 500).
 */
const SYNTHETIC_BOLD_FROM = 600;

function rangeOrNormal(range: FontWeightRange | 'auto'): FontWeightRange {
  return range === 'auto' ? [400, 400] : range;
}

/**
 * Whether the browser fakes the bold of `usage` over the face it matched, and the heaviest weight
 * that face declares (null when it declares none). It does when the page allows synthesis, asks
 * for 600 or more and the face reaches no further than below 600. A face declaring no weight
 * reaches as far as its own `wght` axis on an engine that reads it (`'font-range'`) — known only
 * when that very face was normalized; otherwise it counts as 400.
 */
function synthesizedBold(
  usage: { weight: number; synthesizesWeight: boolean },
  descriptor: string,
  matchedFont: NormalizedFont | null,
  autoWeight: 'font-range' | 'normal',
): { declaredMax: number | null } | null {
  if (!usage.synthesizesWeight || usage.weight < SYNTHETIC_BOLD_FROM) return null;
  const declared = declaredFontWeights(descriptor);
  let reach: number;
  if (declared !== 'auto') reach = declared[1];
  else {
    const axis =
      autoWeight === 'font-range' && matchedFont
        ? variationAxes(matchedFont.bytes).wght
        : undefined;
    reach = axis?.max ?? 400;
  }
  if (reach >= SYNTHETIC_BOLD_FROM) return null;
  return { declaredMax: declared === 'auto' ? null : declared[1] };
}

/** The `fvar` axes of a normalized face; a face whose axes cannot be read has none. */
function variationAxes(bytes: Uint8Array): Record<string, VariationAxis> {
  try {
    return readVariationAxes(bytes);
  } catch {
    return {};
  }
}

/** Bytes of a base64 data URL, or null for any other encoding or a malformed payload. */
function decodeBase64DataUrl(dataUrl: string): Uint8Array | null {
  const comma = dataUrl.indexOf(',');
  if (comma < 0 || !/;base64$/i.test(dataUrl.slice(0, comma))) return null;
  try {
    const binary = atob(dataUrl.slice(comma + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++)
      bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
