import {
  fontTupleKey,
  scanTextNodeFonts,
  type BaseNode,
  nodeImageKeys,
} from '@repo/engine/nodes';
import {
  getAllRegistered,
  registerFont,
  type ClipboardHandler,
  type CanvasStateProvider,
  type RegisterFontOptions,
  type RegisteredFont,
} from '@repo/renderer';
import {
  loadWorkspaceImage,
  type WorkspaceDoc,
  type WorkspaceBinaryResourceBundle,
} from '@repo/workspace';
import type { TextLayoutMetricsProvider } from '@repo/renderer/geometry-projection';
import { findScenePage } from '../engine/scenePage';
import { materializeClipboardComponents } from './materializeClipboardComponents';
import { materializeClipboardImages } from './materializeClipboardImages';
type ClipboardTransferPort = NonNullable<
  NonNullable<
    ConstructorParameters<typeof ClipboardHandler>[0]
  >['clipboardTransfer']
>;
type ClipboardItems = Parameters<ClipboardTransferPort['capture']>[1];

interface CapturedFont {
  readonly resource: WorkspaceBinaryResourceBundle['fonts'][number];
  readonly documentResourceId?: string;
  readonly options: RegisterFontOptions;
  readonly unicodeRanges: RegisteredFont['unicodeRanges'];
}

/** One process clipboard; each engine contributes only its bound document port. */
export function createWorkspaceClipboardTransfer(
  getDocument: () => WorkspaceDoc | null | undefined,
  getTextLayoutMetrics?: () => TextLayoutMetricsProvider | null,
): ClipboardTransferPort {
  const documentFor = (state: CanvasStateProvider): WorkspaceDoc => {
    const doc = getDocument();
    if (!doc || !findScenePage(doc, state.getGraph()))
      throw new Error('Clipboard requires its bound workspace document');
    return doc;
  };
  return {
    capture(state, items, sourceNodeIds) {
      const doc = documentFor(state);
      const page = findScenePage(doc, state.getGraph())!;
      let literalFailure: unknown;
      let literals = items;
      try {
        literals = materializeClipboardComponents(
          doc,
          page.id,
          state,
          items,
          sourceNodeIds,
          getTextLayoutMetrics?.(),
        );
      } catch (error) {
        literalFailure = error;
      }
      const nodes = [...items, ...literals].flatMap((item) =>
        item.kind === 'subtree' ? item.nodes : [],
      );
      const resources = captureResources(doc, nodes);
      return new WorkspaceClipboardSnapshot(
        doc.id,
        items,
        literals,
        literalFailure,
        resources,
      );
    },
    async preparePaste(state, captured) {
      if (!(captured instanceof WorkspaceClipboardSnapshot))
        throw new Error('Unsupported clipboard snapshot');
      const doc = documentFor(state);
      await captured.loadStoredImages();
      const { items, resources } = captured.prepareFor(doc.id);
      captured.missingResources(doc, resources);
      // Foreign imports restore captured bodies. Authored paste follows current
      // resources in its bound workspace, including later logical font updates.
      const preparedFonts = captured.fontsFor(doc);
      for (const font of preparedFonts) {
        const { family, bytes } = font.resource;
        await registerFont(family, new Uint8Array(bytes).buffer, {
          ...font.options,
          ...(captured.isForeign(doc) ? { preserveLiveConsumers: true } : {}),
        });
      }
      return {
        items,
        stageResources: () => {
          // Preparation can await fonts; another action can change the registry
          // before commit. Validate inside the actual target atomic too.
          const missing = captured.missingResources(
            doc,
            captured.isForeign(doc)
              ? resources
              : {
                  ...resources,
                  fonts: captured.fontsFor(doc).map((font) => font.resource),
                },
          );
          if (captured.isForeign(doc) && preparedFonts.length > 0) {
            const registered = getAllRegistered();
            for (const font of preparedFonts) {
              const { family, weight, italic, bytes } = font.resource;
              const slot = registered.filter(
                (entry) =>
                  entry.family === family &&
                  entry.weight === weight &&
                  entry.italic === italic &&
                  entry.subsetTag === font.options.subsetTag,
              );
              const entry = slot[0];
              if (
                slot.length !== 1 ||
                !entry ||
                fontRegistrationKey(capturedFontOptions(entry)) !==
                  fontRegistrationKey(font.options) ||
                !equalBytes(bytes, new Uint8Array(entry.buffer))
              )
                throw new Error(
                  `Prepared font slot '${family}' changed before paste`,
                );
            }
          }
          if (missing.images.length > 0 || missing.fonts.length > 0)
            doc.stageBinaryResourcesForAtomic(missing);
        },
      };
    },
  };
}

