import {
  fontTupleKey,
  type BaseNode,
  type TextDocJson,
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
  getNodeAwareResolutionSnapshot,
  workspaceRefKey,
  type WorkspaceDoc,
  type WorkspaceBinaryResourceBundle,
} from '@repo/workspace';
import {
  createWorkspaceDocumentImageReader,
  getWorkspaceDocumentRef,
  getWorkspaceDocumentImageReader,
} from '@/features/workspace-runtime/workspaceDocumentReferences';
import type { TextLayoutMetricsProvider } from '@repo/renderer/geometry-projection';
import { findScenePage } from '../engine/scenePage';
import {
  clipboardNeedsTextLayout,
  clipboardOccurrenceLayout,
  visitClipboardOccurrences,
} from './clipboardOccurrences';
import { materializeClipboardComponents } from './materializeClipboardComponents';
import {
  freezeClipboardSource,
  frozenClipboardWorkspace,
  type FrozenClipboardSource,
} from './frozenClipboardSource';
import {
  hasClipboardTextToken,
  materializeClipboardTokens,
} from './materializeClipboardTokens';
import { materializeClipboardImages } from './materializeClipboardImages';
import { materializeClipboardPrograms } from './materializeClipboardPrograms';
import {
  createClipboardTextReader,
  type ClipboardTextReader,
} from './clipboardTextReader';
import { programSourceHash, referencedProgramIds } from '@repo/engine/programs';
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

type CapturedResources = ReturnType<typeof captureResources>;

/**
 * Bytes a copy may retain beyond its authored resources for the variants its
 * occurrences could render. Past it, the copy resolves what they do render.
 */
const MAX_CLIPBOARD_SUPERSET_BYTES = 32 * 1024 * 1024;

/** Document-owned bytes `pool` holds beyond what `uses` selects; registry faces are shared. */
function retainedBytes(
  pool: CapturedResources,
  uses: ReturnType<typeof clipboardResourceUses>,
): number {
  const selected = selectClipboardResources(pool, uses);
  const images = new Set(selected.images);
  const fonts = new Set(selected.fonts);
  let bytes = 0;
  for (const image of pool.images)
    if (!images.has(image)) bytes += image.bytes.byteLength;
  for (const font of pool.fonts)
    if (!fonts.has(font) && font.documentResourceId !== undefined)
      bytes += font.resource.bytes.byteLength;
  return bytes;
}

/** Foreign bodies may replace only unused slots; authored ones follow the document. */
async function registerCapturedFonts(
  fonts: readonly CapturedFont[],
  foreign: boolean,
): Promise<void> {
  for (const font of foreign ? fonts : changedRegistrations(fonts)) {
    const { family, bytes } = font.resource;
    await registerFont(family, new Uint8Array(bytes).buffer, {
      ...font.options,
      ...(foreign ? { preserveLiveConsumers: true } : {}),
    });
  }
}

/** Guard the synchronous read of physical faces at measurement and at commit. */
function assertPreparedFonts(fonts: readonly CapturedFont[]): void {
  if (!fonts.length) return;
  const registered = getAllRegistered();
  for (const font of fonts) {
    if (!matchesRegistration(font, registered))
      throw new Error(
        `Prepared font slot '${font.resource.family}' changed before paste`,
      );
  }
}

