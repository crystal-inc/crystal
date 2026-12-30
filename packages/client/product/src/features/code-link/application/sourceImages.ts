import type { WebNode, WebSourceScreen } from '@repo/code-link/source-web';
import { decodeDataUrl, encodeImageDataUrl } from '@repo/shared';
import type { ProjectSources } from './projectSources';

export interface SourceImage {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}
export const MAX_SOURCE_IMAGE_BYTES = 4 * 1024 * 1024;
/** Repeated placements each own a data URL in the persisted Crystal document. */
const MAX_PLACED_BYTES = 16 * 1024 * 1024;
const MAX_PIXELS = 16_777_216;

export function isSourceImagePath(name: string) {
  return /\.(?:png|jpe?g|gif|webp)$/i.test(name);
}

function containedPath(path: string) {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!parts.length) return;
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function candidatePaths(
  src: string,
  file: string,
  sources: ReadonlyMap<string, string>,
): string[] {
  // The browser folder reader only accepts known, exact local paths. URL schemes are never followed.
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(src)) return [];
  const url = decodeURIComponent(src.split(/[?#]/, 1)[0]!);
  if (
    url.includes('\\') ||
    Array.from(url).some((c) => c.charCodeAt(0) < 32) ||
    !isSourceImagePath(url)
  )
    return [];
  const dir = file.split('/').slice(0, -1);
  const root = [...dir];
  while (root.length && !sources.has([...root, 'package.json'].join('/')))
    root.pop();
  const clean = url.replace(/^\/+/, '');
  const paths = url.startsWith('/')
    ? [
        clean,
        [...root, clean].join('/'),
        ...['public', 'static'].map((p) => [...root, p, clean].join('/')),
      ]
    : [
        [...dir, url].join('/'),
        ...['public', 'static'].map((p) => [...root, p, url].join('/')),
      ];
  return [
    ...new Set(
      paths.map(containedPath).filter((p): p is string => p !== undefined),
    ),
  ];
}

function rasterHeader(bytes: Uint8Array): boolean {
  const ascii = (start: number, count: number) =>
    String.fromCharCode(...bytes.subarray(start, start + count));
  return (
    (bytes[0] === 137 && ascii(1, 7) === 'PNG\r\n\x1a\n') ||
    (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
    ['GIF87a', 'GIF89a'].includes(ascii(0, 6)) ||
    (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP')
  );
}

async function decodeImage(bytes: Uint8Array): Promise<SourceImage> {
  if (!rasterHeader(bytes)) throw new Error('Unsupported raster image format');
  const src = encodeImageDataUrl(bytes);
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('Invalid raster image'));
    image.src = src;
  });
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height || width * height > MAX_PIXELS)
    throw new Error('Raster image dimensions exceed the import limit');
  await image.decode();
  return { src, width, height };
}

export function createSourceImageResolver(
  sources: ReadonlyMap<string, string>,
  readAsset: ProjectSources['readAsset'],
  issue: (message: string) => void,
) {
  let remaining = MAX_PLACED_BYTES;
  return async (
    screen: WebSourceScreen,
  ): Promise<ReadonlyMap<WebNode, SourceImage>> => {
    const found = new Map<WebNode, SourceImage>();
    const decoded = new Map<Blob | string, SourceImage>();
    const nodes = [...screen.nodes];
    while (nodes.length) {
      const node = nodes.pop()!;
      if (node.children) nodes.push(...node.children);
      if (node.tag.toLowerCase() !== 'img') continue;
      const src = node.attrs?.src?.trim();
      if (
        !src ||
        /\.svg(?:[?#]|$)/i.test(src) ||
        /^data:image\/svg\+xml/i.test(src)
      )
        continue;
      try {
        let key: Blob | string | undefined;
        let bytes: Uint8Array | undefined;
        if (/^data:/i.test(src)) {
          if (
            !/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(src) ||
            src.length > Math.ceil((MAX_SOURCE_IMAGE_BYTES * 4) / 3) + 32
          ) {
            throw new Error('Unsupported or oversized inline image');
          }
          key = src;
        } else if (readAsset) {
          for (const path of candidatePaths(src, node.source.file, sources)) {
            key = await readAsset(path);
            if (key) break;
          }
        }
        if (!key) throw new Error('Image unavailable in selected sources');
        let asset = decoded.get(key);
        if (!asset) {
          if (typeof key === 'string') {
            if (key.length > remaining)
              throw new Error('Image placements exceed the import limit');
            const value = decodeDataUrl(key);
            if (!value.ok) throw new Error('Invalid inline raster image');
            bytes = value.bytes;
          } else {
            if (
              key.size > MAX_SOURCE_IMAGE_BYTES ||
              (key.size * 4) / 3 > remaining
            )
              throw new Error('Image exceeds the import limit');
            bytes = new Uint8Array(await key.arrayBuffer());
          }
          if (bytes.byteLength > MAX_SOURCE_IMAGE_BYTES)
            throw new Error('Image exceeds the import limit');
          asset = await decodeImage(bytes);
          decoded.set(key, asset);
        }
        if (asset.src.length > remaining)
          throw new Error('Image placements exceed the import limit');
        remaining -= asset.src.length;
        found.set(node, asset);
      } catch (error) {
        issue(
          node.source.file +
            ': ' +
            (error instanceof Error ? error.message : 'Image unavailable') +
            (src.startsWith('data:') ? '' : ' (' + src.slice(0, 160) + ')'),
        );
      }
    }
    return found;
  };
}
