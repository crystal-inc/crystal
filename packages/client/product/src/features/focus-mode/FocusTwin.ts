import type { StoreApi } from 'zustand';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import type { ViewportState } from '@repo/engine/geometry';
import {
  nodeSceneTarget,
  resolveInstanceTreeResult,
  type ComponentIndexReader,
  type LocalScene,
  type LocalSceneChange,
  type SceneGraphLike,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  parseTwinToHostMessage,
  serializeTwin,
  type HostToTwinMessage,
  type TwinPatch,
  type TwinSerializationResult,
  type TwinToHostMessage,
} from '@repo/engine/html-export';
import { canonicalJsonStringify } from '@repo/shared';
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
import { focusDevice, type FocusDeviceId } from './core/focusDevices';
import { resolveFocusFrame } from './core/resolveFocusFrame';
import { beginFocusAssetSession, focusAssetCache } from './core/focusAssetCache';
import { collectReferencedComponentPages } from './core/collectReferencedComponentPages';
import { routeTwinWheel, type TwinPointToCanvas } from './core/routeTwinWheel';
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
  /** Default requestAnimationFrame / cancelAnimationFrame. */
  readonly schedule?: (flush: () => void) => () => void;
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
 * keyed `[instanceId, occurrenceKey]`: occurrence 0 is the instance itself,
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
  if (!Array.isArray(parsed) || parsed.length !== 2) return null;
  const [instanceId, occurrence] = parsed as unknown[];
  if (
    typeof instanceId !== 'string' ||
    typeof occurrence !== 'number' ||
    !Number.isSafeInteger(occurrence) ||
    occurrence < 0 ||
    !graph.getNode(instanceId)
  )
    return null;
  if (occurrence === 0) return nodeSceneTarget(instanceId);
  const result = resolveInstanceTreeResult({
    pageId: scene.pageId,
    graph,
    components: scene.components,
    instanceId,
  });
  if (result.status !== 'resolved') return null;
  return (
    result.tree.layers.find((layer) => layer.occurrenceKey === occurrence)
      ?.target ?? null
  );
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
  private mainReader: { read(): ReadonlyMap<string, unknown>; dispose(): void } | null = null;
  private pageReaders: { read(): ReadonlyMap<string, unknown>; dispose(): void }[] = [];
  private pageUnsubs: (() => void)[] = [];
  private sessionUnsubs: (() => void)[] = [];
  private localSceneUnsub: (() => void) | null = null;
  private boundLocalScene: LocalScene | null = null;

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
    try {
      return serializeTwin(reader, this.frameId, {
        layout: 'responsive',
        title: page.sceneGraph.getNode(this.frameId)?.name ?? 'Focus',
        resources: createHtmlExportResources(doc, {
          cache: focusAssetCache(doc),
        }),
        scene: svgExportSceneContext(doc, page.sceneGraph),
        behavior: { host: 'twin' },
        viewport:
          device.width === null || device.height === null
            ? undefined
            : { width: device.width, height: device.height },
      });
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

  private readonly handleLocalSceneChange = (change: LocalSceneChange): void => {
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
    if (next) this.localSceneUnsub = next.subscribe(this.handleLocalSceneChange);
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
        if (input.key === 'Escape') {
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