class WorkspaceClipboardSnapshot {
  private readonly workspaceId: string;
  private readonly authored: ClipboardItems;
  private readonly literals: ClipboardItems;
  private readonly literalFailure: unknown;
  private readonly resources: ReturnType<typeof captureResources>;
  constructor(
    workspaceId: string,
    authored: ClipboardItems,
    literals: ClipboardItems,
    literalFailure: unknown,
    resources: ReturnType<typeof captureResources>,
  ) {
    this.workspaceId = workspaceId;
    this.authored = authored;
    this.literals = literals;
    this.literalFailure = literalFailure;
    this.resources = resources;
  }
  /**
   * Images the copy could not read synchronously live outside the source
   * document; fetch them from its image store before they are needed.
   */
  async loadStoredImages(): Promise<void> {
    const { missingImages } = this.resources;
    if (missingImages.length === 0) return;
    const loaded = await Promise.all(
      missingImages.map(async (id) => ({
        id,
        bytes: await loadWorkspaceImage(this.workspaceId, id),
      })),
    );
    for (const { id, bytes } of loaded) {
      if (!bytes) continue;
      this.resources.images.push({ id, bytes });
      missingImages.splice(missingImages.indexOf(id), 1);
    }
  }
  isForeign(doc: WorkspaceDoc): boolean {
    return doc.id !== this.workspaceId;
  }
  get fonts(): readonly CapturedFont[] {
    return this.resources.fonts;
  }
  fontsFor(doc: WorkspaceDoc): readonly CapturedFont[] {
    if (doc.id !== this.workspaceId) return this.fonts;
    const registered = this.fonts.length > 0 ? getAllRegistered() : [];
    return this.fonts.flatMap((font) => {
      const current =
        font.documentResourceId !== undefined
          ? doc.getFont(font.documentResourceId)
          : null;
      if (current)
        return [
          equalFonts(current, font.resource)
            ? font
            : captureFontResource(current, registered),
        ];
      // Runtime-only faces have no Doc ID. Authored paste follows their current
      // physical slot, including a later body/metadata replacement.
      const { family, weight, italic } = font.resource;
      const available = registered.some(
        (entry) =>
          entry.family === family &&
          entry.weight === weight &&
          entry.italic === italic &&
          entry.subsetTag === font.options.subsetTag,
      );
      return available ? [] : [font];
    });
  }
  get bundle(): WorkspaceBinaryResourceBundle {
    return {
      fonts: this.fonts.map(({ resource }) => resource),
      images: this.resources.images,
    };
  }
  itemsFor(targetWorkspaceId: string): ClipboardItems {
    if (this.workspaceId === targetWorkspaceId) return this.authored;
    if (this.literalFailure) throw this.literalFailure;
    if (this.resources.missingImages.length > 0)
      throw new Error(
        `Copied image resource is unavailable: ${this.resources.missingImages.join(', ')}`,
      );
    return this.literals;
  }
  prepareFor(targetWorkspaceId: string): {
    items: ClipboardItems;
    resources: WorkspaceBinaryResourceBundle;
  } {
    const items = this.itemsFor(targetWorkspaceId);
    const resources = this.bundle;
    if (targetWorkspaceId === this.workspaceId) return { items, resources };
    // The immutable inline URL already owns its bytes after source close. Decode
    // only for an actual cross-workspace paste, avoiding extra retained bodies on copy.
    const nodes = items.flatMap((item) =>
      item.kind === 'subtree' ? item.nodes : [],
    );
    const inline = materializeClipboardImages(nodes);
    const rewritten = new Map(inline.nodes.map((node) => [node.id, node]));
    const images = new Map(resources.images.map((image) => [image.id, image]));
    for (const image of inline.images) {
      const existing = images.get(image.id);
      if (existing && !equalBytes(existing.bytes, image.bytes)) {
        throw new Error(`Conflicting copied image resource '${image.id}'`);
      }
      if (!existing) images.set(image.id, image);
    }
    return {
      items: items.map((item) =>
        item.kind === 'subtree'
          ? {
              ...item,
              nodes: item.nodes.map((node) => rewritten.get(node.id)!),
            }
          : item,
      ),
      resources: { fonts: resources.fonts, images: [...images.values()] },
    };
  }
  missingResources(
    doc: WorkspaceDoc,
    resources: WorkspaceBinaryResourceBundle,
  ): WorkspaceBinaryResourceBundle {
    const images = new Map<
      string,
      WorkspaceBinaryResourceBundle['images'][number]
    >();
    const fonts = new Map<
      string,
      WorkspaceBinaryResourceBundle['fonts'][number]
    >();
    for (const image of resources.images) {
      const incoming = images.get(image.id);
      if (incoming && !equalBytes(incoming.bytes, image.bytes))
        throw new Error(`Conflicting copied image resource '${image.id}'`);
      images.set(image.id, image);
    }
    for (const font of resources.fonts) {
      const incoming = fonts.get(font.id);
      if (incoming && !equalFonts(incoming, font))
        throw new Error(`Conflicting copied font resource '${font.id}'`);
      fonts.set(font.id, font);
    }
    // Authored same-workspace refs follow existing current resources. Foreign
    // imports must match captured bytes. Never re-encode an already stored body.
    const authored = doc.id === this.workspaceId;
    const missingImages = [...images.values()].filter((image) => {
      const existing = doc.getImage(image.id);
      if (existing && !authored && !equalBytes(existing, image.bytes))
        throw new Error(`Conflicting image resource '${image.id}'`);
      // Bytes moved out of the document are referenced even when not in memory.
      return !existing && !doc.hasImage(image.id);
    });
    // Resource IDs are independent of the global canonical font tuple. Reject
    // target-owned bodies that would otherwise share a tuple with imported bytes.
    if (!authored && fonts.size > 0) {
      const slots = new Map<string, CapturedFont>();
      for (const captured of this.fonts) {
        if (!fonts.has(captured.resource.id)) continue;
        const { resource: font, options } = captured;
        const slot = JSON.stringify([
          fontTupleKey(font.family, font.weight, font.italic),
          options.subsetTag,
        ]);
        const existing = slots.get(slot);
        if (existing && !equalFonts(existing.resource, font))
          throw new Error(`Conflicting copied font slot '${font.family}'`);
        slots.set(slot, captured);
      }
      const registered = getAllRegistered();
      for (const existing of doc.getFonts()) {
        const tuple = fontTupleKey(
          existing.family,
          existing.weight,
          existing.italic,
        );
        for (const font of fonts.values()) {
          if (
            fontTupleKey(font.family, font.weight, font.italic) === tuple &&
            !equalFonts(existing, font) &&
            !this.isDisjointFromTarget(font, existing, registered)
          )
            throw new Error(`Conflicting target font tuple '${font.family}'`);
        }
      }
    }
    const missingFonts = [...fonts.values()].filter((font) => {
      const existing = doc.getFont(font.id);
      if (existing && !authored && !equalFonts(existing, font))
        throw new Error(`Conflicting font resource '${font.id}'`);
      return !existing;
    });
    return { images: missingImages, fonts: missingFonts };
  }
  private isDisjointFromTarget(
    incoming: WorkspaceBinaryResourceBundle['fonts'][number],
    existing: WorkspaceBinaryResourceBundle['fonts'][number],
    registered: readonly RegisteredFont[],
  ): boolean {
    const captured = this.fonts.filter(
      (font) => font.resource.id === incoming.id,
    );
    const matches = registered.filter(
      (font) =>
        fontTupleKey(font.family, font.weight, font.italic) ===
          fontTupleKey(existing.family, existing.weight, existing.italic) &&
        equalBytes(existing.bytes, new Uint8Array(font.buffer)),
    );
    // Document resources do not store subset metadata. Only current exact-body
    // registrations can prove disjoint target coverage; unknown/full coverage refuses.
    return (
      captured.length > 0 &&
      matches.length > 0 &&
      captured.every((candidate) =>
        matches.every(
          (target) =>
            candidate.options.subsetTag !== target.subsetTag &&
            disjointRanges(candidate.unicodeRanges, target.unicodeRanges),
        ),
      )
    );
  }
}

