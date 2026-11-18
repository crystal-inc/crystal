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
  workspaceRefKey,
  type WorkspaceDoc,
  type WorkspaceBinaryResourceBundle,
} from '@repo/workspace';
import {
  getWorkspaceDocumentRef,
  getWorkspaceDocumentImageReader,
} from '@/features/workspace-runtime/workspaceDocumentReferences';
import type { TextLayoutMetricsProvider } from '@repo/renderer/geometry-projection';
import { findScenePage } from '../engine/scenePage';
import { materializeClipboardComponents } from './materializeClipboardComponents';
import {
  freezeClipboardSource,
  frozenClipboardWorkspace,
  frozenComponentNodes,
} from './frozenClipboardSource';
import { materializeClipboardImages } from './materializeClipboardImages';
import { materializeClipboardPrograms } from './materializeClipboardPrograms';
import { programSourceHash, referencedProgramIds } from '@repo/engine/programs';
import { NATIVE_SCENE_RESOURCE_LIMITS } from '@repo/engine/serialization';
import type { ProgramDefinition } from '@repo/paint';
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

function clipboardWorkspaceKey(doc: WorkspaceDoc): string {
  const ref = getWorkspaceDocumentRef(doc);
  return ref
    ? workspaceRefKey(ref)
    : JSON.stringify(['legacy-workspace', doc.id]);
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
      const pageId = findScenePage(doc, state.getGraph())!.id;
      const nodes = subtreeNodes(items);
      // A clipboard snapshot must not pin the source's entire scene graph.
      // Closed sources use their captured origin's authorized read lease.
      const source = new WeakRef(doc);
      const reader = getWorkspaceDocumentImageReader(doc);
      const loadImage = async (key: string): Promise<Uint8Array | null> => {
        const current = source.deref();
        if (current && !current.ydoc.isDestroyed) {
          try {
            return await current.loadImage(key);
          } catch (error) {
            if (
              !reader ||
              (!current.ydoc.isDestroyed &&
                !(error instanceof DOMException && error.name === 'AbortError'))
            )
              throw error;
          }
        }
        return reader ? reader(key) : null;
      };
      // The form another file receives (every instance frozen into its own
      // local component) costs work per copied instance, and only a paste into
      // ANOTHER file reads it. The copy freezes only what that form is derived
      // from — the component sets and Tokens it uses — and derives it there.
      const metrics = getTextLayoutMetrics?.() ?? null;
      const frozen = freezeClipboardSource(
        doc,
        pageId,
        state.getGraph(),
        items,
        sourceNodeIds,
      );
      const definitionNodes = frozenComponentNodes(frozen);
      const resources = captureResources(doc, [...nodes, ...definitionNodes]);
      const programs = capturePrograms(doc, [...nodes, ...definitionNodes]);
      const prepareForeignForm = async (): Promise<ClipboardItems> => {
        const source = await frozenClipboardWorkspace(frozen, items);
        try {
          return materializeClipboardComponents(
            source.doc,
            source.pageId,
            source.graph,
            items,
            new Map(subtreeNodes(items).map((node) => [node.id, node.id])),
            metrics,
          );
        } finally {
          await source.doc.destroy();
        }
      };
      const snapshot = new WorkspaceClipboardSnapshot(
        clipboardWorkspaceKey(doc),
        items,
        prepareForeignForm,
        resources,
        loadImage,
        programs,
      );
      return snapshot;
    },
    async preparePaste(state, captured) {
      if (!(captured instanceof WorkspaceClipboardSnapshot))
        throw new Error('Unsupported clipboard snapshot');
      const doc = documentFor(state);
      if (captured.isForeign(doc)) await captured.ensureForeignForm();
      await captured.loadStoredImages();
      const { items, resources } = captured.prepareFor(
        clipboardWorkspaceKey(doc),
      );
      captured.missingResources(doc, resources);
      // Programs are document data, not binary resources: the copy's
      // definitions are reconciled against this file's registry by source.
      const programs = captured.programsFor(doc, items);
      // Foreign imports restore captured bodies. Authored paste follows current
      // resources in its bound workspace, including later logical font updates.
      const preparedFonts = captured.fontsFor(doc);
      const registrations = captured.isForeign(doc)
        ? preparedFonts
        : changedRegistrations(preparedFonts);
      for (const font of registrations) {
        const { family, bytes } = font.resource;
        await registerFont(family, new Uint8Array(bytes).buffer, {
          ...font.options,
          ...(captured.isForeign(doc) ? { preserveLiveConsumers: true } : {}),
        });
      }
      return {
        items: programs.items,
        stageResources: () => {
          stageProgramDefinitions(doc, programs.upserts);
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
  private readonly workspaceKey: string;
  private readonly authored: ClipboardItems;
  private literals: ClipboardItems | undefined;
  private literalFailure: unknown;
  private prepareForeign: (() => Promise<ClipboardItems>) | null;
  private readonly resources: ReturnType<typeof captureResources>;
  private readonly loadImage: (key: string) => Promise<Uint8Array | null>;
  private readonly programs: readonly ProgramDefinition[];
  constructor(
    workspaceKey: string,
    authored: ClipboardItems,
    /** The items another file receives, or how to derive them on demand. */
    foreign: ClipboardItems | (() => Promise<ClipboardItems>),
    resources: ReturnType<typeof captureResources>,
    loadImage: (key: string) => Promise<Uint8Array | null>,
    programs: readonly ProgramDefinition[] = [],
  ) {
    this.programs = programs;
    this.workspaceKey = workspaceKey;
    this.authored = authored;
    if (typeof foreign === 'function') {
      this.literals = undefined;
      this.prepareForeign = foreign;
    } else {
      this.literals = foreign;
      this.prepareForeign = null;
    }
    this.resources = resources;
    this.loadImage = loadImage;
  }
  /**
   * Derive the form another file receives, once, from what the copy froze.
   * A failure is kept and thrown by the foreign paste that needs it.
   */
  async ensureForeignForm(): Promise<void> {
    const prepare = this.prepareForeign;
    if (!prepare) return;
    this.prepareForeign = null;
    try {
      this.literals = await prepare();
    } catch (error) {
      this.literalFailure = error;
    }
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
        bytes: await this.loadImage(id),
      })),
    );
    for (const { id, bytes } of loaded) {
      if (!bytes) continue;
      this.resources.images.push({ id, bytes });
      missingImages.splice(missingImages.indexOf(id), 1);
    }
  }
  /**
   * The items with every program usage pointing at a definition `doc` will
   * hold, and the definitions to write for that inside the paste's atomic.
   * An authored paste into its own workspace follows that workspace's current
   * definitions (as it does fonts); only one removed since the copy is carried.
   */
  programsFor(
    doc: WorkspaceDoc,
    items: ClipboardItems,
  ): { items: ClipboardItems; upserts: readonly ProgramDefinition[] } {
    const nodes = items.flatMap((item) =>
      item.kind === 'subtree' ? item.nodes : [],
    );
    const result = materializeClipboardPrograms(
      nodes,
      this.isForeign(doc)
        ? this.programs
        : this.programs.filter((def) => !doc.programs.has(def.id)),
      doc.programs,
    );
    if (result.nodes === nodes) return { items, upserts: result.upserts };
    let offset = 0;
    return {
      items: items.map((item) => {
        if (item.kind !== 'subtree') return item;
        const rewritten = result.nodes.slice(
          offset,
          offset + item.nodes.length,
        );
        offset += item.nodes.length;
        return { ...item, nodes: rewritten };
      }),
      upserts: result.upserts,
    };
  }
  isForeign(doc: WorkspaceDoc): boolean {
    return clipboardWorkspaceKey(doc) !== this.workspaceKey;
  }
  get fonts(): readonly CapturedFont[] {
    return this.resources.fonts;
  }
  fontsFor(doc: WorkspaceDoc): readonly CapturedFont[] {
    if (this.isForeign(doc)) return this.fonts;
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
  itemsFor(targetWorkspaceKey: string): ClipboardItems {
    if (this.workspaceKey === targetWorkspaceKey) return this.authored;
    if (this.prepareForeign)
      throw new Error('The copy was not prepared for another file');
    if (this.literalFailure) throw this.literalFailure;
    if (this.resources.missingImages.length > 0)
      throw new Error(
        `Copied image resource is unavailable: ${this.resources.missingImages.join(', ')}`,
      );
    return this.literals ?? [];
  }
  prepareFor(targetWorkspaceKey: string): {
    items: ClipboardItems;
    resources: WorkspaceBinaryResourceBundle;
  } {
    const items = this.itemsFor(targetWorkspaceKey);
    const resources = this.bundle;
    if (targetWorkspaceKey === this.workspaceKey) return { items, resources };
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
    const authored = !this.isForeign(doc);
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
    const matches =
      existing.unicodeRanges !== undefined
        ? [existing]
        : registered.filter(
            (font) =>
              fontTupleKey(font.family, font.weight, font.italic) ===
                fontTupleKey(
                  existing.family,
                  existing.weight,
                  existing.italic,
                ) && equalBytes(existing.bytes, new Uint8Array(font.buffer)),
          );
    // Saved coverage is authoritative. Legacy resources need an exact-body live
    // registration; unknown/full coverage still refuses a foreign replacement.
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
    {
      images: [...resources.images],
      fonts: resources.fonts.map((resource) => ({
        resource,
        options: resourceFontOptions(resource),
        unicodeRanges: cloneRanges(resource.unicodeRanges),
      })),
      missingImages: [],
    },
    async () => null,
  );
}

