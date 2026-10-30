import type { StoreApi } from 'zustand';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import type { ViewportState } from '@repo/engine/geometry';
import {
  nodeSceneTarget,
  resolveInstanceTreeResult,
  sceneTargetKey,
  type ComponentIndexReader,
  type LocalScene,
  type LocalSceneChange,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  parseTwinToHostMessage,
  serializeTwin,
  TWIN_MESSAGE_LIMITS,
  type HostToTwinMessage,
  type TwinOccurrenceQuad,
  type TwinPatch,
  type TwinSerializationResult,
  type TwinToHostMessage,
} from '@repo/engine/html-export';
import { nodeUsesComponentAccent } from '@repo/renderer';
import { canonicalJsonStringify, normalizeCanvasModifiers } from '@repo/shared';
import { effectiveExportReader } from '@/features/editor/core/operations/effectiveExportReader';
import { svgExportSceneContext } from '@/features/editor/core/operations/svgExportSceneContext';
import {
  getCurrentLocalScene,
  subscribeCurrentLocalScene,
} from '@/features/editor/core/engine/currentLocalScene';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import type { CanvasStateBinding } from '@/features/editor/core/engine/canvasStateBinding';
import {
  zoomIn,
  zoomOut,
  zoomTo100,
} from '@/features/editor/core/operations/viewport/zoomActions';
import { createHtmlExportResources } from '@/features/html-export/createHtmlExportResources';
import { loadHtmlImageSize } from '@/features/html-export/loadHtmlImageSize';
import { focusDevice, type FocusDeviceId } from './core/focusDevices';
import { resolveFocusFrame } from './core/resolveFocusFrame';
import {
  beginFocusAssetSession,
  focusAssetCache,
} from './core/focusAssetCache';
import { collectReferencedComponentPages } from './core/collectReferencedComponentPages';
import { routeTwinWheel, type TwinPointToCanvas } from './core/routeTwinWheel';
import { isFocusToggleKey } from './core/hooks/useFocusKeyboardGuard';
import { useFocusTwinReportStore } from './core/stores/focusTwinReport';

/** The iframe as the twin owner sees it — injected so the owner stays DOM-free. */
export interface FocusTwinFrame {
  /** Assign `srcdoc`. */
  load(html: string): void;
  post(message: HostToTwinMessage): void;
  isSource(source: MessageEventSource | null): boolean;
  /** The iframe's own `load` events. */
  subscribeLoad(listener: () => void): () => void;
}

export interface FocusTwinOptions {
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly frameId: string;
  readonly device: FocusDeviceId;
  readonly frame: FocusTwinFrame;
  readonly messages: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  readonly viewport: Pick<
    StoreApi<{
      x: number;
      y: number;
      scale: number;
      setViewport(p: Partial<ViewportState>): void;
    }>,
    'getState'
  >;
  /** Twin CSS px → canvas-local px (E5's twinPointToCanvas over the live rect). */
  readonly toCanvas: TwinPointToCanvas;
  readonly binding?: CanvasStateBinding;
  readonly onNavigate: (frameId: string) => void;
  readonly onBack: () => void;
  /**
   * A primary-modifier click in the twin: select this layer, as the same click
   * on the canvas would. Focus stays open.
   */
  readonly onSelect: (target: SceneTarget) => void;
  readonly onExit: () => void;
  /**
   * The twin's view of the canvas's pan modifier (Space) changed — held while
   * the twin had focus, released, or dropped when the session ends. While it
   * is held the overlay lets presses through to the canvas, which pans.
   */
  readonly onPanHold?: (held: boolean) => void;
  /**
   * The editor's selection, read for inspect mode: the twin measures every
   * occurrence of it while the select modifier is held. Absent: inspect mode
   * outlines the hover only.
   */
  readonly selection?: {
    read(): Iterable<SceneTarget>;
    subscribe(listener: () => void): () => void;
  };
  /**
   * Inspect mode's outlines, in twin CSS px, on every change; `null` once the
   * select modifier is released (or the session ends) and nothing is drawn.
   */
  readonly onInspect?: (view: FocusInspectView | null) => void;
  /** Read for the select modifier (Cmd on Apple platforms, Ctrl elsewhere). */
  readonly userAgent?: string;
  /** Default requestAnimationFrame / cancelAnimationFrame. */
  readonly schedule?: (flush: () => void) => () => void;
}

