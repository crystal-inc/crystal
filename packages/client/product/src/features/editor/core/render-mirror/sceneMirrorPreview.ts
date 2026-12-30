import {
  replaySceneMirror,
  sceneMirrorViewport,
} from '@repo/renderer/render-core/mirror';
import type { ViewportState } from '@repo/engine/geometry';
import {
  loadSceneMirrorViewer,
  type SceneMirrorViewer,
} from '@/features/editor/core/render-core/loadSceneMirrorViewer';
import { subscribeOpeningProgress } from '../opening/openingProgress';
import {
  whenSceneMirrorStore,
  type SceneMirrorFrame,
} from './sceneMirrorStore';

/**
 * How long a picture outlives the last placeholder showing it. The loading
 * surface and the editor's own canvas placeholder are separate trees, so one
 * unmounts just before the other mounts; the picture moves between them.
 */
const RELEASE_AFTER_MS = 3000;
/** How soft the picture is while the file loads, in CSS px. */
const PICTURE_BLUR_PX = 10;
/** How long opening waits for the account's store before showing the placeholder. */
const STORE_WAIT_MS = 2000;

/**
 * Where the canvas will open the file (`resolveMainOpening`), read before the
 * document has loaded. The picture is shown only of that page, through the
 * camera this device last showed it with, and not at all without one.
 */
export interface SceneMirrorOpening {
  /**
   * The page the opening names (a Space's), or `undefined` for the file's
   * first page, which only the document can name: a picture then stands for
   * it only when it was kept as the first page.
   */
  readonly pageId: string | undefined;
  readonly cameras: Readonly<Record<string, ViewportState>>;
}

interface Preview {
  readonly workspaceId: string;
  readonly opening: SceneMirrorOpening | null;
  /** The page the picture is of, once read. */
  pageId: string | null;
  /**
   * The page Main opens on, once the document has named it
   * (`confirmSceneMirrorPage`); `undefined` until then.
   */
  openedOn: string | null | undefined;
  readonly canvas: HTMLCanvasElement;
  viewer: SceneMirrorViewer | null;
  /** CSS-pixel camera used by the last raster, and the camera Main shows now. */
  camera: ViewportState | null;
  live: ViewportState | null;
  frame: SceneMirrorFrame | null;
  /** The canvas colour of the picture, 0xRRGGBB. */
  canvasColor: number | null;
  container: HTMLElement | null;
  resize: ResizeObserver | null;
  releaseTimer: ReturnType<typeof setTimeout> | null;
  readonly signal: AbortSignal;
  readonly stop: () => void;
  disposed: boolean;
}

let current: Preview | null = null;

/**
 * Per file: settles once its picture is on screen, or known to be absent. Hosted
 * acquisition allows the picture to reach the screen first. An admitted
 * local journal loads independently of the preview.
 */
const readiness = new Map<
  string,
  { promise: Promise<void>; resolve: () => void }
>();

function readinessFor(workspaceId: string) {
  let entry = readiness.get(workspaceId);
  if (!entry) {
    let resolve!: () => void;
    const promise = new Promise<void>((settle) => {
      resolve = settle;
    });
    entry = { promise, resolve };
    readiness.set(workspaceId, entry);
  }
  return entry;
}

/**
 * Settles once the frame drawn now has been presented: a frame's animation
 * callbacks run BEFORE it is painted, so the second one, and a task after
 * it, is the first point at which the previous frame is on screen.
 */
const presented = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() =>
      requestAnimationFrame(() => setTimeout(resolve, 0)),
    ),
  );

/**
 * Wait, at most `budgetMs`, for this device's picture of `workspaceId` to be
 * on screen (or known absent) before the document starts loading.
 */
export function sceneMirrorHeadStart(
  workspaceId: string,
  budgetMs = 1500,
): Promise<void> {
  // In a hidden webview the two presentation frames can be suspended.
  // Stop waiting for the picture, but keep it available on return.
  if (current?.workspaceId !== workspaceId || document.hidden)
    return Promise.resolve();
  return new Promise<void>((resolve) => {
    // Readiness can settle long after the budget ended the wait, even once the
    // document is gone: ending it again does nothing and never reads the DOM.
    const listening = new AbortController();
    const finish = () => {
      clearTimeout(timer);
      listening.abort();
      resolve();
    };
    const timer = setTimeout(finish, budgetMs);
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) finish();
      },
      { signal: listening.signal },
    );
    void readinessFor(workspaceId).promise.then(finish);
  });
}

