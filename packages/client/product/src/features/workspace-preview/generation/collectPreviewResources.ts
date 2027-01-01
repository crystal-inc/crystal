import { decodeDataUrl } from '@repo/shared';
import { NATIVE_SCENE_RESOURCE_LIMITS } from '@repo/engine/serialization';
import {
  findDocumentFallbackFonts,
  findDocumentFonts,
} from '@repo/workspace/resources';
import {
  fontTupleKey,
  nodeImageSources,
  scanDocFontUsages,
} from '@repo/engine/nodes';
import type {
  WorkspaceDoc,
  WorkspaceFontResource,
  WorkspacePage,
} from '@repo/workspace';
import {
  createPageInstanceTreeWorkBudget,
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

/**
 * Read one page's resources from a document.
 *
 * Images are required: a file card that silently substitutes a
 * missing bitmap misrepresents the document. Fonts are optional: render-core
 * falls back to a bundled face, which is a degraded but honest rendering.
 *
 * The document's own fonts win over anything resident: a document carries the
 * exact bytes its text was laid out with, and a same-tuple face registered by
 * the open editor is not guaranteed to be the same binary. The other faces come
 * from the supplied font source.
 */
export async function collectPreviewResources(
  document: PreviewResourceDocument,
  page: Pick<WorkspacePage, 'sceneGraph'> & Partial<Pick<WorkspacePage, 'id'>>,
  fonts: PreviewFontSource,
): Promise<PreviewResources> {
  const resourcePage = occurrenceResourcePage(document, page);
  return {
    images: await collectImages(document, resourcePage),
    fonts: await collectFonts(document, resourcePage, fonts),
  };
}

/** Resource enumeration includes each occurrence, whose font/image overrides may differ. */
function occurrenceResourcePage(
  document: PreviewResourceDocument,
  page: Pick<WorkspacePage, 'sceneGraph'> & Partial<Pick<WorkspacePage, 'id'>>,
): PreviewResourcePage {
  const pageNodes = page.sceneGraph.getAllNodes();
  const instances = [...pageNodes.values()].filter(
    (node) => node.components.instance,
  );
  if (instances.length === 0) return page;
  if (!document.componentIndex || !page.id)
    throw new Error(
      'Workspace preview instances require their page and component context.',
    );
  const nodes = new Map(pageNodes);
  const workBudget = createPageInstanceTreeWorkBudget(() => pageNodes.size);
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
): Promise<readonly PreviewImageResource[]> {
  const sources = new Set<string>();
  for (const node of page.sceneGraph.getAllNodes().values()) {
    for (const src of nodeImageSources(node, { overrides: false }))
      sources.add(src);
  }

  // An image may live outside the document and have to be fetched.
  return Promise.all(
    [...sources].map(async (src) => {
      const bytes = inlineImageBytes(src) ?? (await document.loadImage(src));
      if (!bytes) throw new Error(`Workspace preview missing image "${src}".`);
      return { src, bytes };
    }),
  );
}

/**
 * The faces a page's text draws with. A stored face is chosen by the same rule
 * the canvas draws by (`findDocumentFonts`): a face stored under a weight its
 * bytes are not is passed over, and of two binaries for one subset of a tuple
 * one is picked by its documented precedence, so a thumbnail never differs
 * from the canvas or fails over the document's resources.
 */
async function collectFonts(
  document: PreviewResourceDocument,
  page: PreviewResourcePage,
  fonts: PreviewFontSource,
): Promise<readonly PreviewFontResource[]> {
  const stored = document.getFonts();
  const used = scanDocFontUsages(page.sceneGraph);
  const embedded = new Map<string, readonly WorkspaceFontResource[]>();
  for (const font of used) {
    const faces = findDocumentFonts(
      stored,
      font.family,
      font.weight,
      font.italic,
    );
    if (faces.length)
      embedded.set(fontTupleKey(font.family, font.weight, font.italic), faces);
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
  const embeddedFallbacks = findDocumentFallbackFonts(stored);
  const fallbacks = [
    ...embeddedFallbacks,
    ...(fonts.findFallbacks?.() ?? []).filter(
      (font) =>
        !embeddedFallbacks.some(
          (saved) =>
            saved.family === font.family &&
            saved.weight === font.weight &&
            saved.italic === font.italic &&
            saved.subsetTag === font.subsetTag,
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