/** One occurrence outline of inspect mode: its corners in twin CSS px. */
export interface FocusInspectOutline {
  readonly key: string;
  /** Top-left, top-right, bottom-right, bottom-left. */
  readonly quad: readonly [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ];
  /** Component-family layer: outlined in the component accent, as on the canvas. */
  readonly componentAccent: boolean;
}

/** What inspect mode draws over the twin: the hovered and the selected occurrences. */
export interface FocusInspectView {
  readonly hover: FocusInspectOutline | null;
  readonly selection: readonly FocusInspectOutline[];
}

interface Size {
  readonly width: number;
  readonly height: number;
}

const NAVIGATE_TARGET_MESSAGE =
  'Navigate target is not a top-level frame on this page';

function defaultSchedule(flush: () => void): () => void {
  const id = requestAnimationFrame(flush);
  return () => cancelAnimationFrame(id);
}

function samePatch(a: TwinPatch, b: TwinPatch): boolean {
  return (
    a.bodyHtml === b.bodyHtml &&
    a.lookCss === b.lookCss &&
    a.behaviorCss === b.behaviorCss &&
    canonicalJsonStringify(a.model as never) ===
      canonicalJsonStringify(b.model as never) &&
    canonicalJsonStringify(a.entries as never) ===
      canonicalJsonStringify(b.entries as never)
  );
}

function failureDetail(
  result: Extract<TwinSerializationResult, { ok: false }>,
): string {
  const { error } = result;
  return (
    ('detail' in error ? error.detail : undefined) ??
    (error.kind === 'resource-limit'
      ? `Frame exceeds the ${error.limit} limit`
      : 'Could not build the live preview')
  );
}

/**
 * The selection target a twin occurrence stands for — what the canvas's deep
 * select (Cmd-click on Apple platforms, Ctrl-click elsewhere) selects at that
 * layer — or null when the key no longer names anything on the page.
 *
 * A node's occurrence key is its own id. A layer rendered by an instance is
 * keyed `[instanceId, occurrenceKey]`, or `[instanceId, variantId, occurrenceKey]`
 * for a retained interactive variant: occurrence 0 is the instance itself,
 * any other is the logical layer the resolved instance tree numbers so, which
 * is the instance-layer target the canvas's instance hit test selects.
 */
export function twinOccurrenceTarget(
  key: string,
  nodeId: string,
  scene: {
    readonly pageId: string;
    readonly graph: SceneGraphLike;
    readonly components: ComponentIndexReader;
  },
): SceneTarget | null {
  const { graph } = scene;
  if (key === nodeId) return graph.getNode(key) ? nodeSceneTarget(key) : null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(key);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || (parsed.length !== 2 && parsed.length !== 3))
    return null;
  const [instanceId] = parsed as unknown[];
  const variantId: unknown = parsed.length === 3 ? parsed[1] : undefined;
  const occurrence: unknown = parsed.at(-1);
  if (
    typeof instanceId !== 'string' ||
    typeof occurrence !== 'number' ||
    !Number.isSafeInteger(occurrence) ||
    occurrence < 0 ||
    !graph.getNode(instanceId)
  )
    return null;
  if (variantId !== undefined) {
    const instance = graph.getNode(instanceId)?.components.instance;
    if (typeof variantId !== 'string' || instance?.interactiveVariants !== true)
      return null;
    const source = scene.components.resolveComponentSet({
      pageId: scene.pageId,
      nodeId: instance.componentSetId,
    });
    if (
      !source ||
      !scene.components.getVariant({
        pageId: source.address.pageId,
        componentSetId: source.address.nodeId,
        variantId,
      })
    )
      return null;
  }
  if (occurrence === 0) return nodeSceneTarget(instanceId);
  const result = resolveInstanceTreeResult({
    pageId: scene.pageId,
    graph,
    components: scene.components,
    instanceId,
    ...(typeof variantId === 'string'
      ? { projection: { rootVariantId: variantId } }
      : {}),
  });
  if (result.status !== 'resolved') return null;
  return (
    result.tree.layers.find((layer) => layer.occurrenceKey === occurrence)
      ?.target ?? null
  );
}