function dispose(preview: Preview): void {
  if (preview.disposed) return;
  preview.disposed = true;
  preview.stop();
  readinessFor(preview.workspaceId).resolve();
  readiness.delete(preview.workspaceId);
  if (preview.releaseTimer !== null) clearTimeout(preview.releaseTimer);
  preview.resize?.disconnect();
  preview.viewer?.teardown();
  leave(preview);
  preview.canvas.remove();
  if (current === preview) current = null;
}

/**
 * Lay the picture over the box its camera was recorded through, wherever the
 * placeholder holding it sits: the loading surface's canvas pane is inset from
 * the editor's canvas, and the container clips what falls outside it.
 */
function place(preview: Preview): void {
  const { canvas, container, frame } = preview;
  if (!container || !frame) return;
  const box = container.getBoundingClientRect();
  canvas.style.left = `${frame.x - box.x}px`;
  canvas.style.top = `${frame.y - box.y}px`;
  canvas.style.width = `${frame.width}px`;
  canvas.style.height = `${frame.height}px`;
}

/**
 * Paint the picture's own canvas behind it. A pan uncovers part of the box
 * and the blur leaves the picture's edges soft: without this, the colour of
 * the placeholder would show there, plainly light under a dark page.
 */
function paintBehind(preview: Preview): void {
  if (!preview.container || preview.canvasColor === null) return;
  preview.container.style.backgroundColor = `#${preview.canvasColor
    .toString(16)
    .padStart(6, '0')}`;
}

/** Take the picture's canvas colour out of the placeholder it leaves. */
function leave(preview: Preview): void {
  if (preview.container) preview.container.style.backgroundColor = '';
  preview.container = null;
}

/** Map the existing pixels to Main without asking the viewer to render again.
 * A world point w maps to a + s*w. From that image to b + t*w the
 * compositor therefore applies (b - a*t/s) + (t/s)*imagePoint.
 * The frame origin is already positioned by place(), outside this transform. */
function followCamera(preview: Preview, next: ViewportState): void {
  preview.live = next;
  const base = preview.camera;
  if (!base || !preview.viewer) return;
  const k = next.scale / base.scale;
  const x = next.x - base.x * k;
  const y = next.y - base.y * k;
  preview.canvas.style.transform =
    k === 1 && x === 0 && y === 0
      ? ''
      : `translate(${x}px, ${y}px) scale(${k})`;
}

function show(preview: Preview): void {
  if (preview.signal.aborted) return;
  if (preview.viewer && preview.camera && preview.container) {
    place(preview);
    paintBehind(preview);
    // show measures the backing size from the DOM. A transformed bounding
    // rect would allocate a zoom-sized framebuffer on resize or handoff.
    preview.canvas.style.transform = '';
    preview.camera = preview.live ?? preview.camera;
    preview.viewer.show(sceneMirrorViewport(preview.camera));
    preview.canvas.style.opacity = '1';
  }
}

async function load(preview: Preview): Promise<void> {
  const ready = readinessFor(preview.workspaceId);
  try {
    const { opening } = preview;
    // Without a camera for the page the canvas opens, the picture cannot
    // stand where the canvas will: another page, or one this device has never
    // shown (the canvas frames it anew), shows the placeholder instead.
    if (
      opening === null ||
      (opening.pageId === undefined
        ? Object.keys(opening.cameras).length === 0
        : !opening.cameras[opening.pageId])
    )
      return;
    const store = await whenSceneMirrorStore(STORE_WAIT_MS);
    if (preview.signal.aborted) return;
    const stored = store ? await store.read(preview.workspaceId) : null;
    if (preview.signal.aborted || stored === null) return;
    const camera = opening.cameras[stored.pageId];
    const onOpeningPage =
      opening.pageId === undefined
        ? stored.firstPage === true
        : stored.pageId === opening.pageId;
    const contradicted =
      preview.openedOn !== undefined && preview.openedOn !== stored.pageId;
    if (!onOpeningPage || contradicted || !camera) return;
    preview.pageId = stored.pageId;
    let viewer: SceneMirrorViewer;
    try {
      // Sized to its frame before the viewer reads its backing size from it.
      preview.frame = stored.frame ?? null;
      place(preview);
      viewer = await loadSceneMirrorViewer(preview.canvas, preview.signal);
    } catch {
      // No picture: the placeholder underneath stays, as it always did.
      return;
    }
    if (preview.signal.aborted) {
      viewer.teardown();
      return;
    }
    const status = await replaySceneMirror(viewer, stored.recording).catch(
      () => -1,
    );
    if (preview.signal.aborted || status !== 0) {
      viewer.teardown();
      return;
    }
    preview.viewer = viewer;
    preview.camera = camera;
    preview.frame = stored.frame ?? null;
    preview.canvasColor = stored.recording.background?.[0] ?? null;
    show(preview);
    await presented();
  } finally {
    ready.resolve();
  }
}

