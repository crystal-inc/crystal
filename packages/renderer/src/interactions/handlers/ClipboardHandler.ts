import { resolveSelectionEditDecision } from '../../selection/projectSceneSelection';
import {
  screenToWorld,
  screenDistanceToWorld,
  type Bounds,
} from '@repo/engine/geometry';
import { createImageNode } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import type { ImagePaint } from '@repo/paint';
import { insertAtWorldPoint } from '@repo/engine/operations';
import { hasAutoLayout } from '@repo/engine/layout';
import { nodeSceneTargets } from '@repo/engine/scene';
import { parseSvg } from '@repo/engine/svg-import';
import {
  SVG_MIME,
  isInputOwnedEvent,
  isSvgFile,
  isImportableImageFile,
  isImageMime,
  looksLikeSvgMarkup,
  readFileAsDataURL,
  getImageDimensions,
} from '@repo/shared';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import {
  LANDING_MIN_NODES,
  PASTE_LANDING_LABEL,
} from '../../core/arrivalStaging/ArrivalStaging';
import type { CanvasStateProvider, InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import { submitCanvasCommand } from '../submitCanvasCommand';
import {
  captureInternalClipboard,
  handleDelete,
  pasteInternalClipboard,
  getInternalClipboardSnapshot,
  type InternalClipboardItem,
  type InternalClipboardSnapshot,
} from '../../shortcuts/actions';
import { createAutoBothTextSeed } from '../helpers/createAutoBothTextSeed';
import { revealPastedSelection } from '../helpers/revealPastedSelection';
import type { PasteContext, PasteViewport } from '../helpers/pastePlacement';
import { selectedNodeIdsEligibility } from '../../selection/projectSceneSelection';
import { materializeEngineGeometry } from '../../systems/SceneGeometryProjection';

const DEFAULT_IMAGE_SIZE_PX = 400;

/** Normalised drop / paste payload: produced by detection, consumed by placement. */
type Payload =
  | { kind: 'internal'; snapshot: InternalClipboardSnapshot }
  | { kind: 'design'; place: PlaceDesign }
  | { kind: 'svg-text'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'svg-file'; file: File }
  | { kind: 'image-file'; file: File };

type ExternalPayload = Exclude<Payload, { kind: 'internal' | 'design' }>;
type ExternalPlacement = { node: BaseNode; world: { x: number; y: number } };

const COMMIT_LABEL: Record<Exclude<Payload['kind'], 'design'>, string> = {
  internal: 'Paste',
  'svg-text': 'Add SVG',
  text: 'Add text',
  'svg-file': 'Add SVG',
  'image-file': 'Add image',
};

/**
 * Detect a payload from the OS clipboard items. Order:
 *   1. a design the product recognised (`design`)
 *   2. inline SVG markup pasted as text (text/plain or text/html starting with `<svg…>`)
 *   3. SVG file in the clipboard (image/svg+xml)
 *   4. any other image file
 *   5. text
 *
 * Returns `null` when nothing usable is present: the caller then falls
 * back to the in-memory internal clipboard (canvas-node copy). That
 * fallback is the "newer wins" pivot: an external copy populates the OS
 * clipboard so this function returns non-null and we paste external; a
 * canvas copy actively clears the OS clipboard so this returns null and
 * we paste internal.
 */
async function detectPaste(
  items: DataTransferItemList,
  design: Promise<PlaceDesign | null> | null,
): Promise<Payload | null> {
  // DataTransferItem objects are only valid during the synchronous part of
  // the paste event dispatch. Once we `await`, the browser invalidates
  // them and subsequent `.getAsString` / `.getAsFile` / `.type` reads return
  // empty/null. Capture everything we might need in one synchronous pass,
  // *then* await.
  const stringReads: {
    readonly type: 'text/plain' | 'text/html';
    readonly read: Promise<string>;
  }[] = [];
  let svgFile: File | null = null;
  let imgFile: File | null = null;
  for (const item of Array.from(items)) {
    if (item.kind === 'string') {
      if (item.type === 'text/plain' || item.type === 'text/html') {
        stringReads.push({
          type: item.type,
          read: new Promise<string>((resolve) => item.getAsString(resolve)),
        });
      }
    } else if (item.kind === 'file') {
      const f = item.getAsFile();
      if (!f) continue;
      if (item.type === SVG_MIME) svgFile ??= f;
      else if (isImageMime(item.type)) imgFile ??= f;
    }
  }

  const texts = await Promise.all(
    stringReads.map(async ({ type, read }) => ({ type, text: await read })),
  );
  const place = await design;
  if (place) return { kind: 'design', place };
  for (const { text } of texts) {
    if (looksLikeSvgMarkup(text)) return { kind: 'svg-text', text };
  }

  if (svgFile) return { kind: 'svg-file', file: svgFile };
  if (imgFile) return { kind: 'image-file', file: imgFile };
  const plainText = texts.find(
    ({ type, text }) => type === 'text/plain' && text.length > 0,
  )?.text;
  if (plainText !== undefined) return { kind: 'text', text: plainText };

  const html = texts.find(
    ({ type, text }) => type === 'text/html' && text.length > 0,
  )?.text;
  if (html !== undefined) {
    const text = new DOMParser().parseFromString(html, 'text/html').body
      .textContent;
    if (text !== null && text.length > 0) return { kind: 'text', text };
  }
  return null;
}

/** Detect a payload from a single dropped file. */
function detectDrop(file: File): ExternalPayload | null {
  if (isSvgFile(file)) return { kind: 'svg-file', file };
  if (isImportableImageFile(file)) return { kind: 'image-file', file };
  return null;
}

/** Bound document adapter shared by every ordinary and split canvas. */
export interface ClipboardPreparedPaste {
  readonly items: readonly InternalClipboardItem[];
  /** Called within the existing single target commit, before any scene writes. */
  stageResources(): void;
}

export interface ClipboardTransferPort {
  capture(
    state: CanvasStateProvider,
    items: readonly InternalClipboardItem[],
    sourceNodeIds: ReadonlyMap<string, string>,
  ): unknown;
  preparePaste(
    state: CanvasStateProvider,
    snapshot: unknown,
  ): ClipboardPreparedPaste | Promise<ClipboardPreparedPaste>;
}

interface CanvasRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The system clipboard's text, as the paste event gave it. */
export interface PastedText {
  readonly html: string;
  readonly plain: string;
}

/**
 * Places a design recognised in a paste, over time. Answers its root ids, none when it was given
 * up; reports its own failures. `signal` aborts once the canvas is gone.
 */
export type PlaceDesign = (at: {
  readonly pageId: string;
  /** Where the design's middle goes, in world units. */
  readonly center: { readonly x: number; readonly y: number };
  readonly signal: AbortSignal;
}) => Promise<readonly string[]>;

export interface ClipboardHandlerOptions {
  /**
   * Whether a paste is another tool's design, asked while the paste event is
   * handled; `null` leaves the paste to the canvas.
   */
  readDesign?: (pasted: PastedText) => Promise<PlaceDesign | null> | null;
  /**
   * The part of the canvas no panel covers, in CSS px from the canvas's own
   * corner. A design lands in its middle; without it, in the whole canvas's.
   */
  uncoveredRect?: () => CanvasRect;
  clipboardTransfer?: ClipboardTransferPort;
  stageImagePaint?: (file: File) => Promise<ImagePaint>;
  /**
   * Keep a pasted or dropped raster image with the document and answer the
   * key a new image node points at, with the size it was kept at. Without it
   * the node carries a data URL of the file as it is.
   */
  stageImage?: (file: File) => Promise<StagedImage>;
  /**
   * A pasted or dropped file could not be added. A drop reports its first
   * failure once the files it could add are on the canvas.
   */
  onExternalError?: (error: unknown, action: 'paste' | 'drop') => void;
}

/** A raster image kept with the document, as `stageImage` answers it. */
export interface StagedImage {
  readonly key: string;
  readonly width: number;
  readonly height: number;
}

export class ClipboardHandler extends BaseInputHandler {
  readonly name = 'clipboard';
  readonly priority = 0;
  private readonly options: ClipboardHandlerOptions;
  private imagePasteRevision = 0;
  private readonly gone = new AbortController();

  private onCopy!: (e: ClipboardEvent) => void;
  private onCut!: (e: ClipboardEvent) => void;
  private onPaste!: (e: ClipboardEvent) => Promise<void>;
  private onDrop!: (e: DragEvent) => Promise<void>;
  private onDragOver!: (e: DragEvent) => void;

  constructor(options: ClipboardHandlerOptions = {}) {
    super();
    this.options = options;
  }

  isActiveInMode(_mode: InteractionMode): boolean {
    return true;
  }
  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    return false;
  }
  onPointerDown(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerMove(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}
  onPointerUp(_event: PointerEvent, _canvas: HTMLCanvasElement): void {}

  init(context: SharedEngineContext): void {
    super.init(context);

    this.onCopy = (e: ClipboardEvent): void => {
      if (
        !context.interactionTasks.canStart() ||
        context.state.acceptsCommands?.() === false
      )
        return;
      if (isInputOwnedEvent(e)) return;
      const state = context.state.captureOperationState
        ? context.state.captureOperationState()
        : context.state;
      if (!state) return;
      const selection = selectedNodeIdsEligibility(state.getSelection());
      if (!selection.eligible || selection.values.length === 0) return;

      // Freeze an independent authored snapshot, then wipe the OS clipboard:
      // overwriting it with an empty text/plain entry ensures the *next*
      // paste sees "nothing external" and falls back to internalClipboard.
      // Without this, an earlier external copy would still be visible in
      // the OS clipboard and shadow the canvas copy on paste.
      //
      // TODO(text-node): when the selection is a single text node, write
      // its text content as text/plain instead of clearing. That's the
      // common text-node copy behaviour. Wider "Copy as SVG" / "Copy as
      // PNG" stay as explicit menu actions, not as automatic behaviour on
      // every Cmd+C.
      if (!this.capture(state, selection.values)) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', '');
    };

    this.onCut = (e: ClipboardEvent): void => {
      if (
        !context.interactionTasks.canStart() ||
        context.state.acceptsCommands?.() === false
      )
        return;
      if (isInputOwnedEvent(e)) return;
      const state = context.state.captureOperationState
        ? context.state.captureOperationState({ snapshotSelection: true })
        : context.state;
      if (!state) return;
      const selection = selectedNodeIdsEligibility(state.getSelection());
      if (!selection.eligible || selection.values.length === 0) return;

      if (
        !resolveSelectionEditDecision(
          state.getSelection(),
          {
            pageId: state.getActivePageId(),
            graph: state.getGraph(),
            components: state.getComponentIndex(),
          },
          !state.isEditable(),
        ).enabled
      )
        return;
      if (!this.capture(state, selection.values)) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', '');
      void context.interactionTasks
        .track(
          submitCanvasCommand(context, state, () => {
            if (
              !resolveSelectionEditDecision(
                state.getSelection(),
                {
                  pageId: state.getActivePageId(),
                  graph: state.getGraph(),
                  components: state.getComponentIndex(),
                },
                !state.isEditable(),
              ).enabled
            )
              return;
            return handleDelete({ ...context, state });
          }),
        )
        .catch((error: unknown) => {
          console.error('[clipboard] cut failed:', error);
        });
    };

    this.onPaste = (e: ClipboardEvent): Promise<void> => {
      if (
        !context.interactionTasks.canStart() ||
        context.state.acceptsCommands?.() === false
      )
        return Promise.resolve();
      if (isInputOwnedEvent(e)) {
        return Promise.resolve();
      }
      // `preventDefault()` must be called synchronously during event
      // dispatch, at the first `await` below the function yields to
      // the event loop and the browser proceeds with the default paste
      // action, after which `preventDefault()` is a no-op. The canvas
      // has no meaningful default paste behaviour (it isn't a text
      // sink), so claiming the event up front is safe even when the
      // payload turns out to be null and we end up not placing anything.
      e.preventDefault();

      const state = context.state.captureOperationState
        ? context.state.captureOperationState({ snapshotSelection: true })
        : context.state;
      if (!state) return Promise.resolve();
      const generation = context.interactionTasks.capture();
      const imagePasteRevision = this.imagePasteRevision;
      const internalPayload = this.internalPayload();
      const world = this.worldAt(null, state);
      // What the user was looking at when they pasted.
      const view = this.visibleWorld(state);
      const uncovered = this.uncoveredWorld(state);
      // OS items expire after dispatch; start capture before command admission waits.
      const items = e.clipboardData?.items;
      const design = this.readDesign(e.clipboardData);
      const detected = (
        items ? detectPaste(items, design) : Promise.resolve(null)
      ).then(
        (payload) => ({ ok: true as const, payload }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      return context.interactionTasks
        .track(
          submitCanvasCommand(context, state, async () => {
            try {
              const external = await detected;
              if (!external.ok) throw external.error;
              if (!context.interactionTasks.isCurrent(generation)) return;
              const payload: Payload | null =
                external.payload ?? internalPayload;
              if (!payload) return;
              if (payload.kind === 'design') {
                // Not awaited: it takes seconds, and later commands go on.
                if (state.isEditable())
                  void this.placeDesign(
                    payload.place,
                    uncovered,
                    generation,
                    state,
                  );
                return;
              }
              await this.placePayload(
                payload,
                world,
                view,
                generation,
                state,
                imagePasteRevision,
              );
            } catch (err) {
              console.error('[clipboard] placePayload threw:', err);
              this.options.onExternalError?.(err, 'paste');
            }
          }),
        )
        .then(() => undefined);
    };

    this.onDrop = (e: DragEvent): Promise<void> => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files ?? []).filter(detectDrop);
      return this.dropFiles(
        files.map((file) => async () => file),
        e,
      );
    };

    this.onDragOver = (e: DragEvent): void => {
      e.preventDefault();
    };

    window.addEventListener('copy', this.onCopy);
    window.addEventListener('cut', this.onCut);
    window.addEventListener('paste', this.onPaste);
    context.canvas.addEventListener('drop', this.onDrop);
    context.canvas.addEventListener('dragover', this.onDragOver);
  }

  /** Retire unfinished image preparation without changing its queue position. */
  cancelPendingImagePastes(): void {
    this.imagePasteRevision += 1;
  }

  /** Commit files from either the canvas's DOM drop or a platform file drop. */
  async dropFiles(
    files:
      | readonly (() => Promise<File>)[]
      | (() => Promise<readonly (() => Promise<File>)[]>),
    point: Readonly<{ clientX: number; clientY: number }>,
  ): Promise<void> {
    const context = this.context;
    if (
      (typeof files !== 'function' && !files.length) ||
      !context.interactionTasks.canStart() ||
      context.state.acceptsCommands?.() === false ||
      !context.state.isEditable()
    )
      return;
    const state = context.state.captureOperationState
      ? context.state.captureOperationState({ snapshotSelection: true })
      : context.state;
    if (!state) return;
    const generation = context.interactionTasks.capture();
    const world = this.worldAt(point, state);
    const viewport = state.getViewport();
    const step = screenDistanceToWorld(24, viewport);
    const imageSize = screenDistanceToWorld(DEFAULT_IMAGE_SIZE_PX, viewport);
    await context.interactionTasks.track(
      submitCanvasCommand(context, state, async () => {
        const placements: ExternalPlacement[] = [];
        let label = 'Add images';
        let failure: { error: unknown } | null = null;
        for (const read of typeof files === 'function'
          ? await files()
          : files) {
          if (!context.interactionTasks.isCurrent(generation)) return;
          try {
            const payload = detectDrop(await read());
            if (!payload) continue;
            if (!context.interactionTasks.isCurrent(generation)) return;
            const node = await this.payloadToNode(payload, state, imageSize);
            const offset = placements.length * step;
            placements.push({
              node,
              world: { x: world.x + offset, y: world.y + offset },
            });
            label = COMMIT_LABEL[payload.kind];
          } catch (error) {
            failure ??= { error };
            console.error('[clipboard] file drop failed:', error);
          }
        }
        if (!context.interactionTasks.isCurrent(generation)) return;
        if (placements.length > 0)
          await this.commitExternalNodes(
            placements.length === 1 ? label : 'Add images',
            placements,
            state,
          );
        if (failure) this.options.onExternalError?.(failure.error, 'drop');
      }),
    );
  }

  private capture(state: CanvasStateProvider, ids: readonly string[]): boolean {
    try {
      captureInternalClipboard(state.getGraph(), ids, (items, sourceNodeIds) =>
        this.options.clipboardTransfer?.capture(state, items, sourceNodeIds),
      );
      return true;
    } catch (error) {
      console.error('[clipboard] capture failed:', error);
      return false;
    }
  }

  private internalPayload(): Payload | null {
    const snapshot = getInternalClipboardSnapshot();
    return snapshot.items.length > 0 ? { kind: 'internal', snapshot } : null;
  }

  /**
   * World-space landing point. `null` → canvas centre (paste path, which has
   * no cursor). Otherwise → the event's cursor position, in world coords.
   */
  private worldAt(
    e: { clientX: number; clientY: number } | null,
    state: CanvasStateProvider = this.context.state,
  ): {
    x: number;
    y: number;
  } {
    const rect = this.context.canvas.getBoundingClientRect();
    const viewport = state.getViewport();
    const x = e ? e.clientX - rect.left : rect.width / 2;
    const y = e ? e.clientY - rect.top : rect.height / 2;
    return screenToWorld(x, y, viewport);
  }

  /**
   * The world rectangle the canvas shows, and its centre; `undefined` while
   * the canvas has no size, when nothing can be judged off-screen.
   */
  private visibleWorld(
    state: CanvasStateProvider,
    rect: CanvasRect = this.canvasRect(),
  ): PasteViewport | undefined {
    if (rect.width <= 0 || rect.height <= 0) return undefined;
    const viewport = state.getViewport();
    const topLeft = screenToWorld(rect.x, rect.y, viewport);
    const bottomRight = screenToWorld(
      rect.x + rect.width,
      rect.y + rect.height,
      viewport,
    );
    return {
      bounds: {
        x: topLeft.x,
        y: topLeft.y,
        width: bottomRight.x - topLeft.x,
        height: bottomRight.y - topLeft.y,
      },
      center: screenToWorld(
        rect.x + rect.width / 2,
        rect.y + rect.height / 2,
        viewport,
      ),
    };
  }

  /** {@link visibleWorld}, of the part no panel covers. */
  private uncoveredWorld(
    state: CanvasStateProvider,
  ): PasteViewport | undefined {
    return this.visibleWorld(state, this.options.uncoveredRect?.());
  }

  private canvasRect(): CanvasRect {
    const { width, height } = this.context.canvas.getBoundingClientRect();
    return { x: 0, y: 0, width, height };
  }

  private async payloadToNode(
    payload: ExternalPayload,
    state: CanvasStateProvider,
    imageSize?: number,
  ): Promise<BaseNode> {
    switch (payload.kind) {
      case 'svg-text': {
        const { tree } = await parseSvg(payload.text);
        return tree;
      }
      case 'svg-file': {
        const text = await payload.file.text();
        const { tree } = await parseSvg(text);
        return tree;
      }
      case 'image-file': {
        const stageImage = this.options.stageImage;
        const { src, width, height } = stageImage
          ? await stageImage(payload.file).then(({ key, ...size }) => ({
              src: key,
              ...size,
            }))
          : {
              ...(await getImageDimensions(payload.file)),
              src: await readFileAsDataURL(payload.file),
            };
        const maxSize =
          imageSize ??
          screenDistanceToWorld(DEFAULT_IMAGE_SIZE_PX, state.getViewport());
        // The 0,0 position is overwritten by insertAtWorldPoint; we just need
        // a correctly-sized image node here.
        return createImageNode(src, width, height, 0, 0, maxSize);
      }
      case 'text':
        return createAutoBothTextSeed({
          x: 0,
          y: 0,
          creationProperties: state.getCreationProperties('text'),
          textContent: payload.text,
        });
    }
  }

  private readDesign(
    data: DataTransfer | null,
  ): Promise<PlaceDesign | null> | null {
    if (!data || !this.options.readDesign) return null;
    return this.options.readDesign({
      html: data.getData('text/html'),
      plain: data.getData('text/plain'),
    });
  }

  private async placeDesign(
    place: PlaceDesign,
    view: PasteViewport | undefined,
    generation: number,
    pasted: CanvasStateProvider,
  ): Promise<void> {
    const center = view?.center ?? this.worldAt(null, pasted);
    const pageId = pasted.getActivePageId();
    const { signal } = this.gone;
    const ids = await place({ pageId, center, signal });
    const { state, interactionTasks } = this.context;
    if (
      ids.length === 0 ||
      signal.aborted ||
      !interactionTasks.isCurrent(generation) ||
      state.getActivePageId() !== pageId
    )
      return;
    // Whatever the user selected while it was being prepared stays selected.
    if (isSameSelection(state, pasted)) state.select(nodeSceneTargets(ids));
    this.revealPasted(ids, view, this.uncoveredWorld(state), generation, state);
  }

  private async placePayload(
    payload: Exclude<Payload, { kind: 'design' }>,
    world: { x: number; y: number },
    view: PasteViewport | undefined,
    generation: number,
    state: CanvasStateProvider,
    imagePasteRevision: number,
  ): Promise<void> {
    if (payload.kind === 'internal') {
      const selection = selectedNodeIdsEligibility(state.getSelection());
      const paste: PasteContext = {
        selectedIds: selection.eligible ? selection.values : [],
        viewport: view,
      };
      const prepared =
        payload.snapshot.transfer === undefined
          ? { items: payload.snapshot.items, stageResources() {} }
          : await this.options.clipboardTransfer?.preparePaste(
              state,
              payload.snapshot.transfer,
            );
      if (!prepared)
        throw new Error('Clipboard transfer requires a bound target document');
      if (!this.context.interactionTasks.isCurrent(generation)) return;
      // A large paste lands hidden and shows at once, under one label the
      // product can tell the user about while it is being prepared.
      const size = prepared.items.reduce(
        (total, item) =>
          total + (item.kind === 'subtree' ? item.nodes.length : 1),
        0,
      );
      const landing =
        size >= LANDING_MIN_NODES
          ? this.context.landings?.beginLanding({
              pageId: state.getActivePageId(),
              label: PASTE_LANDING_LABEL,
            })
          : undefined;
      let pasted: string[] = [];
      try {
        await state.commit(COMMIT_LABEL.internal, () => {
          prepared.stageResources();
          pasted = pasteInternalClipboard(
            { ...this.context, state },
            prepared.items,
            paste,
            (rootIds) => landing?.claim(rootIds),
          );
          if (pasted.length > 0) state.select(nodeSceneTargets(pasted));
        });
        landing?.end();
      } catch (error) {
        landing?.cancel();
        throw error;
      }
      this.revealPasted(
        pasted,
        view,
        this.visibleWorld(state),
        generation,
        state,
      );
      return;
    }
    const isImagePasteCurrent = () =>
      imagePasteRevision === this.imagePasteRevision &&
      this.context.interactionTasks.isCurrent(generation);
    if (payload.kind === 'image-file') {
      if (!isImagePasteCurrent()) return;
      if (
        await this.pasteImageAsSelectedFill(
          payload.file,
          state,
          isImagePasteCurrent,
        )
      )
        return;
    }
    const node = await this.payloadToNode(payload, state);
    if (payload.kind === 'image-file' && !isImagePasteCurrent()) return;
    await this.commitExternalNodes(
      COMMIT_LABEL[payload.kind],
      [{ node, world }],
      state,
    );
    this.revealPasted(
      [node.id],
      view,
      this.visibleWorld(state),
      generation,
      state,
    );
  }

  /**
   * Bring what a paste wrote into view, once it is written. Not when the user
   * moved or zoomed the view since pasting (the paste may have waited on the
   * clipboard or on a transfer meanwhile): their view wins.
   */
  private revealPasted(
    ids: readonly string[],
    view: PasteViewport | undefined,
    current: PasteViewport | undefined,
    generation: number,
    state: CanvasStateProvider,
  ): void {
    if (!ids.length || !view) return;
    if (!this.context.interactionTasks.isCurrent(generation)) return;
    if (!current || !sameBounds(current.bounds, view.bounds)) return;
    const next = revealPastedSelection(
      state.getGraph(),
      ids,
      current,
      state.getViewport(),
    );
    if (next) state.setViewport(next);
  }

  private async pasteImageAsSelectedFill(
    file: File,
    state: CanvasStateProvider,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const stageImagePaint = this.options.stageImagePaint;
    if (!stageImagePaint) return false;

    const selection = selectedNodeIdsEligibility(state.getSelection());
    if (!selection.eligible || selection.values.length !== 1) return false;
    const nodeId = selection.values[0]!;
    if (state.getGraph().getNode(nodeId)?.components.fills === undefined) {
      return false;
    }

    const paint = await stageImagePaint(file);
    if (!isCurrent()) return true;
    await state.commit('Paste image as fill', (graph) => {
      graph.replaceCollectionItems(nodeId, 'fills', [
        { paint, opacity: 1, visible: true },
      ]);
    });
    return true;
  }

  private async commitExternalNodes(
    label: string,
    placements: readonly ExternalPlacement[],
    state: CanvasStateProvider,
  ): Promise<void> {
    await state.commit(label, () => {
      const graph = state.getGraph();
      for (const { node, world } of placements) {
        insertAtWorldPoint(graph, node, world.x, world.y);
        const parent = graph.getParent(node.id);
        if (parent && hasAutoLayout(parent)) {
          materializeEngineGeometry(this.context, graph, [node.id]);
        }
      }
      state.select(nodeSceneTargets(placements.map(({ node }) => node.id)));
    });
  }

  destroy(): void {
    this.gone.abort();
    window.removeEventListener('cut', this.onCut);
    window.removeEventListener('copy', this.onCopy);
    window.removeEventListener('paste', this.onPaste);
    this.context.canvas.removeEventListener('drop', this.onDrop);
    this.context.canvas.removeEventListener('dragover', this.onDragOver);
  }
}

function isSameSelection(
  a: CanvasStateProvider,
  b: CanvasStateProvider,
): boolean {
  const [now, before] = [a, b].map((state) => {
    const selection = selectedNodeIdsEligibility(state.getSelection());
    return selection.eligible ? selection.values : null;
  });
  return (
    !!now &&
    !!before &&
    now.length === before.length &&
    now.every((id, at) => id === before[at])
  );
}

function sameBounds(a: Bounds, b: Bounds): boolean {
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  );
}