/**
 * The occurrence keys a selection target can have in the twin — the inverse
 * of `twinOccurrenceTarget`. A node is keyed by its own id, or as occurrence
 * 0 of itself when it is an instance the export resolved, so both are
 * returned and only the one present in the twin answers. An instance-layer
 * target is the resolved layer it names, keyed `[instanceId, occurrenceKey]`,
 * or one variant-qualified key per retained interactive alternative.
 */
export function twinOccurrenceKeys(
  target: SceneTarget,
  scene: {
    readonly pageId: string;
    readonly graph: SceneGraphLike;
    readonly components: ComponentIndexReader;
  },
): string[] {
  if (target.kind === 'node')
    return [target.nodeId, JSON.stringify([target.nodeId, 0])];
  const instance = scene.graph.getNode(target.instanceId)?.components.instance;
  const source =
    instance?.interactiveVariants === true
      ? scene.components.resolveComponentSet({
          pageId: scene.pageId,
          nodeId: instance.componentSetId,
        })
      : undefined;
  const variants: (string | undefined)[] = source
    ? source.scene.getChildIds(source.node.id).filter(
        (variantId) =>
          scene.components.getVariant({
            pageId: source.address.pageId,
            componentSetId: source.address.nodeId,
            variantId,
          }) !== undefined,
      )
    : [undefined];
  const wanted = sceneTargetKey(target);
  const keys: string[] = [];
  for (const variantId of variants) {
    const result = resolveInstanceTreeResult({
      pageId: scene.pageId,
      graph: scene.graph,
      components: scene.components,
      instanceId: target.instanceId,
      ...(variantId === undefined
        ? {}
        : { projection: { rootVariantId: variantId } }),
    });
    if (result.status !== 'resolved') continue;
    const layer = result.tree.layers.find(
      (candidate) => sceneTargetKey(candidate.target) === wanted,
    );
    if (layer)
      keys.push(
        JSON.stringify(
          variantId === undefined
            ? [target.instanceId, layer.occurrenceKey]
            : [target.instanceId, variantId, layer.occurrenceKey],
        ),
      );
  }
  return keys;
}

/**
 * Whether the canvas outlines this target in the component accent: a layer
 * rendered by an instance always is, a node when it or an ancestor is a
 * component, a variant or an instance (`nodeUsesComponentAccent`).
 */
export function twinTargetUsesComponentAccent(
  target: SceneTarget,
  graph: SceneGraphLike,
): boolean {
  if (target.kind === 'instance-layer') return true;
  const node = graph.getNode(target.nodeId);
  return node !== undefined && nodeUsesComponentAccent(graph, node);
}

function quadPoints(
  quad: TwinOccurrenceQuad['quad'],
): FocusInspectOutline['quad'] {
  return [
    { x: quad[0], y: quad[1] },
    { x: quad[2], y: quad[3] },
    { x: quad[4], y: quad[5] },
    { x: quad[6], y: quad[7] },
  ];
}

/**
 * Owns the Focus twin: one sandboxed iframe showing a frame's exported,
 * behavior-carrying document, kept live from the document.
 *
 * Every Crystal edit reaches the twin as a keyed PATCH; the iframe reloads only
 * on entry, retarget, device change, one patch-failure recovery per session,
 * and the reset after page script navigated it away. Messages from the twin
 * cross a trust boundary: only its own window is heard, and only through
 * `parseTwinToHostMessage`.
 */
export class FocusTwin {
  private readonly options: FocusTwinOptions;
  private readonly schedule: (flush: () => void) => () => void;
  private frameId: string;
  private device: FocusDeviceId;

  private readonly mutableCounters = {
    loads: 0,
    patches: 0,
    serializations: 0,
    resets: 0,
  };

  private running = false;
  private assetEpoch = 0;
  private readonly pendingImageSizes = new Set<string>();
  private imageSizeDecoding = false;
  // Retain active sources independently of the bounded document reuse cache;
  // otherwise a preview above its cache capacity would endlessly rediscover sizes.
  private readonly imageSizes = new Map<
    string,
    { width: number; height: number }
  >();
  private readonly imageSizesRead = new Set<string>();
  private ready = false;
  private expectedLoads = 0;
  private patchFailures = 0;
  private serializationFailed = false;
  private lastHtml = '';
  /** The newest successful patch. */
  private last: TwinPatch | null = null;
  /** The patch the twin is showing (loaded or posted). */
  private delivered: TwinPatch | null = null;
  /** The patch and size `lastHtml` was serialized with. */
  private loadedPatch: TwinPatch | null = null;
  private loadedSize: Size | null = null;
  private size: Size | null = null;
  private deliveredSize: Size | null = null;
  private lastWarnings = '';