/**
 * Show, inside `container`, this device's last picture of `workspaceId` while
 * the file opens, where the canvas will open it (`opening`, read once, by the
 * first placeholder to show it). Nothing appears when there is no such
 * picture; the caller's own placeholder shows through. Returns the detach.
 */
export function attachSceneMirrorPreview(
  workspaceId: string,
  container: HTMLElement,
  opening: () => SceneMirrorOpening | null,
): () => void {
  if (
    current &&
    (current.workspaceId !== workspaceId || current.signal.aborted)
  )
    dispose(current);
  let preview = current;
  if (preview === null) {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    // Hidden until it holds the picture, so it never flashes an empty surface.
    // Blurred for as long as it is shown: it is the file as it last looked,
    // standing in until the file itself is open, not something to read or
    // reach for while the loading bar is still filling.
    canvas.style.cssText = `position:absolute;inset:0;width:100%;height:100%;pointer-events:none;transform-origin:0 0;opacity:0;filter:blur(${PICTURE_BLUR_PX}px)`;
    // The loading surface hands its canvas to the editor. Only the live
    // paint (or abandonment), not that temporary detach, ends preview work.
    const controller = new AbortController();
    const off = subscribeOpeningProgress(workspaceId, (progress) => {
      const held =
        current?.signal === controller.signal && current.container !== null;
      // An attempt given up under a placeholder still holding the picture is
      // an earlier one that ends while the file opens again.
      if (progress === null ? held : !progress.done) return;
      controller.abort();
      // Keep the last pixels during the exit animation, without drawing.
      if (current?.signal === controller.signal && !held) dispose(current);
    });
    preview = {
      signal: controller.signal,
      stop: () => {
        off();
        controller.abort();
      },
      workspaceId,
      opening: opening(),
      pageId: null,
      openedOn: undefined,
      canvas,
      viewer: null,
      camera: null,
      live: null,
      frame: null,
      canvasColor: null,
      container: null,
      resize: null,
      releaseTimer: null,
      disposed: false,
    };
    current = preview;
    container.appendChild(canvas);
    preview.container = container;
    void load(preview);
  } else {
    if (preview.releaseTimer !== null) clearTimeout(preview.releaseTimer);
    preview.releaseTimer = null;
    leave(preview);
    container.appendChild(preview.canvas);
    preview.container = container;
  }
  const attached = preview;
  attached.resize?.disconnect();
  attached.resize = new ResizeObserver(() => show(attached));
  attached.resize.observe(container);
  show(attached);
  return () => {
    if (attached.container !== container) return;
    leave(attached);
    attached.resize?.disconnect();
    attached.resize = null;
    if (attached.signal.aborted) {
      dispose(attached);
      return;
    }
    attached.releaseTimer = setTimeout(
      () => dispose(attached),
      RELEASE_AFTER_MS,
    );
  };
}

/**
 * The document has named the page Main opens `workspaceId` on. A picture of
 * another page goes at once: chosen before the document loaded, it can be of
 * a page that has since moved down the list or that a Space no longer shows.
 */
export function confirmSceneMirrorPage(
  workspaceId: string,
  pageId: string | undefined,
  camera?: ViewportState,
): void {
  const preview = current;
  if (preview?.workspaceId !== workspaceId) return;
  preview.openedOn = pageId ?? null;
  if (preview.pageId !== null && preview.pageId !== pageId) {
    dispose(preview);
    return;
  }
  if (camera && pageId !== undefined) followCamera(preview, camera);
}
