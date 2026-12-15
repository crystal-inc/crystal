import {
  createCacheScope,
  devTrace,
  inspectFontFace,
  sha256,
  type FontFaceFacts,
} from '@repo/shared';
import {
  nodeSurfaceImageUses,
  type ImageBodyUse,
  scanTextNodeFontUsages,
  type UsedFontUsage,
  type BaseNode,
  type NodeComponents,
} from '@repo/engine/nodes';
import type { SceneGraph } from '@repo/engine/scene';
import type {
  WorkspaceDoc,
  WorkspaceFontResource,
  WorkspaceStoredFontResource,
} from '@repo/workspace';
import {
  selectDocumentFallbackFonts,
  selectDocumentFonts,
} from '@repo/workspace/resources';
import { getAllRegistered, registerFont } from '@repo/renderer';
import { bootstrapBundledFonts } from '@/features/editor/core/fonts/bootstrapBundledFonts';
import { getSharedFontLoader } from '@/features/editor/core/fonts/bootstrapWebFonts';
import { documentFontRegistrationOptions } from '@/features/editor/core/fonts/findDocumentFont';
import type { LocalImageStore } from './localImageStore';
export interface LocalFontSource extends Omit<WorkspaceFontResource, 'id'> {
  readonly hash: string;
  readonly variable?: boolean;
}
/**
 * What a load attempt established. `unknown-family` is permanent: the font
 * catalog has no such family, so nothing can ever be fetched for it. A
 * catalog family that fails to load (offline, a failed fetch) rejects instead.
 */
export type LocalFontLoadOutcome = 'loaded' | 'unknown-family';
interface FontPorts {
  initialize?(): Promise<void>;
  current(): readonly LocalFontSource[];
  load(usage: UsedFontUsage): Promise<LocalFontLoadOutcome>;
  restore(resource: WorkspaceFontResource): Promise<void>;
}
const defaultFonts: FontPorts = {
  initialize: bootstrapBundledFonts,
  current: () =>
    getAllRegistered().map((font) => ({
      family: font.family,
      weight: font.weight,
      italic: font.italic,
      hash: font.hash,
      bytes: new Uint8Array(font.buffer),
      subsetTag: font.subsetTag,
      unicodeRanges: font.unicodeRanges,
      axes: font.defaultAxes,
      bundled: font.bundled,
      isFallback: font.isFallback,
      variable: Object.hasOwn(font.face.getAxisInfos(), 'wght'),
    })),
  async load(usage) {
    const loader = getSharedFontLoader();
    if (!loader.knowsFamily(usage.family)) return 'unknown-family';
    if (
      !getAllRegistered().some(
        (font) =>
          font.family === usage.family &&
          font.weight === usage.weight &&
          font.italic === usage.italic,
      )
    )
      await loader.ensureFontLoaded(usage.family, usage.weight, usage.italic);
    await Promise.all(
      usage.codepoints.map((codepoint) =>
        loader.ensureSubsetForCodepoint(
          usage.family,
          usage.weight,
          usage.italic,
          codepoint,
        ),
      ),
    );
    return 'loaded';
  },
  async restore(resource) {
    await registerFont(
      resource.family,
      resource.bytes.slice().buffer,
      documentFontRegistrationOptions(resource),
    );
  },
};
export class LocalResourceUnavailableError extends Error {
  readonly code = 'LOCAL_RESOURCE_UNAVAILABLE';
}

