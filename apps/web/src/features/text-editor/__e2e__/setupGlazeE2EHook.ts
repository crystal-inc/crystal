/**
 * E2E test hook — exposes a small imperative API on `window.__glaze_e2e__`
 * for Playwright tests to seed text nodes and read live editor state without
 * driving the full UI (toolbar → click-create → double-click) for every
 * test.
 *
 * Gated behind `VITE_E2E === '1'` at the call site (apps/web/src/app/main.tsx).
 * Never imported by production code paths.
 */

import { createNode } from '@repo/engine/nodes';
import { getCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useSceneStore, requireGraph } from '@/features/editor/core/stores/scene';
import { useEditingStore } from '@/features/editor/core/stores/editing';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { textSchema } from '@repo/engine/nodes/text/schema';
import { wrapInList } from 'prosemirror-schema-list';
import { TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import type { TextComponent } from '@repo/engine/nodes';

export interface CreateTextNodeOptions {
  text: string;
  autoResize: TextComponent['autoResize'];
  width?: number;
  height?: number;
  x?: number;
  y?: number;
  maxLines?: number | null;
}

interface GlazeE2EApi {
  /**
   * Create a text node with the given content + dimensions, then enter
   * editing mode on it. Returns the new node's id once the PM EditorView
   * is mounted and ready.
   */
  createTextNode(opts: CreateTextNodeOptions): Promise<string>;
  /**
   * Returns the live ProseMirror EditorView for the currently editing
   * text node, or null if not in edit mode.
   */
  getPMView(): EditorView | null;
  /** Set the canvas viewport scale (zoom factor). */
  setViewportScale(scale: number): void;
  /** Reset viewport pan/zoom to defaults. */
  resetViewport(): void;
  /** Apply a bold mark across the given PM range. */
  applyBoldRange(from: number, to: number): void;
  /** Wrap the current selection in a bullet list (idempotent). */
  wrapInBulletList(): void;
  /** Select-all then dispatch a sequence of PM transactions to seed structured content. */
  insertHardEnter(): void;
  /** Exit text editing mode. */
  exitEditing(): void;
}

declare global {
  interface Window {
    __glaze_e2e__?: GlazeE2EApi;
  }
}

/** Resolve once the workspace doc + active page SceneGraph are both attached. */
async function awaitWorkspaceReady(timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const doc = getCurrentDoc();
    const graph = useSceneStore.getState().graph;
    if (doc !== null && graph !== null) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('awaitWorkspaceReady: timed out waiting for doc + scene graph');
}

/** Resolve once the active PM EditorView is mounted for the given node id. */
async function awaitActiveEditor(nodeId: string, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const editing = useEditingStore.getState();
    const ctx = getActiveTextEditingContext();
    if (editing.nodeId === nodeId && ctx !== null) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error(`awaitActiveEditor: timed out waiting for editor on ${nodeId}`);
}

export function setupGlazeE2EHook(): void {
  const api: GlazeE2EApi = {
    async createTextNode(opts) {
      await awaitWorkspaceReady();
      const doc = getCurrentDoc();
      if (!doc) throw new Error('createTextNode: no current doc');

      const node = createNode('text');
      // Override transform dimensions if requested. The factory seeds a
      // 100×100 box by default; tests typically want a wider editor.
      if (opts.width !== undefined) node.components.transform.width = opts.width;
      if (opts.height !== undefined) node.components.transform.height = opts.height;
      if (opts.x !== undefined) node.components.transform.x = opts.x;
      if (opts.y !== undefined) node.components.transform.y = opts.y;
      if (opts.autoResize && node.components.text) {
        node.components.text.autoResize = opts.autoResize;
      }
      if (opts.maxLines !== undefined && node.components.text) {
        node.components.text.maxLines = opts.maxLines;
      }

      await doc.atomic('E2E: create text node', () => {
        requireGraph().addNode(node);
      });

      // Seed initial text by typing into the fragment via the PM editor.
      // Cheapest path: enter editing first; let the test type the content
      // through Playwright if it needs specific text. For now we just enter
      // editing — tests can call `user.type` to insert text.
      useEditingStore.getState().enterEditing(node.id);

      await awaitActiveEditor(node.id);

      // If the caller seeded `text`, insert it via the PM view so the doc
      // and selectionDecoration overlay stay consistent.
      if (opts.text.length > 0) {
        const view = getActiveTextEditingContext()?.view;
        if (view) {
          const { state } = view;
          const tr = state.tr.insertText(opts.text, state.selection.from, state.selection.to);
          view.dispatch(tr);
        }
      }

      return node.id;
    },

    getPMView() {
      return getActiveTextEditingContext()?.view ?? null;
    },

    setViewportScale(scale) {
      useViewportStore.getState().setViewport({ scale });
    },

    resetViewport() {
      useViewportStore.getState().resetViewport();
    },

    applyBoldRange(from, to) {
      const view = getActiveTextEditingContext()?.view;
      if (!view) throw new Error('applyBoldRange: no active editor');
      const { state } = view;
      const mark = textSchema.marks.fontWeight.create({ value: 700, variableRef: null });
      const tr = state.tr.addMark(from, to, mark);
      view.dispatch(tr);
    },

    wrapInBulletList() {
      const view = getActiveTextEditingContext()?.view;
      if (!view) throw new Error('wrapInBulletList: no active editor');
      // Select-all so wrapInList covers every paragraph.
      const { state } = view;
      const tr = state.tr.setSelection(TextSelection.create(state.doc, 0, state.doc.content.size));
      view.dispatch(tr);
      wrapInList(textSchema.nodes.bullet_list)(view.state, view.dispatch);
    },

    insertHardEnter() {
      const view = getActiveTextEditingContext()?.view;
      if (!view) throw new Error('insertHardEnter: no active editor');
      const { state } = view;
      // Replace selection with a block split — this matches what Enter does
      // in baseKeymap for paragraphs.
      const tr = state.tr.split(state.selection.from);
      view.dispatch(tr);
    },

    exitEditing() {
      useEditingStore.getState().exitEditing();
    },
  };

  window.__glaze_e2e__ = api;
}
