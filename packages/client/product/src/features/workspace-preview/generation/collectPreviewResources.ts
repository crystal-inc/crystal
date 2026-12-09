import { decodeDataUrl } from '@repo/shared';
import { NATIVE_SCENE_RESOURCE_LIMITS } from '@repo/engine/serialization';
import { findDocumentFonts } from '@repo/workspace/resources';
import {
  fontTupleKey,
  nodeImageSources,
  scanDocFontUsages,
} from '@repo/engine/nodes';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import {
  createInstanceTreeWorkBudget,
  resolveEffectiveInstanceBody,
  resolveInstanceTreeResult,
  type SceneGraphLike,
} from '@repo/engine/scene';
import type { PreviewFontSource } from './previewFontSource';
import type {
  PreviewFontResource,
  PreviewImageResource,
  PreviewResources,
} from './types';

type PreviewResourceDocument = Pick<WorkspaceDoc, 'getFonts' | 'loadImage'> &
  Partial<Pick<WorkspaceDoc, 'componentIndex'>>;

interface PreviewResourcePage {
  readonly sceneGraph: Pick<SceneGraphLike, 'getAllNodes'>;
}

export interface CollectPreviewResourcesOptions {
  /**
   * What a missing image does. A file card refuses to render (`'throw'`); a
   * page preview renders without it and names it in `missingImages`
   * (`'report'`), so the picture is kept and marked incomplete.
   */
  readonly missingImages?: 'throw' | 'report';
}

/**
 * Read one page's resources from a document.
 *
 * Images are REQUIRED by default: a file card that silently substitutes a
 * missing bitmap misrepresents the document. Fonts are optional — render-core
 * falls back to a bundled face, which is a degraded but honest rendering.
 *
 * The document's own fonts win over anything resident: a document carries the
 * exact bytes its text was laid out with, and a same-tuple face registered by
 * the open editor is not guaranteed to be the same binary. The other faces come
 * from `fonts` — the editor's registry on the main thread, the faces the
 * editor answered with in a worker.
 */
export async function collectPreviewResources(
  document: PreviewResourceDocument,
  page: Pick<WorkspacePage, 'sceneGraph'> & Partial<Pick<WorkspacePage, 'id'>>,
  fonts: PreviewFontSource,
  options: CollectPreviewResourcesOptions = {},
): Promise<PreviewResources> {
  const resourcePage = occurrenceResourcePage(document, page);
  const { images, missingImages } = await collectImages(
    document,
    resourcePage,
    options.missingImages ?? 'throw',
  );
  return {
    images,
    ...(options.missingImages === 'report' ? { missingImages } : {}),
    fonts: await collectFonts(document, resourcePage, fonts),
  };
}

/** Resource enumeration includes each occurrence, whose font/image overrides may differ. */
function occurrenceResourcePage(
  document: PreviewResourceDocument,
  page: Pick<WorkspacePage, 'sceneGraph'> & Partial<Pick<WorkspacePage, 'id'>>,
): PreviewResourcePage {
  const instances = [...page.sceneGraph.getAllNodes().values()].filter(
    (node) => node.components.instance,
  );
  if (instances.length === 0) return page;
  if (!document.componentIndex || !page.id)
    throw new Error(
      'Workspace preview instances require their page and component context.',
    );
  const nodes = new Map(page.sceneGraph.getAllNodes());
  const workBudget = createInstanceTreeWorkBudget();
  for (const node of instances) {
    const result = resolveInstanceTreeResult({
      pageId: page.id,
      graph: page.sceneGraph,
      components: document.componentIndex,
      instanceId: node.id,
      workBudget,
    });
    if (result.status === 'rejected')
      throw new Error(
        'Workspace preview component resources exceeded the resolution budget.',
      );
    if (result.status !== 'resolved') continue;
    const { root, layers } = result.tree;
    nodes.set(
      node.id,
      resolveEffectiveInstanceBody(root.node, root.activeVariant),
    );
    for (const layer of layers)
      nodes.set(
        `occurrence:${node.id}:${layer.occurrenceKey}`,
        resolveEffectiveInstanceBody(layer.node, layer.activeVariant),
      );
  }
  return { sceneGraph: { getAllNodes: () => nodes } };
}

async function collectImages(
  document: PreviewResourceDocument,
  page: PreviewResourcePage,
  missing: 'throw' | 'report',
): Promise<{
  images: readonly PreviewImageResource[];
  missingImages: readonly string[];
}> {
  const sources = new Set<string>();
  for (const node of page.sceneGraph.getAllNodes().values()) {
    for (const src of nodeImageSources(node, { overrides: false }))
      sources.add(src);
  }

  // An image may live outside the document and have to be fetched.
  const read = await Promise.all(
    [...sources].map(async (src) => {
      const bytes = await readImage(document, src, missing);
      if (!bytes && missing === 'throw')
        throw new Error(`Workspace preview missing image "${src}".`);
      return { src, bytes };
    }),
  );
  const images: PreviewImageResource[] = [];
  const missingImages: string[] = [];
  for (const { src, bytes } of read) {
    if (bytes) images.push({ src, bytes });
    else missingImages.push(src);
  }
  return { images, missingImages };
}

