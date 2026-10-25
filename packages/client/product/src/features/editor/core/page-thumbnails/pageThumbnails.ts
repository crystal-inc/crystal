import type { WorkspaceDoc } from '@repo/workspace';
import { createBrowserPageThumbnailRenderer } from '@/features/workspace-preview/generation/WebWorkspacePreviewRenderer';
import { workspacePreviewViewport } from '@/features/workspace-preview/generation/workspacePreviewViewport';
import { resolveWorkSurfaceColor } from '@/shared/work-surface';
import type { Theme } from '@/shared/types/theme';
import { cssToRgb24 } from '@repo/paint';
import { readEditorExportChannel } from '../engine/editorExportCapability';
import { effectivePageCanvasBackground } from '../pages/pageCanvasBackground';
import { useActivePageStore } from '../stores/activePage';
import { useCanvasPreferencesStore } from '../stores/canvasPreferences';
import { pageLayoutSketch } from '../editor-space/pageLayoutSketch';
import { getPageThumbnailStore } from './pageThumbnailStore';

export interface PageThumbnail {
  readonly url: string;
  /** Width over height of the picture. */
  readonly aspect: number;
}

/** Quiet time after a page's last change before its picture is baked again. */
const BAKE_DELAY_MS = 2500;
/** Pages already pictured from an earlier session are refreshed later still. */
const REFRESH_DELAY_MS = 15000;
/** A page that never stops changing is still baked this long after it began. */
const MAX_WAIT_MS = 10000;
const THUMBNAIL_WIDTH = 720;
/** The split picker's card shape (16:10), so a picture fills its card
 *  exactly instead of being cropped to it. */
const THUMBNAIL_ASPECT = 16 / 10;
const FILL_RATIO = 0.92;
const MAX_SCALE = 2;

/**
 * The pictures of one open document's pages, kept ready so the split picker
 * shows them at once. The page on the main canvas is photographed from that
 * live canvas — no second renderer, nothing to load — once it stops
 * changing; a page not shown yet goes through the same offscreen bake as
 * workspace cards. Both are painted on the page's own canvas colour and kept
 * on this device, so reopening the file shows them before anything bakes. Owner: the editor of that document;
 * valid until the page changes (re-baked); bounded by the document's pages.
 */