  private dirty = false;
  private forceRelevant = false;
  private cancelScheduled: (() => void) | null = null;
  /**
   * Every node whose change can alter what the twin shows on the focused page:
   * the frame's subtree plus the subtrees of component sets on the same page
   * that the frame renders. `watchedRoots` are their roots.
   */
  private watched = new Set<string>();
  private watchedRoots = new Set<string>();
  /** Same-page sets the frame renders, from the last reference walk. */
  private localSetIds: ReadonlySet<string> = new Set();
  /** Other pages the frame renders sets from, as subscribed (existing pages only). */
  private subscribedPages: ReadonlySet<string> = new Set();
  /** After a second patch failure the session stops patching until restarted. */
  private patchingStopped = false;
  private mainReader: {
    read(): ReadonlyMap<string, unknown>;
    dispose(): void;
  } | null = null;
  private pageReaders: {
    read(): ReadonlyMap<string, unknown>;
    dispose(): void;
  }[] = [];
  private pageUnsubs: (() => void)[] = [];
  private sessionUnsubs: (() => void)[] = [];
  private localSceneUnsub: (() => void) | null = null;
  private boundLocalScene: LocalScene | null = null;
  /** The select modifier as the host window and as the twin last saw it. */
  private hostPrimary = false;
  private twinPrimary = false;
  /** Space held in the twin, as it last reported. */
  private twinPanHold = false;
  /** The `crystal:inspect` last posted to the twin, serialized; '' when none. */
  private postedInspect = '';
  private inspecting = false;

  constructor(options: FocusTwinOptions) {
    this.options = options;
    this.schedule = options.schedule ?? defaultSchedule;
    this.frameId = options.frameId;
    this.device = options.device;
  }

  get counters(): {
    readonly loads: number;
    readonly patches: number;
    readonly serializations: number;
    readonly resets: number;
  } {
    return { ...this.mutableCounters };
  }

  /** Full serialization, `frame.load(html)`, subscribe. */
  start(): void {
    this.teardown();
    const { doc, page, frame, messages } = this.options;
    const report = useFocusTwinReportStore.getState();
    report.resetSession();
    beginFocusAssetSession(doc);
    this.running = true;
    this.ready = false;
    this.patchFailures = 0;
    this.patchingStopped = false;
    this.serializationFailed = false;
    this.localSetIds = new Set();
    this.last = null;
    this.delivered = null;
    this.lastHtml = '';
    this.loadFresh();

    this.sessionUnsubs.push(frame.subscribeLoad(this.handleLoad));
    this.mainReader = page.sceneGraph.createChangeReader();
    this.sessionUnsubs.push(page.sceneGraph.subscribeAll(this.markDirty));
    this.sessionUnsubs.push(
      doc.subscribePages(() => {
        this.forceRelevant = true;
        this.markDirty();
      }),
    );
    const presence = getDocumentPresence(doc);
    this.sessionUnsubs.push(
      subscribeCurrentLocalScene(() => {
        this.bindLocalScene();
        this.forceRelevant = true;
        this.markDirty();
      }, presence),
    );
    this.bindLocalScene();
    this.rebuildReferencedPages();
    this.readWatched();
    messages.addEventListener('message', this.handleMessage);
    this.sessionUnsubs.push(() =>
      messages.removeEventListener('message', this.handleMessage),
    );
    messages.addEventListener('keydown', this.handleHostKey);
    messages.addEventListener('keyup', this.handleHostKey);
    messages.addEventListener('blur', this.handleHostBlur);
    this.sessionUnsubs.push(() => {
      messages.removeEventListener('keydown', this.handleHostKey);
      messages.removeEventListener('keyup', this.handleHostKey);
      messages.removeEventListener('blur', this.handleHostBlur);
    });
    if (this.options.selection)
      this.sessionUnsubs.push(
        this.options.selection.subscribe(this.syncInspect),
      );
    // Started on a frame that is already gone (a page switch, a stale entry):
    // the next flush finds it missing and exits, as it would after a deletion.
    if (
      doc.getPage(page.id) !== page ||
      page.sceneGraph.getNode(this.frameId) === undefined
    )
      this.markDirty();
  }