/**
 * Source id of content that never lived in a workspace. Workspace ids carry no
 * scheme, so this can never equal a paste target: the snapshot is always foreign.
 */
const FOREIGN_SOURCE = 'foreign:browser-capture';

/**
 * A copy that never lived in a workspace (a browser capture): it always pastes
 * as foreign literals, staging its own image bytes and restoring its own fonts.
 */
export function createForeignClipboardSnapshot(
  items: ClipboardItems,
  resources: {
    readonly images: readonly WorkspaceBinaryResourceBundle['images'][number][];
    readonly fonts: readonly WorkspaceBinaryResourceBundle['fonts'][number][];
  },
): unknown {
  return new WorkspaceClipboardSnapshot(
    FOREIGN_SOURCE,
    items,
    items,
    undefined,
    {
      images: [...resources.images],
      fonts: resources.fonts.map((resource) => ({
        resource,
        options: { weight: resource.weight, italic: resource.italic },
        unicodeRanges: undefined,
      })),
      missingImages: [],
    },
  );
}

function captureResources(doc: WorkspaceDoc, nodes: readonly BaseNode[]) {
  const imageIds = new Set<string>();
  const fontTuples = new Set<string>();
  for (const node of nodes) {
    for (const key of nodeImageKeys(node)) imageIds.add(key);
    for (const font of scanTextNodeFonts(node))
      fontTuples.add(fontTupleKey(font.family, font.weight, font.italic));
  }
  const missingImages: string[] = [];
  const images = [...imageIds].flatMap((id) => {
    const bytes = doc.getImage(id);
    if (!bytes) {
      missingImages.push(id);
      return [];
    }
    return [{ id, bytes }];
  });
  const registeredFonts = fontTuples.size === 0 ? [] : getAllRegistered();
  const fonts: CapturedFont[] =
    fontTuples.size === 0
      ? []
      : doc
          .getFonts()
          .filter((font) =>
            fontTuples.has(fontTupleKey(font.family, font.weight, font.italic)),
          )
          .map((resource) => captureFontResource(resource, registeredFonts));
  if (fontTuples.size > 0)
    for (const font of registeredFonts) {
      const tuple = fontTupleKey(font.family, font.weight, font.italic);
      if (!fontTuples.has(tuple) && !font.isFallback) continue;
      const options = capturedFontOptions(font);
      // A stored canonical face does not represent another runtime subset.
      // Reuse an owned identical body/ID, but retain each physical registration.
      const owned = fonts.find(
        ({ resource }) =>
          fontTupleKey(resource.family, resource.weight, resource.italic) ===
            tuple && equalBytes(resource.bytes, new Uint8Array(font.buffer)),
      );
      if (
        fonts.some(
          (captured) =>
            captured.resource === owned?.resource &&
            fontRegistrationKey(captured.options) ===
              fontRegistrationKey(options),
        )
      )
        continue;
      fonts.push({
        resource: owned?.resource ?? {
          id: `clipboard-font:${font.hash}:${tuple}`,
          family: font.family,
          weight: font.weight,
          italic: font.italic,
          bytes: new Uint8Array(font.buffer.slice(0)),
        },
        options,
        unicodeRanges: cloneRanges(font.unicodeRanges),
      });
    }
  return { images, fonts, missingImages };
}

