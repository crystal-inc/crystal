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
export function installDevDebug(doc: WorkspaceDoc): void {
  window.__designerDebug = {
    nodeCount: () => activeGraph(doc)?.getAllNodes().size ?? 0,
    selectedIds: () => [...useSelectionStore.getState().selectedIds],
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
  };
}

declare global {
  interface Window {
    /** Dev-only document-read hook for the headless gesture gate. */
    __designerDebug?: DesignerDebug;
  }
}