  /** Navigate / back: a new session on another frame. */
  retarget(frameId: string): void {
    this.teardown();
    this.frameId = frameId;
    this.start();
  }

  /** A new session with the device viewport. */
  setDevice(device: FocusDeviceId): void {
    this.teardown();
    this.device = device;
    this.start();
  }

  dispose(): void {
    this.teardown();
  }

  // --- Serialization -------------------------------------------------------

  private serialize(): TwinSerializationResult {
    const { doc, page } = this.options;
    this.mutableCounters.serializations += 1;
    const reader = effectiveExportReader(doc, page.sceneGraph);
    const device = focusDevice(this.device);
    this.imageSizesRead.clear();
    try {
      const result = serializeTwin(reader, this.frameId, {
        layout: 'responsive',
        title: page.sceneGraph.getNode(this.frameId)?.name ?? 'Focus',
        resources: createHtmlExportResources(doc, {
          cache: focusAssetCache(doc),
          imageSizes: this.imageSizes,
          onImageSizeRequested: (source) => this.requestImageSize(source),
        }),
        scene: svgExportSceneContext(doc, page.sceneGraph),
        behavior: { host: 'twin' },
        viewport:
          device.width === null || device.height === null
            ? undefined
            : { width: device.width, height: device.height },
      });
      if (result.ok) this.decodeNextImageSize();
      else this.pendingImageSizes.clear();
      for (const source of this.imageSizes.keys())
        if (!this.imageSizesRead.has(source)) this.imageSizes.delete(source);
      for (const source of this.pendingImageSizes)
        if (!this.imageSizesRead.has(source))
          this.pendingImageSizes.delete(source);
      return result;
    } catch (error) {
      return {
        ok: false,
        html: '',
        error: {
          kind: 'failed',
          detail: error instanceof Error ? error.message : String(error),
        },
        warnings: [],
      };
    }
  }

  private requestImageSize(source: string): void {
    this.imageSizesRead.add(source);
    const cached = focusAssetCache(this.options.doc).imageSizes?.get(source);
    if (cached) this.imageSizes.set(source, cached);
    if (this.imageSizes.has(source) || this.pendingImageSizes.has(source))
      return;
    this.pendingImageSizes.add(source);
  }

  private decodeNextImageSize(): void {
    if (this.imageSizeDecoding || !this.running) return;
    const source = this.pendingImageSizes.values().next().value;
    if (source === undefined) return;
    const epoch = this.assetEpoch;
    this.imageSizeDecoding = true;
    void loadHtmlImageSize(this.options.doc, source)
      .then((size) => {
        if (epoch !== this.assetEpoch || !this.running) return;
        this.pendingImageSizes.delete(source);
        if (!size || !this.imageSizesRead.has(source)) return;
        this.imageSizes.set(source, size);
        focusAssetCache(this.options.doc).imageSizes?.set(source, size);
        this.forceRelevant = true;
        this.markDirty();
      })
      .finally(() => {
        this.imageSizeDecoding = false;
        this.decodeNextImageSize();
      });
  }

  /** Serialize and load the result; on failure report without loading. */
  private loadFresh(): void {
    const report = useFocusTwinReportStore.getState();
    report.setLoading();
    const result = this.serialize();
    if (!result.ok) {
      this.serializationFailed = true;
      report.fail(failureDetail(result));
      return;
    }
    this.load(result.html);
    this.last = result.patch;
    this.delivered = result.patch;
    this.size = this.readFrameSize();
    this.deliveredSize = this.size;
    this.loadedPatch = result.patch;
    this.loadedSize = this.size;
    this.readWatched();
    this.lastWarnings = canonicalJsonStringify(result.warnings as never);
    report.setLoaded(result.warnings);
  }

  private load(html: string): void {
    this.ready = false;
    this.expectedLoads += 1;
    this.mutableCounters.loads += 1;
    this.lastHtml = html;
    this.options.frame.load(html);
  }

  private readFrameSize(): Size | null {
    if (focusDevice(this.device).width !== null) return null;
    const transform = this.options.page.sceneGraph.getNode(this.frameId)
      ?.components.transform;
    return transform
      ? { width: transform.width, height: transform.height }
      : null;
  }