const imageComponents = new Set<keyof NodeComponents>([
  'image',
  'fills',
  'strokes',
]);
interface DirtyResources {
  text: boolean;
  image: boolean;
  previousImages?: ReadonlyMap<string, ImageBodyUse>;
}
/** Incremental resource admission for one exact native document. Pending nodes are canonical unfinished work. */
export function createLocalResourceOwner(
  doc: WorkspaceDoc,
  fonts: FontPorts = defaultFonts,
  options: { prepareExisting?: boolean; images?: LocalImageStore } = {},
) {
  const pages = new Map<
    string,
    {
      graph: SceneGraph;
      stop(): void;
      dirty: Map<string, DirtyResources>;
    }
  >();
  // Derived font-registration proofs. Validity: exact canonical metadata object and live face hashes; capacity 256; owner disposal clears it.
  const scope = createCacheScope();
  const restored = scope.boundedMap<
    Readonly<WorkspaceStoredFontResource>,
    readonly string[]
  >(256);
  // What each stored face's bytes say (variable axis, weight class). Validity:
  // the exact canonical metadata object, whose body is immutable; capacity 256;
  // owner disposal clears it. Bytes are read only for the used family's faces.
  const facts = scope.boundedMap<
    Readonly<WorkspaceStoredFontResource>,
    FontFaceFacts | null
  >(256);
  const factsOf = (metadata: Readonly<WorkspaceStoredFontResource>) => {
    if (facts.has(metadata)) return facts.get(metadata)!;
    // A missing body is not cached: `restore` reports it as unavailable.
    const body = doc.getFont(metadata.id);
    if (!body) return null;
    const read = inspectFontFace(body.bytes);
    facts.set(metadata, read);
    return read;
  };
  let disposed = false,
    initialized = false;
  let preparing: Promise<void> | null = null;
  let initialAttach = true;
  const attach = () => {
    const current = new Set(doc.getPages().map((page) => page.id));
    for (const [id, page] of pages)
      if (!current.has(id)) {
        page.stop();
        pages.delete(id);
      }
    for (const descriptor of doc.getPages()) {
      if (pages.has(descriptor.id)) continue;
      const graph = descriptor.sceneGraph,
        reader = graph.createChangeReader(imageComponents);
      const dirty = new Map<string, DirtyResources>();
      // Ordinary reopen reuses main's lazy font/image bootstrap. Imports and
      // newly added populated pages must prove every resource before publication.
      if (!initialAttach || options.prepareExisting)
        for (const id of graph.getAllNodes().keys())
          dirty.set(id, { text: true, image: true });
      const stop = graph.subscribeAll(() => {
        for (const [id, change] of reader.read()) {
          const text = !change.touched || change.touched.has('text'),
            image =
              !change.touched ||
              change.touched.has('image') ||
              change.touched.has('fills') ||
              change.touched.has('strokes');
          if (!text && !image) continue;
          const previous = dirty.get(id);
          dirty.set(id, {
            text: text || !!previous?.text,
            image: image || !!previous?.image,
            previousImages: previous?.image
              ? previous.previousImages
              : image && change.previous
                ? nodeSurfaceImageUses(change.previous)
                : undefined,
          });
        }
      });
      pages.set(descriptor.id, {
        graph,
        dirty,
        stop: () => {
          stop();
          reader.dispose();
        },
      });
    }
    initialAttach = false;
  };
  const stopPages = doc.subscribePages(attach);
  attach();
  const pending = () =>
    preparing !== null ||
    !!options.images?.pending() ||
    [...pages.values()].some((page) => page.dirty.size > 0);
  const match = (
    font: { family: string; weight: number; italic: boolean },
    usage: UsedFontUsage,
  ) =>
    font.family === usage.family &&
    font.weight === usage.weight &&
    font.italic === usage.italic;
  const restore = async (
    metadata: Readonly<WorkspaceStoredFontResource>,
    weight = metadata.weight,
  ) => {
    const cached = restored.get(metadata),
      current = fonts.current();
    if (
      weight === metadata.weight &&
      cached?.length &&
      cached.every((hash) => current.some((font) => font.hash === hash))
    )
      return;
    const body = doc.getFont(metadata.id);
    if (!body)
      throw new LocalResourceUnavailableError(
        `The required font “${metadata.family}” is missing from this file.`,
      );
    const token = scope.capture();
    await fonts.restore(
      weight === metadata.weight
        ? body
        : { ...body, weight, axes: { ...body.axes, wght: weight } },
    );
    if (!scope.isCurrent(token))
      throw new DOMException('Resource owner retired', 'AbortError');
    if (weight === metadata.weight)
      restored.set(
        metadata,
        fonts
          .current()
          .filter(
            (font) =>
              font.family === metadata.family &&
              font.weight === weight &&
              font.italic === metadata.italic &&
              font.subsetTag === metadata.subsetTag,
          )
          .map((font) => font.hash),
      );
  };
  const prepareFont = async (usage: UsedFontUsage) => {
    if (!initialized) {
      await fonts.initialize?.();
      initialized = true;
    }
    const metadata = doc.getFontMetadata();
    // Only a face whose bytes draw this weight: the one stored at it (unless
    // its bytes are another weight), else a variable face reused at it.
    const selected = selectDocumentFonts(
      metadata,
      usage.family,
      usage.weight,
      usage.italic,
      factsOf,
    );
    const exact = selected.filter((font) => font.weight === usage.weight);
    for (const stored of [
      ...exact,
      // Saved fallbacks by the same rule: one face per subset of each tuple.
      ...selectDocumentFallbackFonts(metadata, factsOf).filter(
        (font) => !exact.includes(font),
      ),
    ])
      await restore(stored);
    if (!exact.length)
      for (const variable of selected) await restore(variable, usage.weight);
    const covers = (codepoint: number) =>
      exact.some(
        (font) =>
          !font.unicodeRanges ||
          font.unicodeRanges.some(
            ([from, to]) => codepoint >= from && codepoint <= to,
          ),
      );
    let outcome: LocalFontLoadOutcome | 'unavailable' = 'loaded';
    if (
      !exact.length ||
      usage.codepoints.some((codepoint) => !covers(codepoint))
    ) {
      try {
        outcome = await fonts.load(usage);
      } catch (error) {
        if (disposed) throw error;
        outcome = 'unavailable';
      }
    }
    const current = fonts.current(),
      used = current.filter((font) => match(font, usage));
    // A font this device cannot get right now (a family the catalog does
    // not know, or one that cannot be fetched (offline)) is not a storage
    // failure. The text keeps its family and the renderer draws the fallback
    // face, so the usage finishes degraded and editing and saving go on; the
    // faces are stored the next time this text changes with them available.
    if (!used.length) {
      devTrace('workspace.local-font-unavailable', () => ({
        family: usage.family,
        weight: usage.weight,
        italic: usage.italic,
        outcome,
      }));
      return;
    }
    const resources: WorkspaceFontResource[] = [];
    for (const source of [
      ...used,
      ...current.filter((font) => font.isFallback && !used.includes(font)),
    ]) {
      const id = `native-font:${sha256(JSON.stringify([source.family, source.weight, source.italic, source.subsetTag ?? null, source.hash]))}`;
      if (doc.hasFontResource(id)) continue;
      if (
        metadata.some(
          (item) =>
            restored.get(item)?.includes(source.hash) &&
            item.family === source.family &&
            item.weight === source.weight &&
            item.italic === source.italic,
        )
      )
        continue;
      resources.push({
        id,
        family: source.family,
        weight: source.weight,
        italic: source.italic,
        bytes: source.bytes,
        ...(source.subsetTag === undefined
          ? {}
          : { subsetTag: source.subsetTag }),
        ...(source.unicodeRanges === undefined
          ? {}
          : { unicodeRanges: source.unicodeRanges }),
        ...(source.axes === undefined ? {} : { axes: source.axes }),
        ...(source.bundled === undefined ? {} : { bundled: source.bundled }),
        ...(source.isFallback === undefined
          ? {}
          : { isFallback: source.isFallback }),
      });
    }
    if (disposed)
      throw new DOMException('Resource owner retired', 'AbortError');
    if (resources.length) {
      if (doc.hasActiveAtomicScope())
        doc.stageBinaryResourcesForAtomic({ fonts: resources, images: [] });
      else for (const font of resources) doc.addFont(font);
    }
  };
  const checkImages = async (
    node: BaseNode,
    previous?: ReadonlyMap<string, ImageBodyUse>,
  ) => {
    const uses = nodeSurfaceImageUses(node);
    if (!uses) return;
    for (const [id, use] of uses) {
      if (id.startsWith('data:') || previous?.get(id) === use) continue;
      if (
        !(await doc.loadImage(id)) &&
        !doc.isImportedImagePlaceholder(id, use)
      ) {
        throw new LocalResourceUnavailableError(
          'A required image is missing from this local file. Restore a recovery copy or import the original image again.',
        );
      }
    }
  };
  return {
    pending,
    /** Deliberate import/recovery audit, never part of an ordinary reopen. */
    auditExisting() {
      attach();
      for (const page of pages.values())
        for (const id of page.graph.getAllNodes().keys())
          page.dirty.set(id, { text: true, image: true });
    },
    async prepare(_mode: 'atomic' | 'direct') {
      if (preparing) return preparing;
      const run = async () => {
        if (disposed)
          throw new DOMException('Resource owner retired', 'AbortError');
        await options.images?.flush();
        for (const page of pages.values()) {
          for (const [id, kinds] of [...page.dirty]) {
            const node = page.graph.getNode(id);
            if (!node) {
              page.dirty.delete(id);
              continue;
            }
            if (kinds.image) await checkImages(node, kinds.previousImages);
            if (kinds.text)
              for (const usage of scanTextNodeFontUsages(node))
                await prepareFont(usage);
            // A newer change must remain pending even when it arrived during a font fetch.
            if (page.dirty.get(id) === kinds) page.dirty.delete(id);
          }
        }
        if (disposed)
          throw new DOMException('Resource owner retired', 'AbortError');
        await options.images?.flush();
      };
      const work = run();
      preparing = work;
      try {
        await work;
      } finally {
        if (preparing === work) preparing = null;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopPages();
      for (const page of pages.values()) page.stop();
      pages.clear();
      scope.dispose();
    },
  };
}