/**
 * The registrations an authored paste would make that change the registry.
 * Registering a slot replaces what it holds, so of several bodies for one slot
 * only the last decides; a body the slot already holds changes nothing. A
 * document holding two bodies for one slot (a variable face and a static one
 * for the same weight) made every paste replace one with the other and back,
 * and each replacement re-scanned every text node of the page for the face.
 */
function changedRegistrations(
  fonts: readonly CapturedFont[],
): readonly CapturedFont[] {
  const slot = ({ resource, options }: CapturedFont) =>
    JSON.stringify([
      resource.family,
      options.weight ?? resource.weight,
      options.italic ?? resource.italic,
      options.subsetTag ?? null,
    ]);
  const lastBySlot = new Map<string, CapturedFont>();
  for (const font of fonts) {
    const key = slot(font);
    lastBySlot.delete(key);
    lastBySlot.set(key, font);
  }
  const registered = lastBySlot.size > 0 ? getAllRegistered() : [];
  return [...lastBySlot.values()].filter(
    (font) =>
      !registered.some(
        (entry) =>
          entry.family === font.resource.family &&
          entry.weight === (font.options.weight ?? font.resource.weight) &&
          entry.italic === (font.options.italic ?? font.resource.italic) &&
          entry.subsetTag === font.options.subsetTag &&
          Boolean(entry.isFallback) === Boolean(font.options.isFallback) &&
          equalBytes(new Uint8Array(entry.buffer), font.resource.bytes),
      ),
  );
}