  private readWatched(): void {
    const graph = this.options.page.sceneGraph;
    const roots = new Set<string>([this.frameId, ...this.localSetIds]);
    const ids = new Set<string>();
    for (const root of roots) {
      if (!graph.getNode(root)) continue;
      ids.add(root);
      for (const node of graph.getDescendants(root)) ids.add(node.id);
    }
    this.watched = ids;
    this.watchedRoots = roots;
  }

  /** Post whatever the twin is not yet showing — only once it is ready. */
  private deliver(): void {
    if (!this.ready || !this.running || this.patchingStopped) return;
    const { frame } = this.options;
    if (this.last && this.last !== this.delivered) {
      frame.post({ type: 'crystal:patch', patch: this.last });
      this.delivered = this.last;
      this.mutableCounters.patches += 1;
    }
    if (
      this.size &&
      (this.size.width !== this.deliveredSize?.width ||
        this.size.height !== this.deliveredSize?.height)
    ) {
      frame.post({
        type: 'crystal:viewport',
        width: this.size.width,
        height: this.size.height,
      });
      this.deliveredSize = this.size;
    }
  }

  // --- Change tracking -----------------------------------------------------

  private readonly markDirty = (): void => {
    if (!this.running) return;
    this.dirty = true;
    if (this.cancelScheduled) return;
    this.cancelScheduled = this.schedule(() => {
      this.cancelScheduled = null;
      this.flush();
    });
  };

  private readonly handleLocalSceneChange = (
    change: LocalSceneChange,
  ): void => {
    if (
      change.affectedIds.length === 0 ||
      change.affectedIds.some((id) => this.watched.has(id))
    )
      this.forceRelevant = true;
    this.markDirty();
  };

  private bindLocalScene(): void {
    const { doc, page } = this.options;
    const scene = getCurrentLocalScene(getDocumentPresence(doc));
    const next = scene?.isBasedOn(page.sceneGraph) ? scene : null;
    if (next === this.boundLocalScene) return;
    this.localSceneUnsub?.();
    this.localSceneUnsub = null;
    this.boundLocalScene = next;
    if (next)
      this.localSceneUnsub = next.subscribe(this.handleLocalSceneChange);
  }

  private rebuildReferencedPages(): void {
    const { doc, page } = this.options;
    const next = collectReferencedComponentPages({
      pageId: page.id,
      graph: page.sceneGraph,
      components: doc.componentIndex,
      rootId: this.frameId,
    });
    this.localSetIds = next.localSetIds;
    // Only pages that exist can be subscribed; compare that set, so a missing
    // page neither forces a rebuild every flush nor stays unwatched once added.
    const available = new Set(
      [...next.pages].filter((pageId) => doc.getPage(pageId) !== undefined),
    );
    if (
      available.size === this.subscribedPages.size &&
      [...available].every((pageId) => this.subscribedPages.has(pageId))
    )
      return;
    this.disposePageSubscriptions();
    this.subscribedPages = available;
    for (const pageId of available) {
      const referenced = doc.getPage(pageId)!;
      this.pageReaders.push(referenced.sceneGraph.createChangeReader());
      this.pageUnsubs.push(referenced.sceneGraph.subscribeAll(this.markDirty));
    }
  }

  private flush(): void {
    if (!this.running || !this.dirty) return;
    this.dirty = false;
    const { doc, page, onExit } = this.options;
    if (
      doc.getPage(page.id) !== page ||
      page.sceneGraph.getNode(this.frameId) === undefined
    ) {
      this.teardown();
      onExit();
      return;
    }

    let relevant = this.forceRelevant;
    this.forceRelevant = false;
    const graph = page.sceneGraph;
    for (const id of this.mainReader?.read().keys() ?? []) {
      if (relevant) continue; // still drain
      if (this.watched.has(id) || this.watchedRoots.has(id)) relevant = true;
      else if (graph.getNode(id))
        relevant = graph
          .getAncestors(id)
          .some((ancestor) => this.watchedRoots.has(ancestor.id));
    }
    for (const reader of this.pageReaders)
      if (reader.read().size > 0) relevant = true;
    if (!relevant) return;

    this.rebuildReferencedPages();
    this.readWatched();
    const report = useFocusTwinReportStore.getState();
    const result = this.serialize();
    if (!result.ok) {
      this.serializationFailed = true;
      report.fail(failureDetail(result));
      return;
    }
    const warnings = canonicalJsonStringify(result.warnings as never);
    if (this.serializationFailed && this.patchFailures < 2) {
      this.serializationFailed = false;
      report.setLoaded(result.warnings);
    } else if (warnings !== this.lastWarnings) {
      report.setWarnings(result.warnings);
    }
    this.lastWarnings = warnings;
    if (!this.last || !samePatch(this.last, result.patch))
      this.last = result.patch;
    this.size = this.readFrameSize();
    this.deliver();
  }

