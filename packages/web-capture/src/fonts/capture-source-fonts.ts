import { base64ToBytes, bytesToBase64 } from '@repo/shared';
import {
  MAX_WEB_IMPORT_FONT_BYTES,
  MAX_WEB_IMPORT_FONT_RECORDS,
  type CaptureWarning,
  type WebImportFontAsset,
  type WebImportLayerNode,
  type WebImportLayerTree,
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
import { readVariationAxes, type VariationAxis } from '@repo/shared';
import { planAxisPins } from './sfnt';
import {
  collectSourceFontFaces,
  MAX_SOURCE_FONT_FACES,
  type SourceFontFace,
} from './source-font-faces';

/** One distinct typography the tree's text asks for, and the text nodes that ask for it. */
interface FontUsage {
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

/**
 * How many fonts one capture normalizes at once. Each is wasm work its host runs off the
 * caller's thread (a worker per job on the server, a worker pool in the app); more would only
 * queue there while holding source copies in memory.
 */
export const MAX_CONCURRENT_FONT_JOBS = 4;

/** Characters of "why the font is missing" one warning carries. */
const MAX_LOST_REASON = 300;

/**
 * Real, renderer-ready font bytes for the typography used by editable source nodes. The tree is
 * NOT touched here: `apply()` rewrites the text nodes' families and weights to the published
 * faces, so a caller that gave up on this work (a timeout) leaves its tree exactly as captured.
 */
export async function captureSourceFonts(
  host: CaptureHost,
  tree: WebImportLayerTree,
  limits: CaptureLimits,
  {
    signal,
    faces: capturedFaces,
  }: { signal?: AbortSignal; faces?: readonly SourceFontFace[] } = {},
) {
  const usages = new Map<string, FontUsage>();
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
  const faces = await (capturedFaces ??
    collectSourceFontFaces(
      host,
      await host.readStyleSheets(),
      families,
      MAX_SOURCE_FONT_FACES,
    ).catch((error: unknown) => {
      if (
        error instanceof Error &&
        error.message.includes('CRYSTAL_CAPTURE_FONT_FACE_LIMIT')
      )
        throw new CaptureLimitError(
          'source font face metadata exceeded the design budget',
        );
      throw error;
    }));
  // Call-local memos, bounded by the faces and usages of this one capture.
  const sources = new Map<string, Promise<Uint8Array | null>>();
  const fonts: WebImportFontAsset[] = [];
  const rewrites: {
    node: Extract<WebImportLayerNode, { kind: 'text' }>;
    fontFamily: string;
    fontWeight: number;
  }[] = [];
  const warnings: CaptureWarning[] = [];
  const published = new Set<string>();
  const encoded = new Map<NormalizedFont, string>(); // call-local; one encoding per instance
  const synthesisWarned = new Set<string>(); // call-local; once per family, weight and style
  let retainedSourceBytes = 0;
  let assetBytes = tree.assets.reduce(
    (total, asset) => total + asset.dataUrl.length,
    0,
  );
  /** The bytes the page loaded for `url`, or null when they are unavailable or unreadable. */
  const readSource = (url: string): Promise<Uint8Array | null> => {
    let read = sources.get(url);
    if (!read) {
      read = (async () => {
        const dataUrl = url.startsWith('data:')
          ? url
          : await withinMs(
              host.readLoadedAsset(url, 'Font'),
              limits.maxEvaluateMs,
              'read loaded font',
            ).catch(() => null);
        if (!dataUrl) return null;
        if (
          dataUrl.length >
          Math.ceil((limits.maxSingleResourceBytes * 4) / 3) + 1024
        )
          throw new CaptureLimitError(
            'source font exceeds the encoded byte budget',
          );
        const bytes = decodeBase64DataUrl(dataUrl);
        if (bytes) {
          if (
            retainedSourceBytes + bytes.byteLength >
            limits.maxRetainedResourceBytes
          )
            throw new CaptureLimitError(
              'source fonts exceed the source resource budget',
            );
          retainedSourceBytes += bytes.byteLength;
        }
        return bytes;
      })();
      sources.set(url, read);
    }
    return read;
  };
  const jobs = createFontJobs(host, limits, readSource, signal);
  /** The variation coordinates `usage` is normalized at. */
  const variationsOf = (usage: FontUsage) => {
    // Every rendered axis except the weight is pinned; an optically sized face renders at its size.
    const variations: Record<string, number> = { ...usage.variations };
    if (usage.optical && variations.opsz === undefined)
      variations.opsz = usage.fontSize;
    return variations;
  };
  const candidatesOf = (usage: FontUsage, family: string) =>
    rankFontFacesByWeight(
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
  // Warm only the next few usages so a speculative result cannot accumulate behind a slow read.
  // The consumer still selects the faces and publishes the tuples in the original order.
  const warm = (usage: FontUsage) => {
    for (const family of usage.families) {
      const url = candidatesOf(usage, family)[0]?.urls[0];
      if (url === undefined) continue;
      jobs.start(url, family, variationsOf(usage));
      break;
    }
  };
  const orderedUsages = [...usages.values()];
  for (const usage of orderedUsages.slice(0, MAX_CONCURRENT_FONT_JOBS))
    warm(usage);
  for (const [index, usage] of orderedUsages.entries()) {
    const variations = variationsOf(usage);
    // The browser draws the first listed family the page declares faces for; only that one
    // can be synthesized, whichever family Crystal ends up embedding.
    let drawnFamilyChecked = false;
    for (const family of usage.families) {
      const candidates = candidatesOf(usage, family);
      const matchedFace = candidates[0];
      let chosen: NormalizedFont | null = null;
      let matchedFont: NormalizedFont | null = null;
      const lost = new Set<string>();
      for (const face of candidates) {
        for (const url of face.urls) {
          // A font that cannot be normalized degrades to the CSS family, never fails the capture.
          chosen = await jobs.start(url, family, variations);
          if (chosen) break;
          lost.add(jobs.whyLost(url));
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
          rewrites.push({
            node,
            fontFamily: capturedFamily,
            fontWeight: weight,
          });
        const key = `${capturedFamily.toLowerCase()}:${weight}:${usage.italic}`;
        if (!published.has(key)) {
          let dataUrl = encoded.get(chosen);
          if (dataUrl === undefined) {
            const mime = chosen.format === 'otf' ? 'font/otf' : 'font/ttf';
            dataUrl = `data:${mime};base64,${bytesToBase64(chosen.bytes)}`;
            encoded.set(chosen, dataUrl);
          }
          assetBytes += dataUrl.length;
          if (assetBytes > limits.maxTotalAssetCharacters)
            throw new CaptureLimitError(
              `capture needs ${assetBytes} image and font data URL characters, exceeding ${limits.maxTotalAssetCharacters}`,
            );
          if (fonts.length >= MAX_WEB_IMPORT_FONT_RECORDS)
            throw new CaptureLimitError(
              `capture exceeds ${MAX_WEB_IMPORT_FONT_RECORDS} exact font records`,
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
      if (candidates.length && warnings.length < 100) {
        const why = [...lost].join('; ') || 'the page names no file for it';
        warnings.push({
          code: 'EXTRACTOR_PARTIAL',
          severity: 'warning',
          message: `Original font bytes unavailable for ${family}; editable text may use a substituted face (${why.slice(0, MAX_LOST_REASON)})`,
          path: [family],
        });
      }
    }
    const upcoming = orderedUsages[index + MAX_CONCURRENT_FONT_JOBS];
    if (upcoming) warm(upcoming);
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

/** A request's variation coordinates (or an instance's pins) as one order-free key. */
function requestKey(values: Readonly<Record<string, number>>): string {
  return JSON.stringify(
    Object.entries(values).sort(([a], [b]) => a.localeCompare(b)),
  );
}

/**
 * One capture's font normalizations: each distinct instance built once, at most
 * `MAX_CONCURRENT_FONT_JOBS` at a time.
 *
 * Two requests build the same instance when they name the same source and family and pin the
 * same axes: the normalizer's output is a function of exactly those (and the byte budget, one
 * per capture). Different sizes of an optically sized face often clamp to one pinned `opsz`, so
 * their requests differ while their instances do not. Which axes a source has is known only
 * once its bytes are decoded (by the normalizer, which reports them as `sourceAxes`) so the
 * first request for a source runs alone, and the ones after it are matched on their pins.
 * A source whose axes never come back keeps one job per distinct request.
 *
 * `start` answers the same promise for the same request; it rejects only with a
 * `CaptureLimitError`, a budget the capture must fail on, at whichever consumer awaits it, or,
 * once `signal` has aborted, with its reason: a job that has not taken its slot by then never
 * starts, and a running one hands the signal on to `host.normalizeFont`.
 *
 * `whyLost` says why the last job of a source answered `null`.
 */
function createFontJobs(
  host: CaptureHost,
  limits: CaptureLimits,
  readSource: (url: string) => Promise<Uint8Array | null>,
  signal: AbortSignal | undefined,
) {
  // Call-local: bounded by this capture's sources, families and requests.
  const byRequest = new Map<string, Promise<NormalizedFont | null>>();
  const byInstance = new Map<string, Promise<NormalizedFont | null>>();
  /** Per source: settles once its first job has, with the axes it reported (or none). */
  const axesOf = new Map<
    string,
    Promise<Readonly<Record<string, VariationAxis>> | undefined>
  >();
  const lost = new Map<string, string>();
  let running = 0;
  let retainedFontBytes = 0;
  const waiting: (() => void)[] = [];
  // Wake every queued job when the capture gives up, so each rejects instead of waiting on.
  signal?.addEventListener(
    'abort',
    () => {
      for (const wake of waiting.splice(0)) wake();
    },
    { once: true },
  );
  const slot = async <T>(work: () => Promise<T>): Promise<T> => {
    signal?.throwIfAborted();
    if (running >= MAX_CONCURRENT_FONT_JOBS)
      await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
    try {
      return await work();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
  const normalize = (
    url: string,
    family: string,
    variations: Readonly<Record<string, number>>,
  ): Promise<NormalizedFont | null> =>
    slot(async () => {
      signal?.throwIfAborted();
      const source = await readSource(url);
      if (!source) {
        lost.set(url, 'the file could not be read');
        return null;
      }
      signal?.throwIfAborted();
      const onLost = (reason: string) => void lost.set(url, reason);
      const font = await host
        .normalizeFont(
          source,
          {
            family,
            variations,
            maxBytes: Math.min(
              limits.maxSingleResourceBytes,
              MAX_WEB_IMPORT_FONT_BYTES,
            ),
          },
          { signal, onLost },
        )
        .catch((error: unknown) => {
          if (error instanceof CaptureLimitError) throw error;
          signal?.throwIfAborted();
          onLost(String(error));
          return null;
        });
      signal?.throwIfAborted();
      // This runs once per normalized instance, before putting its bytes in any shared answer.
      if (font) {
        if (
          retainedFontBytes + font.bytes.byteLength >
          limits.maxRetainedResourceBytes
        )
          throw new CaptureLimitError(
            'source fonts exceed the decoded resource budget',
          );
        retainedFontBytes += font.bytes.byteLength;
      }
      return font;
    });
  return {
    whyLost: (url: string): string => lost.get(url) ?? 'no reason given',
    start(
      url: string,
      family: string,
      variations: Readonly<Record<string, number>>,
    ): Promise<NormalizedFont | null> {
      const request = `${url}\n${family}\n${requestKey(variations)}`;
      let job = byRequest.get(request);
      if (job) return job;
      const known = axesOf.get(url);
      if (!known) {
        // The source's first request: it alone learns the source's axes, and its instance is
        // known under its pins before any later request asks for them.
        const first = normalize(url, family, variations);
        axesOf.set(
          url,
          first.then(
            (font) => {
              if (font?.sourceAxes)
                byInstance.set(
                  instanceKey(url, family, font.sourceAxes, variations),
                  first,
                );
              return font?.sourceAxes;
            },
            () => undefined,
          ),
        );
        job = first;
      } else
        job = known.then((axes) => {
          if (!axes) return normalize(url, family, variations);
          const key = instanceKey(url, family, axes, variations);
          let instance = byInstance.get(key);
          if (!instance) {
            instance = normalize(url, family, variations);
            byInstance.set(key, instance);
          }
          return instance;
        });
      byRequest.set(request, job);
      // A job nobody consumes (the capture failed first) must not surface as unhandled.
      job.catch(() => undefined);
      return job;
    },
  };
}

function instanceKey(
  url: string,
  family: string,
  axes: Readonly<Record<string, VariationAxis>>,
  variations: Readonly<Record<string, number>>,
): string {
  return `${url}\n${family}\n${requestKey(planAxisPins(axes, variations))}`;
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
 * reaches as far as its own `wght` axis on an engine that reads it (`'font-range'`): known only
 * when that very face was normalized; otherwise it counts as 400.
 */
function synthesizedBold(
  usage: { weight: number; synthesizesWeight: boolean },
  descriptor: string,
  matchedFont: NormalizedFont | null,
  autoWeight: 'font-range' | 'normal',
): { declaredMax: number | null } | null {
  if (!usage.synthesizesWeight || usage.weight < SYNTHETIC_BOLD_FROM)
    return null;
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
    return base64ToBytes(dataUrl.slice(comma + 1));
  } catch {
    return null;
  }
}
