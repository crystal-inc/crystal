/**
 * Dev-only document-read hook for automated end-to-end gesture verification.
 *
 * NOT a product feature — wired to `window.__designerDebug` only under
 * `import.meta.env.DEV` so a headless driver (the Playwright gesture gate)
 * can assert that a real gesture mutated the document. Every accessor resolves
 * the active page lazily from the store at call time, so it follows page
 * switches and reflects the live `WorkspaceDoc`, not a frozen snapshot.
 */
import type { WorkspaceDoc } from '@repo/workspace';
import type { BaseNode } from '@repo/engine/nodes';
import { useActivePageStore } from '../stores/activePage';
import { useSelectionStore } from '../stores/selection';
import { useViewportStore } from '../stores/viewport';
import { useToolStore } from '../stores/tools';
import { insertNode } from '../operations/insertNode';
import { sceneSelectionNodeIds } from '../selection/sceneSelection';

/**
 * Device-pixel reader off the active renderer's surface, set by `useCanvasEngine`
 * when render-core mounts (`setDevSamplePixel`). Null before the engine loads.
 * The e2e image-paint gate reads it to assert an image
 * node painted a real bitmap (non-background) on render-core.
 */
type SamplePixel = (
  x: number,
  y: number,
) => { r: number; g: number; b: number; a: number } | null;
let samplePixelImpl: SamplePixel | null = null;

/**
 * Synchronously drive render-core to a fully-painted (Full) frame, set by
 * `useCanvasEngine` alongside the sampler. Needed before a `samplePixel` read:
 * the GL surface uses `preserveDrawingBuffer: false`, so a sample taken when no
 * render happened this turn reads a cleared (black) buffer. Returns whether a
 * Full frame was reached. Null before the engine loads.
 */
type SettleRender = () => boolean;
let settleRenderImpl: SettleRender | null = null;

/** Wire (or clear) the render-core device-pixel sampler + settle for `__designerDebug`. */
export function setDevSamplePixel(
  sample: SamplePixel | null,
  settle: SettleRender | null = null,
): void {
  samplePixelImpl = sample;
  settleRenderImpl = settle;
}

/** A flat, JSON-safe projection of one node — what the driver asserts against. */
interface DebugNode {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  /** Plain-text concatenation of the text node's runs, when it carries text. */
  text?: string;
}

export interface DesignerDebug {
  /** Number of nodes on the active page (all nodes, any depth). */
  nodeCount: () => number;
  /** Selected node ids (session-local selection store). */
  selectedIds: () => string[];
  /** Flat projections of every node on the active page. */
  nodes: () => DebugNode[];
  /** One node's projection, or `null` if it doesn't exist. */
  node: (id: string) => DebugNode | null;
  /** Undo stack depth — proves a gesture produced exactly one entry. */
  undoDepth: () => number;
  /** Current camera (pan x/y + zoom scale) — lets the driver map world↔screen. */
  viewport: () => { x: number; y: number; scale: number };
  /** Reset the camera to the default (x:0, y:0, scale:1) for deterministic coords. */
  resetViewport: () => void;
  /** Active tool + sub-tool — confirms a keyboard tool switch landed. */
  activeTool: () => { tool: string; subTool: string | undefined };
  /**
   * Insert an image node at a fixed world box (the e2e image-paint gate). Returns
   * the created node id. The `src` is a data URL; the render-core asset push
   * decodes + uploads its bytes so the node paints a real bitmap.
   */
  insertImage: (
    src: string,
    box: { x: number; y: number; width: number; height: number },
  ) => Promise<string | null>;
  /**
   * Read one DEVICE pixel off the render-core surface at screen-space (x, y).
   * `null` before render-core loads. The image-paint gate
   * asserts a node's center pixel is a real (non-background) color.
   */
  samplePixel: (
    x: number,
    y: number,
  ) => { r: number; g: number; b: number; a: number } | null;
  /**
   * Drive render-core to a fully-painted frame so the next `samplePixel` reads a
   * fresh framebuffer (the GL surface doesn't preserve the drawing buffer).
   * `false` when no Full frame was reached.
   */
  settleRender: () => boolean;
}

function activeGraph(doc: WorkspaceDoc) {
  const activePageId = useActivePageStore.getState().activePageId;
  const page = activePageId ? doc.getPage(activePageId) : doc.getPages()[0];
  return page?.sceneGraph ?? null;
}

function project(node: BaseNode): DebugNode {
  const t = node.components.transform;
  const debug: DebugNode = {
    id: node.id,
    type: node.type,
    name: node.name,
    x: t.x,
    y: t.y,
    width: t.width,
    height: t.height,
    rotation: t.rotation,
  };
  const text = node.components.text;
  if (text?.doc) {
    // Best-effort plain-text read off the PM fragment; the driver only needs
    // "did my typed text land", not rich structure.
    try {
      debug.text = text.doc.toString();
    } catch {
      // ignore — leave text undefined if the fragment can't stringify
    }
  }
  return debug;
}

/** Install `window.__designerDebug`. Guard the call site on `import.meta.env.DEV`. */
export function installDevDebug(doc: WorkspaceDoc): () => void {
  const debug: DesignerDebug = {
    nodeCount: () => activeGraph(doc)?.getAllNodes().size ?? 0,
    selectedIds: () => [
      ...sceneSelectionNodeIds(useSelectionStore.getState().selection),
    ],
    nodes: () => {
      const graph = activeGraph(doc);
      if (!graph) return [];
      return [...graph.getAllNodes().values()].map(project);
    },
    node: (id: string) => {
      const graph = activeGraph(doc);
      const n = graph?.getNode(id);
      return n ? project(n) : null;
    },
    undoDepth: () => doc.undo.undoStackLength,
    viewport: () => {
      const v = useViewportStore.getState();
      return { x: v.x, y: v.y, scale: v.scale };
    },
    resetViewport: () => useViewportStore.getState().resetViewport(),
    activeTool: () => {
      const t = useToolStore.getState();
      return { tool: t.activeTool, subTool: t.activeSubTools[t.activeTool] };
    },
    insertImage: async (src, box) => {
      const res = await insertNode({
        parentId: null,
        node: {
          type: 'image',
          name: 'Debug image',
          components: {
            transform: {
              x: box.x,
              y: box.y,
              width: box.width,
              height: box.height,
              rotation: 0,
            },
            appearance: {
              opacity: 1,
              visible: true,
              locked: false,
              blendMode: 'normal',
            },
            image: { src, fit: 'fill' },
          },
        },
      });
      return res.ok && res.data ? res.data.nodeId : null;
    },
    samplePixel: (x, y) => samplePixelImpl?.(x, y) ?? null,
    settleRender: () => settleRenderImpl?.() ?? false,
  };
  window.__designerDebug = debug;
  return () => {
    if (window.__designerDebug === debug) delete window.__designerDebug;
  };
}

declare global {
  interface Window {
    /** Dev-only document-read hook for the headless gesture gate. */
    __designerDebug?: DesignerDebug;
  }
}