async function readImage(
  document: PreviewResourceDocument,
  src: string,
  missing: 'throw' | 'report',
): Promise<Uint8Array | null> {
  if (missing === 'throw')
    return inlineImageBytes(src) ?? (await document.loadImage(src));
  try {
    return inlineImageBytes(src) ?? (await document.loadImage(src));
  } catch {
    // A page preview renders without an image it cannot read.
    return null;
  }
}

async function collectFonts(
  document: PreviewResourceDocument,
  page: PreviewResourcePage,
  fonts: PreviewFontSource,
): Promise<readonly PreviewFontResource[]> {
  const embedded = embeddedFontsByTuple(document);
  const used = scanDocFontUsages(page.sceneGraph);
  const sourceFaces = [...embedded.values()].flat();
  for (const font of used) {
    const key = fontTupleKey(font.family, font.weight, font.italic);
    if (embedded.has(key)) continue;
    const source = findDocumentFonts(
      sourceFaces,
      font.family,
      font.weight,
      font.italic,
    );
    if (source.length) embedded.set(key, [...source]);
  }
  const missing = used.filter(
    (font) =>
      !embedded.has(fontTupleKey(font.family, font.weight, font.italic)),
  );
  if (missing.length > 0) await fonts.ensureResident(missing);

  const resolved: PreviewFontResource[] = [];
  for (const font of used) {
    const key = fontTupleKey(font.family, font.weight, font.italic);
    const embeddedFont = embedded.get(key);
    if (embeddedFont) {
      for (const face of embeddedFont)
        resolved.push({
          family: font.family,
          weight: font.weight,
          italic: font.italic,
          bytes: face.bytes,
          ...(face.subsetTag === undefined
            ? {}
            : { subsetTag: face.subsetTag }),
          ...(face.isFallback ? { isFallback: true } : {}),
        });
      continue;
    }
    for (const face of fonts.findAll(font.family, font.weight, font.italic)) {
      resolved.push({
        family: font.family,
        weight: font.weight,
        italic: font.italic,
        bytes: face.bytes,
        ...(face.subsetTag === undefined ? {} : { subsetTag: face.subsetTag }),
      });
    }
  }
  const embeddedFallbacks = sourceFaces.filter((font) => font.isFallback);
  const fallbacks = [
    ...embeddedFallbacks,
    ...(fonts.findFallbacks?.() ?? []).filter(
      (font) =>
        !embeddedFallbacks.some(
          (stored) =>
            stored.family === font.family &&
            stored.weight === font.weight &&
            stored.italic === font.italic &&
            stored.subsetTag === font.subsetTag,
        ),
    ),
  ];
  for (const fallback of fallbacks) {
    let mergedIntoSelectedTuple = false;
    for (const [index, font] of resolved.entries()) {
      if (
        font.family !== fallback.family ||
        font.weight !== fallback.weight ||
        font.italic !== fallback.italic
      ) {
        continue;
      }
      resolved[index] = { ...font, isFallback: true };
      mergedIntoSelectedTuple = true;
    }
    if (!mergedIntoSelectedTuple) resolved.push(fallback);
  }
  return resolved;
}

function embeddedFontsByTuple(
  document: PreviewResourceDocument,
): Map<string, ReturnType<PreviewResourceDocument['getFonts']>[number][]> {
  const byTuple = new Map<
    string,
    ReturnType<PreviewResourceDocument['getFonts']>[number][]
  >();
  for (const font of document.getFonts()) {
    const key = fontTupleKey(font.family, font.weight, font.italic);
    const existing = byTuple.get(key);
    const sameSubset = existing?.find(
      (face) => face.subsetTag === font.subsetTag,
    );
    if (sameSubset && !equalBytes(sameSubset.bytes, font.bytes)) {
      throw new Error(
        `Workspace preview found conflicting font resources for "${font.family}" ${font.weight}${font.italic ? ' italic' : ''}.`,
      );
    }
    if (!sameSubset) byTuple.set(key, [...(existing ?? []), font]);
  }
  return byTuple;
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return (
    a.byteLength === b.byteLength &&
    a.every((value, index) => value === b[index])
  );
}

function inlineImageBytes(src: string): Uint8Array | null {
  if (!src.startsWith('data:')) return null;
  const comma = src.indexOf(','),
    cap = NATIVE_SCENE_RESOURCE_LIMITS.maxEntryBytes;
  const payloadLength = src.length - comma - 1;
  const base64 = comma >= 0 && /;base64$/i.test(src.slice(0, comma));
  const estimated = base64
    ? Math.floor((payloadLength * 3) / 4) -
      (src.endsWith('==') ? 2 : src.endsWith('=') ? 1 : 0)
    : 0;
  if (payloadLength > cap * 3 || estimated > cap)
    throw new Error(
      'Workspace preview inline image exceeds the image resource budget.',
    );
  const decoded = decodeDataUrl(src);
  if (!decoded.ok)
    throw new Error('Workspace preview inline image is malformed.');
  if (decoded.bytes.byteLength > cap)
    throw new Error(
      'Workspace preview inline image exceeds the image resource budget.',
    );
  return decoded.bytes;
}
