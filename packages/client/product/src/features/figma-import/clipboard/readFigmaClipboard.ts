import { z } from 'zod';

/** Layers copied in Figma (⌘C). */
export interface FigmaClipboard {
  /** The copied part of the file, as a `fig-kiwi` archive (`parseFigFile`) in base64. */
  readonly archive: string;
  /** Where Figma keeps the copied pictures, for some days, by the hash a paint names. */
  readonly pictures: ReadonlyMap<string, string>;
}

/** Undocumented, so everything but the layers is read as optional. */
const Meta = z.object({
  dataType: z.string().default('scene'),
  imageHashes: z.record(z.string(), z.unknown()).catch({}),
});

/**
 * The layers a paste from Figma carries, or null for any other paste. The clipboard's HTML holds
 * them as attributes of two empty elements, each a base64 text between marks of its own, beside
 * the words of the layers for everything else that takes a paste.
 */
export function readFigmaClipboard(html: string): FigmaClipboard | null {
  const archive = marked(html, 'data-buffer', 'figma');
  if (!archive) return null;
  let meta: z.infer<typeof Meta>;
  try {
    meta = Meta.parse(
      JSON.parse(atob(marked(html, 'data-metadata', 'figmeta') ?? '')),
    );
  } catch {
    meta = { dataType: 'scene', imageHashes: {} };
  }
  if (meta.dataType !== 'scene') return null;
  const pictures = new Map<string, string>();
  for (const [hash, url] of Object.entries(meta.imageHashes))
    if (typeof url === 'string' && isFigmaAddress(url)) pictures.set(hash, url);
  return { archive, pictures };
}

/** The base64 text an attribute holds between marks in a comment, escaped or not. */
function marked(html: string, attribute: string, mark: string): string | null {
  const start = new RegExp(`${attribute}="(?:<|&lt;)!--\\(${mark}\\)`).exec(
    html,
  );
  if (!start) return null;
  const from = start.index + start[0].length;
  const to = html.indexOf(`(/${mark})`, from);
  return to < 0 ? null : html.slice(from, to);
}

/** Any page can write a clipboard, so it never chooses whom the paste asks. */
function isFigmaAddress(address: string): boolean {
  try {
    const { protocol, hostname } = new URL(address);
    return protocol === 'https:' && hostname.endsWith('.figma.com');
  } catch {
    return false;
  }
}