function subtreeNodes(items: ClipboardItems): BaseNode[] {
  return items.flatMap((item) => (item.kind === 'subtree' ? item.nodes : []));
}

/**
 * The definitions of the programs the copied nodes use, at most the resource
 * bundle's program limit; a usage whose definition is absent (or past the
 * limit) pastes as it is and renders nothing.
 */
function capturePrograms(
  doc: WorkspaceDoc,
  nodes: readonly BaseNode[],
): readonly ProgramDefinition[] {
  const ids = [...referencedProgramIds(nodes)];
  const definitions: ProgramDefinition[] = [];
  for (const id of ids) {
    if (definitions.length >= NATIVE_SCENE_RESOURCE_LIMITS.maxPrograms) break;
    const def = doc.programs.get(id);
    if (def) definitions.push(def);
  }
  return definitions;
}

/**
 * Write a paste's program definitions. Runs inside the paste's atomic, after
 * preparation may have awaited: a definition the target gained meanwhile with
 * the same source is kept; one with another source would leave the prepared
 * usages pointing at the wrong program, so the paste is refused.
 */
function stageProgramDefinitions(
  doc: WorkspaceDoc,
  upserts: readonly ProgramDefinition[],
): void {
  for (const def of upserts) {
    if (!doc.programs.has(def.id)) {
      doc.programs.upsert(def);
      continue;
    }
    const existing = doc.programs.get(def.id);
    if (!existing || programSourceHash(existing) !== programSourceHash(def))
      throw new Error(`Program '${def.id}' changed before paste`);
  }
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
          axes: font.defaultAxes ? { ...font.defaultAxes } : undefined,
          subsetTag: font.subsetTag,
          unicodeRanges: cloneRanges(font.unicodeRanges),
          bundled: font.bundled,
          isFallback: font.isFallback,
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

function resourceFontOptions(
  resource: WorkspaceBinaryResourceBundle['fonts'][number],
  live?: RegisterFontOptions,
): RegisterFontOptions {
  return {
    ...live,
    weight: resource.weight,
    italic: resource.italic,
    ...(resource.axes === undefined ? {} : { axes: { ...resource.axes } }),
    ...(resource.subsetTag === undefined
      ? {}
      : { subsetTag: resource.subsetTag }),
    ...(resource.unicodeRanges === undefined
      ? {}
      : {
          unicodeRange: resource.unicodeRanges
            .map(
              ([start, end]) => `U+${start.toString(16)}-${end.toString(16)}`,
            )
            .join(', '),
        }),
    ...(resource.bundled === undefined ? {} : { bundled: resource.bundled }),
    ...(resource.isFallback === undefined
      ? {}
      : { isFallback: resource.isFallback }),
  };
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
    fontRegistrationKey(resourceFontOptions(a)) ===
      fontRegistrationKey(resourceFontOptions(b)) &&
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
    options: resourceFontOptions(
      resource,
      registered ? capturedFontOptions(registered) : undefined,
    ),
    unicodeRanges: cloneRanges(
      resource.unicodeRanges ?? registered?.unicodeRanges,
    ),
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