export function createPageThumbnails(doc: WorkspaceDoc, theme: () => Theme) {
  const pictures = new Map<string, PageThumbnail>();
  const listeners = new Set<() => void>();
  const dirty = new Set<string>();
  let snapshot: ReadonlyMap<string, PageThumbnail> = new Map();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dueBy: number | null = null;
  let baking = false;
  let disposed = false;
  let renderer: ReturnType<typeof createBrowserPageThumbnailRenderer> | null =
    null;

  const publish = () => {
    snapshot = new Map(pictures);
    for (const listener of listeners) listener();
  };
  const set = (pageId: string, picture: PageThumbnail) => {
    const previous = pictures.get(pageId);
    if (previous) URL.revokeObjectURL(previous.url);
    pictures.set(pageId, picture);
    publish();
  };
  const schedule = (delay: number) => {
    if (disposed) return;
    const now = Date.now();
    dueBy ??= now + Math.max(delay, MAX_WAIT_MS);
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(
      () => void bake(),
      Math.max(0, Math.min(delay, dueBy - now)),
    );
  };
  const markDirty = (pageId: string, delay = BAKE_DELAY_MS) => {
    dirty.add(pageId);
    schedule(delay);
  };

  const bake = async () => {
    timer = null;
    dueBy = null;
    if (disposed || baking || dirty.size === 0) return;
    baking = true;
    try {
      const pages = [...dirty].filter((id) => doc.getPage(id));
      dirty.clear();
      let captured: ReturnType<WorkspaceDoc['captureSnapshot']> | null = null;
      for (const pageId of pages) {
        if (disposed) return;
        const graph = doc.getPage(pageId)?.sceneGraph;
        const sketch = graph ? pageLayoutSketch(graph) : null;
        if (!sketch) {
          // An empty page has nothing to picture.
          const previous = pictures.get(pageId);
          if (previous) {
            URL.revokeObjectURL(previous.url);
            pictures.delete(pageId);
            publish();
          }
          void getPageThumbnailStore()?.remove(doc.id, pageId);
          continue;
        }
        const aspect = THUMBNAIL_ASPECT;
        const width = THUMBNAIL_WIDTH;
        const height = Math.round(THUMBNAIL_WIDTH / aspect);
        const background = pageBackground(pageId);
        try {
          const live = await photographLive(pageId, width, height, background);
          let asset = live;
          if (!asset) {
            renderer ??= createBrowserPageThumbnailRenderer();
            captured ??= doc.captureSnapshot();
            asset = await renderer.render({
              snapshot: captured,
              pageId,
              width,
              height,
              fillRatio: FILL_RATIO,
              maxScale: MAX_SCALE,
              background,
            });
          }
          if (disposed) return;
          const bytes = asset.bytes;
          set(pageId, {
            url: URL.createObjectURL(
              new Blob([bytes as BlobPart], { type: asset.mimeType }),
            ),
            aspect,
          });
          void getPageThumbnailStore()?.write({
            workspaceId: doc.id,
            pageId,
            savedAt: Date.now(),
            aspect,
            mimeType: asset.mimeType,
            bytes,
          });
        } catch {
          // A page that cannot be baked keeps its previous picture.
        }
      }
    } catch {
      // No offscreen renderer on this host: the picker keeps its sketches.
    } finally {
      baking = false;
      if (dirty.size > 0) schedule(BAKE_DELAY_MS);
    }
  };

  /** What the page's canvas is painted with, so its picture matches it. */
  const pageBackground = (pageId: string) =>
    resolveWorkSurfaceColor(
      effectivePageCanvasBackground(
        doc.getPage(pageId),
        useCanvasPreferencesStore.getState().background,
      ).color,
      theme(),
    );

  /**
   * The page photographed from the main canvas, when that canvas is showing
   * it right now; `null` otherwise, or when the canvas cannot export.
   */
  const photographLive = async (
    pageId: string,
    width: number,
    height: number,
    background: string,
  ) => {
    const channel = readEditorExportChannel();
    const graph = doc.getPage(pageId)?.sceneGraph;
    if (
      !channel?.exportRegion ||
      !graph ||
      useActivePageStore.getState().activePageId !== pageId
    )
      return null;
    const result = await channel.exportRegion({
      viewport: workspacePreviewViewport(graph, {
        width,
        height,
        fillRatio: FILL_RATIO,
        maxScale: MAX_SCALE,
      }),
      width,
      height,
      dpr: 1,
      background: cssToRgb24(background),
    });
    return result.ok ? { bytes: result.bytes, mimeType: 'image/jpeg' } : null;
  };

  // Every page: a change re-bakes it once it has settled.
  const watched = new Map<string, () => void>();
  const watchPages = () => {
    const ids = new Set(doc.getPages().map((page) => page.id));
    for (const [id, stop] of watched)
      if (!ids.has(id)) {
        stop();
        watched.delete(id);
        const previous = pictures.get(id);
        if (previous) {
          URL.revokeObjectURL(previous.url);
          pictures.delete(id);
          publish();
        }
      }
    for (const id of ids) {
      if (watched.has(id)) continue;
      const graph = doc.getPage(id)?.sceneGraph;
      if (!graph) continue;
      watched.set(
        id,
        graph.subscribeAll(() => markDirty(id)),
      );
      // A page with no picture yet is baked at once, not after the quiet time.
      if (!pictures.has(id)) markDirty(id, 0);
    }
  };
  const stopPages = doc.subscribePages(watchPages);
  // The page the main canvas moves to can be photographed live: picture it
  // once it has drawn, and keep it fresh while it is shown.
  const stopActive = useActivePageStore.subscribe((state, previous) => {
    const id = state.activePageId;
    if (id && id !== previous.activePageId && doc.getPage(id))
      markDirty(id, pictures.has(id) ? BAKE_DELAY_MS : 600);
  });

  // What this device kept from before shows at once; anything missing or
  // possibly changed elsewhere is baked once the editor is quiet.
  void (async () => {
    const stored = (await getPageThumbnailStore()?.readAll(doc.id)) ?? [];
    if (disposed) return;
    for (const row of stored) {
      if (!doc.getPage(row.pageId) || pictures.has(row.pageId)) continue;
      pictures.set(row.pageId, {
        url: URL.createObjectURL(
          new Blob([row.bytes as BlobPart], { type: row.mimeType }),
        ),
        aspect: row.aspect,
      });
    }
    publish();
    for (const row of stored)
      if (!doc.getPage(row.pageId)) continue;
      // A picture kept in another shape is rebaked at once.
      else if (row.aspect !== THUMBNAIL_ASPECT) markDirty(row.pageId, 0);
      else markDirty(row.pageId, REFRESH_DELAY_MS);
    watchPages();
  })();

  return {
    getSnapshot: () => snapshot,
    /** Someone is looking at the pictures: bake whatever is waiting now. */
    prioritize() {
      if (dirty.size > 0) {
        dueBy = null;
        schedule(0);
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      stopPages();
      stopActive();
      for (const stop of watched.values()) stop();
      watched.clear();
      for (const picture of pictures.values()) URL.revokeObjectURL(picture.url);
      pictures.clear();
      listeners.clear();
      void renderer?.destroy();
    },
  };
}
export type PageThumbnails = ReturnType<typeof createPageThumbnails>;

const byDocument = new WeakMap<
  WorkspaceDoc,
  { thumbnails: PageThumbnails; holders: number }
>();
const attachListeners = new Set<() => void>();
const EMPTY: ReadonlyMap<string, PageThumbnail> = new Map();

/** The pictures of an open document's pages, while its editor is mounted. */
export function pageThumbnailsFor(doc: WorkspaceDoc): PageThumbnails | null {
  return byDocument.get(doc)?.thumbnails ?? null;
}

/**
 * Listen to `doc`'s page pictures, including their arrival: a reader can
 * mount before the editor starts keeping them.
 */
export function subscribePageThumbnails(
  doc: WorkspaceDoc,
  listener: () => void,
): () => void {
  let release = byDocument.get(doc)?.thumbnails.subscribe(listener);
  const onAttach = () => {
    release?.();
    release = byDocument.get(doc)?.thumbnails.subscribe(listener);
    listener();
  };
  attachListeners.add(onAttach);
  return () => {
    attachListeners.delete(onAttach);
    release?.();
  };
}

/** The current pictures of `doc`'s pages; empty until they are kept. */
export function readPageThumbnails(
  doc: WorkspaceDoc,
): ReadonlyMap<string, PageThumbnail> {
  return byDocument.get(doc)?.thumbnails.getSnapshot() ?? EMPTY;
}

/**
 * Keep `doc`'s page pictures ready while anything holds them; the editor
 * mounts more than one holder for one document, so the last release stops them.
 */
export function attachPageThumbnails(
  doc: WorkspaceDoc,
  theme: () => Theme,
): () => void {
  let entry = byDocument.get(doc);
  if (!entry) {
    entry = { thumbnails: createPageThumbnails(doc, theme), holders: 0 };
    byDocument.set(doc, entry);
    for (const listener of [...attachListeners]) listener();
  }
  const held = entry;
  held.holders++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--held.holders > 0) return;
    if (byDocument.get(doc) === held) byDocument.delete(doc);
    held.thumbnails.dispose();
    for (const listener of [...attachListeners]) listener();
  };
}