  // --- Frame and messages ----------------------------------------------------

  private readonly handleLoad = (): void => {
    if (!this.running) return;
    if (this.expectedLoads > 0) {
      this.expectedLoads -= 1;
      return;
    }
    // Nothing loaded yet (the iframe's own initial about:blank, or a session
    // whose first serialization failed): there is no document to restore.
    if (this.lastHtml === '') return;
    // Nobody asked for this load: page script navigated the iframe away.
    // Re-assign the last full document; it does not need re-serializing.
    this.mutableCounters.resets += 1;
    this.load(this.lastHtml);
    // What the twin now shows is that document, not whatever was patched in.
    this.delivered = this.loadedPatch;
    this.deliveredSize = this.loadedSize;
  };

  private readonly handleMessage = (event: Event): void => {
    if (!this.running) return;
    const { data, source } = event as MessageEvent;
    if (!this.options.frame.isSource(source)) return;
    const message = parseTwinToHostMessage(data);
    if (message) this.receive(message);
  };

  private receive(message: TwinToHostMessage): void {
    const options = this.options;
    const report = useFocusTwinReportStore.getState();
    switch (message.type) {
      case 'crystal:ready':
        this.ready = true;
        this.deliver();
        // A freshly loaded twin knows nothing of inspect mode: tell it again.
        this.postedInspect = '';
        this.syncInspect();
        return;
      case 'crystal:modifier':
        this.twinPrimary = message.primary;
        this.syncInspect();
        return;
      case 'crystal:pan-hold':
        this.setTwinPanHold(message.held);
        return;
      case 'crystal:pan': {
        // A middle drag in the twin: the canvas's own drag pan, in screen px.
        const viewport = options.viewport.getState();
        viewport.setViewport({
          x: viewport.x + message.dx,
          y: viewport.y + message.dy,
        });
        return;
      }
      case 'crystal:inspect-geometry':
        if (this.inspecting) options.onInspect?.(this.inspectView(message));
        return;
      case 'crystal:navigate': {
        const target = message.frameId;
        if (resolveFocusFrame([target], options.page.sceneGraph) === target)
          options.onNavigate(target);
        else
          report.addDiagnostic({
            entryId: message.entryId,
            nodeId: target,
            message: NAVIGATE_TARGET_MESSAGE,
          });
        return;
      }
      case 'crystal:back':
        options.onBack();
        return;
      case 'crystal:select': {
        const target = twinOccurrenceTarget(message.key, message.nodeId, {
          pageId: options.page.id,
          graph: options.page.sceneGraph,
          components: options.doc.componentIndex,
        });
        if (target) options.onSelect(target);
        return;
      }
      case 'crystal:diagnostic':
        report.addDiagnostic({
          entryId: message.entryId,
          nodeId: message.nodeId,
          message: message.message,
        });
        return;
      case 'crystal:patch-failed':
        report.notePatchFailure(message.message);
        this.patchFailures += 1;
        if (this.patchFailures === 1) this.loadFresh();
        else {
          // The twin cannot apply patches: stop sending them until a new
          // session (retarget, device change, re-entry) loads it afresh.
          this.patchingStopped = true;
          report.fail(message.message);
        }
        return;
      case 'crystal:input': {
        const { input } = message;
        if (input.kind === 'wheel') {
          const viewport = options.viewport.getState();
          const next = routeTwinWheel(input, viewport, options.toCanvas);
          if (next) viewport.setViewport(next);
          return;
        }
        if (
          input.key === 'Escape' ||
          isFocusToggleKey({ ...input, isComposing: false })
        ) {
          options.onExit();
          return;
        }
        if (!(input.metaKey || input.ctrlKey)) return;
        if (input.key === '=' || input.key === '+') zoomIn(options.binding);
        else if (input.key === '-') zoomOut(options.binding);
        else if (input.key === '0') zoomTo100(options.binding);
        return;
      }
    }
  }