function capturedFontOptions(font: RegisteredFont): RegisterFontOptions {
  return {
    weight: font.weight,
    italic: font.italic,
    subsetTag: font.subsetTag,
    unicodeRange: font.unicodeRanges
      ?.map(([start, end]) => `U+${start.toString(16)}-${end.toString(16)}`)
      .join(', '),
    axes: font.defaultAxes ? { ...font.defaultAxes } : undefined,
    isFallback: font.isFallback,
    bundled: font.bundled,
  };
}

function fontRegistrationKey(options: RegisterFontOptions): string {
  return JSON.stringify([
    options.subsetTag,
    options.unicodeRange,
    Boolean(options.isFallback),
    Boolean(options.bundled),
    Object.entries(options.axes ?? {}).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function equalFonts(
  a: WorkspaceBinaryResourceBundle['fonts'][number],
  b: WorkspaceBinaryResourceBundle['fonts'][number],
): boolean {
  return (
    a.family === b.family &&
    a.weight === b.weight &&
    a.italic === b.italic &&
    equalBytes(a.bytes, b.bytes)
  );
}

function captureFontResource(
  resource: WorkspaceBinaryResourceBundle['fonts'][number],
  registeredFonts: readonly RegisteredFont[],
): CapturedFont {
  const registered = registeredFonts.find(
    (font) =>
      font.family === resource.family &&
      font.weight === resource.weight &&
      font.italic === resource.italic &&
      equalBytes(resource.bytes, new Uint8Array(font.buffer)),
  );
  return {
    resource,
    documentResourceId: resource.id,
    options: registered
      ? capturedFontOptions(registered)
      : { weight: resource.weight, italic: resource.italic },
    unicodeRanges: cloneRanges(registered?.unicodeRanges),
  };
}

function cloneRanges(
  ranges: RegisteredFont['unicodeRanges'],
): RegisteredFont['unicodeRanges'] {
  return ranges?.map(([start, end]) => [start, end] as const);
}

function disjointRanges(
  a: RegisteredFont['unicodeRanges'],
  b: RegisteredFont['unicodeRanges'],
): boolean {
  return (
    a !== undefined &&
    b !== undefined &&
    a.length > 0 &&
    b.length > 0 &&
    a.every(([a0, a1]) => b.every(([b0, b1]) => a1 < b0 || b1 < a0))
  );
}