function matchesRegistration(
  font: CapturedFont,
  registered: readonly RegisteredFont[],
): boolean {
  const { family, weight, italic, bytes } = font.resource;
  const slot = registered.filter(
    (entry) =>
      entry.family === family &&
      entry.weight === weight &&
      entry.italic === italic &&
      entry.subsetTag === font.options.subsetTag,
  );
  const entry = slot[0];
  return (
    slot.length === 1 &&
    !!entry &&
    fontRegistrationKey(capturedFontOptions(entry)) ===
      fontRegistrationKey(font.options) &&
    equalBytes(bytes, new Uint8Array(entry.buffer))
  );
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
      const graph = state.getGraph();
      const pageId = findScenePage(doc, graph)!.id;
      const nodes = subtreeNodes(items);
      const loadImage =
        getWorkspaceDocumentImageReader(doc) ??
        createWorkspaceDocumentImageReader(doc);
      // The form another file receives (every instance frozen into its own
      // local component) costs work per copied instance, and only a paste into
      // ANOTHER file reads it. The copy freezes only what that form is derived
      // from — the component sets and Tokens it uses — and derives it there.
      const text = createClipboardTextReader();
      const frozen = freezeClipboardSource(
        doc,
        pageId,
        graph,
        items,
        sourceNodeIds,
        text,
      );
      const definitions = frozen.componentNodes;
      const definitionNodes = definitions.map(({ node }) => node);
      const authoredUses = clipboardResourceUses(nodes, text);
      const boundSelectionFonts =
        !!frozen.tokens &&
        nodes.some((node) => hasFontBinding(node, text.body(node)));
      // Fonts resolved through Tokens in each placement's theme cannot be
      // bounded from the frozen definitions; every other occurrence resource can.
      const occurrenceFonts =
        [...nodes, ...definitionNodes].some(({ components }) =>
          components.instanceOverrides?.properties.some(
            ({ property }) =>
              property.kind === 'text-field' && fontFields.has(property.field),
          ),
        ) ||
        (!!frozen.tokens &&
          definitions.some(({ node, text: body }) =>
            hasFontBinding(node, body?.doc),
          )) ||
        (boundSelectionFonts &&
          nodes.some(({ components }) => components.componentSet));
      const computedFonts = boundSelectionFonts || occurrenceFonts;
      // A superset of what the copy's occurrences render: every frozen
      // variant's resources. The foreign paste selects what it draws.
      const supersetUses = clipboardResourceUses([], text, authoredUses);
      for (const node of nodes)
        for (const id of text.imageKeys(node)) supersetUses.imageIds.add(id);
      for (const { node, text: body } of definitions) {
        for (const id of text.imageKeys(node, body?.doc))
          supersetUses.imageIds.add(id);
        if (body)
          for (const tuple of text.fontTuples(node, body.doc))
            supersetUses.fontTuples.add(tuple);
      }
      let resources: CapturedResources | undefined;
      let occurrences = occurrenceFonts;
      if (!occurrences) {
        resources = captureResources(doc, supersetUses);
        // The superset retains every frozen variant's bodies. Past the budget,
        // resolve the occurrences for exactly the ones they render instead.
        occurrences =
          retainedBytes(resources, authoredUses) > MAX_CLIPBOARD_SUPERSET_BYTES;
      }
      let availableUses = supersetUses;
      let resourceCaptureFailure: string | undefined;
      if (occurrences || boundSelectionFonts) {
        const uses = clipboardResourceUses(
          [],
          text,
          occurrences ? authoredUses : supersetUses,
        );
        try {
          visitClipboardOccurrences(doc, pageId, graph, items, sourceNodeIds, {
            occurrences,
            visit(node, target) {
              for (const id of text.imageKeys(node, undefined, {
                overrides: false,
              }))
                uses.imageIds.add(id);
              if (!node.components.text) return false;
              const bound =
                computedFonts && hasFontBinding(node, text.body(node));
              const effective = bound
                ? materializeClipboardTokens(
                    node,
                    getNodeAwareResolutionSnapshot(doc, pageId, target),
                    doc.tokenStore.getBaseFontSize(),
                  )
                : node;
              for (const tuple of text.fontTuples(effective))
                uses.fontTuples.add(tuple);
              return bound;
            },
          });
          availableUses = uses;
        } catch (error) {
          // Broken foreign appearance still permits copying the authored selection.
          resourceCaptureFailure =
            error instanceof Error ? error.message : String(error);
        }
        if (availableUses !== supersetUses || !resources)
          resources = captureResources(doc, availableUses);
      }
      const direct = selectClipboardResources(resources!, authoredUses);
      const directFonts = new Set(direct.fonts);
      // Check only indirect slots. Direct resources follow the ordinary paste path.
      const indirect = {
        images: [...availableUses.imageIds].filter(
          (id) => !authoredUses.imageIds.has(id),
        ),
        fonts: resources!.fonts.filter((font) => !directFonts.has(font)),
      };
      return new WorkspaceClipboardSnapshot(
        clipboardWorkspaceKey(doc),
        items,
        direct,
        loadImage,
        capturePrograms(doc, [...nodes, ...definitionNodes]),
        {
          frozen,
          needsLayout: clipboardNeedsTextLayout([
            ...nodes.map((node) => ({ node })),
            ...definitions.map(({ node, text: body }) => ({
              node,
              autoResize: body?.autoResize,
            })),
          ]),
          resources: resources!,
          authoredUses,
          resourceCaptureFailure,
        },
        indirect,
      );
    },
    async preparePaste(state, snapshot) {
      if (!(snapshot instanceof WorkspaceClipboardSnapshot))
        throw new Error('Unsupported clipboard snapshot');
      const doc = documentFor(state);
      const captured = await snapshot.forPaste(
        doc,
        getTextLayoutMetrics?.() ?? null,
      );
      const { resources, programs, preparedFonts } =
        await captured.prepareResources(doc);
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
          if (captured.isForeign(doc)) assertPreparedFonts(preparedFonts);
          if (missing.images.length > 0 || missing.fonts.length > 0)
            doc.stageBinaryResourcesForAtomic(missing);
        },
      };
    },
  };
}

