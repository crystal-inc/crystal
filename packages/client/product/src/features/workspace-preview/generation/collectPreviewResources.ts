import { fontTupleKey, scanDocFonts, type UsedFont } from '@repo/engine/nodes';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { getAllRegistered, type RegisteredFont } from '@repo/renderer';
import { getSharedFontLoader } from '@/features/editor/core/fonts/bootstrapWebFonts';
import type { PreviewFontResource, PreviewImageResource, PreviewResources } from './types';

type PreviewResourceDocument = Pick<WorkspaceDoc, 'getFonts' | 'getImage'>;
type PreviewFontLoader = Pick<ReturnType<typeof getSharedFontLoader>, 'ensureFontLoaded'>;

/**
 * Read only the cloned document's first-page resources. Images are required:
 * a preview that silently substitutes a missing bitmap is misleading. Fonts
 * are optional because render-core can use its bundled fallback face.
 */
export async function collectPreviewResources(
  document: PreviewResourceDocument,
  page: Pick<WorkspacePage, 'sceneGraph'>,
  usedFonts: readonly UsedFont[] = scanDocFonts(page.sceneGraph),
  cachedFonts: readonly Pick<RegisteredFont, 'family' | 'weight' | 'italic' | 'buffer'>[] =
    getAllRegistered(),
  getFontLoader: () => PreviewFontLoader = getSharedFontLoader,
  registeredFonts: () => readonly Pick<RegisteredFont, 'family' | 'weight' | 'italic' | 'buffer'>[] = getAllRegistered,
): Promise<PreviewResources> {
  const images = collectImages(document, page);
  const fonts = await collectFonts(document, usedFonts, cachedFonts, getFontLoader, registeredFonts);
  return { images, fonts };
}

function collectImages(
  document: PreviewResourceDocument,
  page: Pick<WorkspacePage, 'sceneGraph'>,
): readonly PreviewImageResource[] {
  const sources = new Set<string>();
  for (const node of page.sceneGraph.getAllNodes().values()) {
    if (node.components.image?.src) sources.add(node.components.image.src);
    collectPaintImages(node.components.fills?.fills, sources);
    collectPaintImages(node.components.strokes?.strokes, sources);
  }

  return [...sources].map((src) => {
    const bytes = document.getImage(src);
    if (!bytes) throw new Error(`Workspace preview missing image "${src}".`);
    return { src, bytes };
  });
}

function collectPaintImages(
  paints: readonly { paint: { type: string; imageHash?: string } }[] | undefined,
  sources: Set<string>,
): void {
  for (const item of paints ?? []) {
    if (item.paint.type === 'image' && item.paint.imageHash) sources.add(item.paint.imageHash);
  }
}

async function collectFonts(
  document: PreviewResourceDocument,
  usedFonts: readonly UsedFont[],
  cachedFonts: readonly Pick<RegisteredFont, 'family' | 'weight' | 'italic' | 'buffer'>[],
  getFontLoader: () => PreviewFontLoader,
  registeredFonts: () => readonly Pick<RegisteredFont, 'family' | 'weight' | 'italic' | 'buffer'>[],
): Promise<readonly PreviewFontResource[]> {
  const cloneFonts = new Map<string, ReturnType<PreviewResourceDocument['getFonts']>[number]>();
  for (const font of document.getFonts()) {
    const key = fontTupleKey(font.family, font.weight, font.italic);
    const existing = cloneFonts.get(key);
    if (existing && !equalBytes(existing.bytes, font.bytes)) {
      throw new Error(`Workspace preview found conflicting font resources for "${font.family}" ${font.weight}${font.italic ? ' italic' : ''}.`);
    }
    cloneFonts.set(key, font);
  }
  const cachedFor = (fonts: readonly Pick<RegisteredFont, 'family' | 'weight' | 'italic' | 'buffer'>[], key: string) =>
    fonts.find((font) => fontTupleKey(font.family, font.weight, font.italic) === key);

  const resolved: PreviewFontResource[] = [];
  for (const font of usedFonts) {
    const key = fontTupleKey(font.family, font.weight, font.italic);
    const cloneFont = cloneFonts.get(key);
    if (cloneFont) {
      resolved.push({
        family: font.family,
        weight: font.weight,
        italic: font.italic,
        bytes: cloneFont.bytes,
      });
      continue;
    }
    let cached = cachedFor(cachedFonts, key);
    if (!cached) {
      try {
        await getFontLoader().ensureFontLoaded(font.family, font.weight, font.italic);
      } catch {
        // Preview text intentionally falls back to bundled faces when an optional
        // remote face is unavailable (including offline capture).
      }
      cached = cachedFor(registeredFonts(), key);
    }
    if (cached) {
      resolved.push({
        family: font.family,
        weight: font.weight,
        italic: font.italic,
        bytes: new Uint8Array(cached.buffer.slice(0)),
      });
    }
  }
  return resolved;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.byteLength === b.byteLength && a.every((value, index) => value === b[index]);
}