  private setTwinPanHold(held: boolean): void {
    if (this.twinPanHold === held) return;
    this.twinPanHold = held;
    this.options.onPanHold?.(held);
  }

  // --- Inspect mode --------------------------------------------------------

  private readonly handleHostKey = (event: Event): void => {
    if (!this.running) return;
    this.hostPrimary = normalizeCanvasModifiers(
      event as KeyboardEvent,
      this.options.userAgent,
    ).primary;
    this.syncInspect();
  };

  private readonly handleHostBlur = (): void => {
    if (!this.running) return;
    this.hostPrimary = false;
    this.syncInspect();
  };

  /** The selection's occurrence keys, deduplicated and capped for the bridge. */
  private selectionKeys(): string[] {
    const { selection, page, doc } = this.options;
    if (!selection) return [];
    const scene = {
      pageId: page.id,
      graph: page.sceneGraph,
      components: doc.componentIndex,
    };
    const keys = new Set<string>();
    for (const target of selection.read())
      for (const key of twinOccurrenceKeys(target, scene))
        if (key.length <= TWIN_MESSAGE_LIMITS.occurrence) keys.add(key);
    return [...keys].slice(0, TWIN_MESSAGE_LIMITS.inspect);
  }

  /**
   * Inspect mode is on while either window holds the select modifier. Posts
   * `crystal:inspect` whenever that or the selection's keys change (once the
   * twin is ready), and clears the outlines the moment it turns off.
   */
  private readonly syncInspect = (): void => {
    if (!this.running) return;
    const on = this.hostPrimary || this.twinPrimary;
    if (!on && this.inspecting) this.options.onInspect?.(null);
    this.inspecting = on;
    if (!this.ready) return;
    const message: HostToTwinMessage = {
      type: 'crystal:inspect',
      on,
      keys: on ? this.selectionKeys() : [],
    };
    const serialized = JSON.stringify(message);
    // Never tell a twin that never heard "on" that inspect is off.
    if (serialized === this.postedInspect) return;
    if (!on && this.postedInspect === '') return;
    this.postedInspect = serialized;
    this.options.frame.post(message);
  };

  private inspectView(
    message: Extract<TwinToHostMessage, { type: 'crystal:inspect-geometry' }>,
  ): FocusInspectView {
    const { page, doc } = this.options;
    const scene = {
      pageId: page.id,
      graph: page.sceneGraph,
      components: doc.componentIndex,
    };
    const outline = (quad: TwinOccurrenceQuad): FocusInspectOutline | null => {
      const target = twinOccurrenceTarget(quad.key, quad.nodeId, scene);
      if (!target) return null;
      return {
        key: quad.key,
        quad: quadPoints(quad.quad),
        componentAccent: twinTargetUsesComponentAccent(target, page.sceneGraph),
      };
    };
    return {
      hover: message.hover ? outline(message.hover) : null,
      selection: message.selection
        .map(outline)
        .filter((item): item is FocusInspectOutline => item !== null),
    };
  }

  // --- Teardown ------------------------------------------------------------

  private disposePageSubscriptions(): void {
    for (const unsub of this.pageUnsubs) unsub();
    for (const reader of this.pageReaders) reader.dispose();
    this.pageUnsubs = [];
    this.pageReaders = [];
    this.subscribedPages = new Set();
  }

  /** Unsubscribe everything; idempotent. */
  private teardown(): void {
    this.assetEpoch += 1;
    this.pendingImageSizes.clear();
    this.imageSizes.clear();
    this.imageSizesRead.clear();
    if (this.inspecting) this.options.onInspect?.(null);
    this.inspecting = false;
    this.hostPrimary = false;
    this.twinPrimary = false;
    this.setTwinPanHold(false);
    this.postedInspect = '';
    this.running = false;
    this.ready = false;
    this.dirty = false;
    this.forceRelevant = false;
    this.expectedLoads = 0;
    this.cancelScheduled?.();
    this.cancelScheduled = null;
    for (const unsub of this.sessionUnsubs) unsub();
    this.sessionUnsubs = [];
    this.mainReader?.dispose();
    this.mainReader = null;
    this.localSceneUnsub?.();
    this.localSceneUnsub = null;
    this.boundLocalScene = null;
    this.disposePageSubscriptions();
  }
}