const fontFields = new Set(['fontFamily', 'fontWeight', 'fontStyle']);
const fontBindingKeys = Array.from(fontFields, (field) => `text:${field}`);

/** `body` is the node's text read as PM-JSON, absent when it has none. */
function hasFontBinding(
  { components }: BaseNode,
  body: TextDocJson | undefined,
): boolean {
  return (
    body !== undefined &&
    (fontBindingKeys.some(
      (key) => components.valueSources?.sources[key] !== undefined,
    ) ||
      hasClipboardTextToken(body, fontFields))
  );
}

/** Image keys an instance's overrides set as a layer's `src`. */
interface IndirectClipboardResources {
  readonly images: readonly string[];
  readonly fonts: readonly CapturedFont[];
}

interface ForeignClipboardSource {
  readonly resourceCaptureFailure?: string;
  readonly frozen: FrozenClipboardSource;
  /** Occurrence text whose box the pasting canvas measures. */
  readonly needsLayout: boolean;
  readonly resources: CapturedResources;
  readonly authoredUses: ReturnType<typeof clipboardResourceUses>;
}

class WorkspaceClipboardSnapshot {
  // A frozen copy owns one plain form and a measured form for each live
  // destination/provider pair. Neither a closed file nor its renderer is retained.
  // Failed builds leave the frozen inputs available for another paste.
  private readonly foreignForms = new WeakMap<
    WorkspaceClipboardSnapshot | WorkspaceDoc,
    WeakMap<
      WorkspaceClipboardSnapshot | TextLayoutMetricsProvider,
      Promise<WorkspaceClipboardSnapshot>
    >
  >();
  private readonly workspaceKey: string;
  private readonly authored: ClipboardItems;
  private readonly resources: CapturedResources;
  private readonly loadImage: (key: string) => Promise<Uint8Array | null>;
  private readonly programs: readonly ProgramDefinition[];
  private foreignSource?: ForeignClipboardSource;
  private readonly indirect?: IndirectClipboardResources;
  private pendingImageLoad?: Promise<void>;
  constructor(
    workspaceKey: string,
    authored: ClipboardItems,
    resources: CapturedResources,
    loadImage: (key: string) => Promise<Uint8Array | null>,
    programs: readonly ProgramDefinition[] = [],
    foreignSource?: ForeignClipboardSource,
    indirect?: IndirectClipboardResources,
  ) {
    this.workspaceKey = workspaceKey;
    this.authored = authored;
    this.resources = resources;
    this.loadImage = loadImage;
    this.programs = programs;
    this.foreignSource = foreignSource;
    this.indirect = indirect;
  }
  /** `metrics` belongs to the pasting canvas; the copy keeps no renderer. */
  async forPaste(
    doc: WorkspaceDoc,
    metrics: TextLayoutMetricsProvider | null = null,
  ): Promise<WorkspaceClipboardSnapshot> {
    if (!this.foreignSource && !this.foreignForms.has(this)) return this;
    const foreign = this.isForeign(doc);
    if (!foreign) {
      // Same-file instances keep their live definitions. Only resolve a frozen
      // occurrence if a dependency might need restoring to this workspace.
      const indirect = this.indirect;
      if (
        !indirect ||
        (indirect.images.every((id) => doc.hasImage(id)) &&
          indirect.fonts.every(
            (font) =>
              font.documentResourceId === undefined ||
              doc.hasFontResource(font.documentResourceId),
          ) &&
          !changedRegistrations(this.fontsFor(doc, indirect.fonts)).length)
      )
        return this;
    }
    // Only another file's paste sizes occurrence text; resources do not depend on it.
    const form = this.foreignFormFor(doc, foreign ? metrics : null);
    if (foreign) return form;
    // An unresolved occurrence can still be pasted as an authored instance.
    const resolved = await form.catch(() => this);
    return new WorkspaceClipboardSnapshot(
      this.workspaceKey,
      this.authored,
      resolved.resources,
      this.loadImage,
      this.programs,
    );
  }
  private foreignFormFor(
    doc: WorkspaceDoc,
    metrics: TextLayoutMetricsProvider | null,
  ): Promise<WorkspaceClipboardSnapshot> {
    const source = this.foreignSource;
    const provider = source?.needsLayout ? metrics : null;
    const owner = provider ? doc : this;
    const key = provider ?? this;
    let forms = this.foreignForms.get(owner);
    if (!forms) {
      forms = new WeakMap();
      this.foreignForms.set(owner, forms);
    }
    const cached = forms.get(key);
    if (cached) return cached;
    // A form without frozen inputs already has its plain result above.
    if (!source) throw new Error('The copied source is unavailable');
    const form = this.materializeForeign(source, doc, provider).then(
      (result) => {
        // A different canvas can still need the frozen occurrences, but their
        // selected resources are independent of the measured boxes. Drop the
        // unused variant bodies as soon as any form has resolved them.
        this.foreignSource = source.needsLayout
          ? { ...source, resources: result.resources }
          : undefined;
        return result;
      },
      (error: unknown) => {
        forms.delete(key);
        throw error;
      },
    );
    forms.set(key, form);
    return form;
  }
  private async materializeForeign(
    {
      frozen,
      resources,
      authoredUses,
      resourceCaptureFailure,
    }: ForeignClipboardSource,
    destination: WorkspaceDoc,
    metrics: TextLayoutMetricsProvider | null,
  ): Promise<WorkspaceClipboardSnapshot> {
    if (resourceCaptureFailure !== undefined)
      throw new Error(resourceCaptureFailure);
    const source = await frozenClipboardWorkspace(frozen);
    try {
      const materialize = (
        layout?: ReturnType<typeof clipboardOccurrenceLayout>,
      ) =>
        materializeClipboardComponents(
          source.doc,
          source.pageId,
          source.graph,
          frozen.items,
          new Map(
            subtreeNodes(this.authored).map((node) => [node.id, node.id]),
          ),
          layout,
        );
      // Text is measured against the copy's own faces. Register them first
      // when the process registry no longer holds them as they were copied.
      const registered =
        metrics && resources.fonts.length ? getAllRegistered() : [];
      const restore =
        metrics &&
        resources.fonts.some((font) => !matchesRegistration(font, registered));
      let literals = materialize(
        metrics && !restore ? clipboardOccurrenceLayout(metrics) : undefined,
      );
      // Definitions include inactive variants. Transfer only resources used by
      // the authored copy and the occurrence it renders.
      const uses = clipboardResourceUses(
        subtreeNodes(literals),
        createClipboardTextReader(),
        authoredUses,
      );
      const selected = selectClipboardResources(resources, uses);
      const form = (items: ClipboardItems) =>
        new WorkspaceClipboardSnapshot(
          this.workspaceKey,
          items,
          selected,
          this.loadImage,
          this.programs,
        );
      if (metrics && restore) {
        // Dormant variants can hold unrelated faces. Only the effective
        // occurrence needs validation and restoration in this destination.
        if (
          selected.fonts.some((font) => !matchesRegistration(font, registered))
        ) {
          const { preparedFonts } =
            await form(literals).prepareResources(destination);
          assertPreparedFonts(preparedFonts);
        }
        literals = materialize(clipboardOccurrenceLayout(metrics));
      }
      return form(literals);
    } finally {
      await source.doc.destroy();
    }
  }
  async prepareResources(doc: WorkspaceDoc) {
    await this.loadStoredImages();
    const { items, resources } = this.prepareFor(clipboardWorkspaceKey(doc));
    this.missingResources(doc, resources);
    const programs = this.programsFor(doc, items);
    // A target must accept every resource before measurement or staging can
    // publish a captured face into the process-wide registry.
    const preparedFonts = this.fontsFor(doc);
    await registerCapturedFonts(preparedFonts, this.isForeign(doc));
    return { resources, programs, preparedFonts };
  }
  /**
   * Images the copy could not read synchronously live outside the source
   * document; fetch them from its image store before they are needed.
   */
  loadStoredImages(): Promise<void> | undefined {
    if (!this.resources.missingImages.length) return;
    return (this.pendingImageLoad ??= this.readMissingImages().finally(() => {
      this.pendingImageLoad = undefined;
    }));
  }
  private async readMissingImages(): Promise<void> {
    const { missingImages } = this.resources;
    const loaded = await Promise.all(
      missingImages.map(async (id) => ({
        id,
        bytes: await this.loadImage(id),
      })),
    );
    for (const { id, bytes } of loaded) {
      const index = missingImages.indexOf(id);
      if (!bytes || index < 0) continue;
      this.resources.images.push({ id, bytes });
      missingImages.splice(index, 1);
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
    if (!this.programs.length) return { items, upserts: [] };
    const nodes = subtreeNodes(items);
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
  fontsFor(doc: WorkspaceDoc, fonts = this.fonts): readonly CapturedFont[] {
    if (this.isForeign(doc)) return fonts;
    const registered = fonts.length > 0 ? getAllRegistered() : [];
    return fonts.flatMap((font) => {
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
    if (
      this.workspaceKey !== targetWorkspaceKey &&
      this.resources.missingImages.length > 0
    )
      throw new Error(
        `Copied image resource is unavailable: ${this.resources.missingImages.join(', ')}`,
      );
    return this.authored;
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
    const nodes = subtreeNodes(items);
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

/** Freeze candidate definitions. The limit applies to programs used by the pasted occurrence. */
function capturePrograms(
  doc: WorkspaceDoc,
  nodes: readonly BaseNode[],
): readonly ProgramDefinition[] {
  const ids = [...referencedProgramIds(nodes)];
  const definitions: ProgramDefinition[] = [];
  for (const id of ids) {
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

function clipboardResourceUses(
  nodes: readonly BaseNode[],
  text: ClipboardTextReader,
  base?: { imageIds: ReadonlySet<string>; fontTuples: ReadonlySet<string> },
) {
  const imageIds = new Set(base?.imageIds);
  const fontTuples = new Set(base?.fontTuples);
  // A copied instance's overrides reach the paste only where it draws them.
  for (const node of nodes) {
    for (const key of text.imageKeys(node, undefined, { overrides: false }))
      imageIds.add(key);
    for (const tuple of text.fontTuples(node)) fontTuples.add(tuple);
  }
  return { imageIds, fontTuples };
}

function selectClipboardResources(
  pool: CapturedResources,
  uses: ReturnType<typeof clipboardResourceUses>,
) {
  return {
    images: pool.images.filter(({ id }) => uses.imageIds.has(id)),
    missingImages: pool.missingImages.filter((id) => uses.imageIds.has(id)),
    fonts: pool.fonts.filter(
      ({ resource, options }) =>
        uses.fontTuples.size > 0 &&
        (options.isFallback ||
          uses.fontTuples.has(
            fontTupleKey(resource.family, resource.weight, resource.italic),
          )),
    ),
  };
}

function captureResources(
  doc: WorkspaceDoc,
  { imageIds, fontTuples }: ReturnType<typeof clipboardResourceUses>,
) {
  const missingImages: string[] = [];
  const images = [...imageIds].flatMap((id) => {
    const bytes = doc.getImage(id);
    if (!bytes) {
      missingImages.push(id);
      return [];
    }
    return [{ id, bytes }];
  });
  const hasText = fontTuples.size > 0;
  const registeredFonts = hasText ? getAllRegistered() : [];
  const fonts: CapturedFont[] = [];
  if (hasText) {
    // Document resources belong to named tuples. The registry supplies the
    // physical fallback faces that were available to the copied text.
    for (const header of doc.getFontMetadata()) {
      if (
        !fontTuples.has(
          fontTupleKey(header.family, header.weight, header.italic),
        )
      )
        continue;
      const resource = doc.getFont(header.id);
      if (resource) fonts.push(captureFontResource(resource, registeredFonts));
    }
  }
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
        // A registered face is an immutable leaf: share it rather than copy
        // every fallback body (CJK faces are megabytes) on each copy.
        bytes: new Uint8Array(font.buffer),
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
  if (a.length !== b.length) return false;
  if (a.buffer === b.buffer && a.byteOffset === b.byteOffset) return true;
  for (let index = 0; index < a.length; index++)
    if (a[index] !== b[index]) return false;
  return true;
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
