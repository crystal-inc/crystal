import { create } from 'zustand';
import type { Page } from '@repo/engine/scene';
import type { ViewportState } from '@repo/engine/geometry';
import { DEFAULT_VIEWPORT } from '@repo/engine/geometry';
import { useSceneStore } from './scene';
import { useSelectionStore } from './selection';
import { useViewportStore } from './viewport';

let pageCounter = 1;

function nextPageId(): string {
  return `page_${++pageCounter}`;
}

interface PageState {
  /** Per-page saved viewport positions */
  viewportByPage: Map<string, ViewportState>;

  addPage(name?: string): void;
  removePage(pageId: string): void;
  renamePage(pageId: string, name: string): void;
  reorderPages(newOrder: string[]): void;
  duplicatePage(pageId: string): void;
  setActivePage(pageId: string): void;

  getPages(): readonly Page[];
  getActivePageId(): string;
}

export const usePageStore = create<PageState>((set, get) => ({
  viewportByPage: new Map(),

  addPage: (name) => {
    const graph = useSceneStore.getState().graph;
    const id = nextPageId();
    const pageName = name ?? `Page ${graph.getPages().length + 1}`;
    graph.addPage({ id, name: pageName });
    useSceneStore.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });
  },

  removePage: (pageId) => {
    const graph = useSceneStore.getState().graph;
    if (graph.getPages().length <= 1) return;

    const wasActive = graph.getActivePage() === pageId;
    graph.removePage(pageId);

    set((s) => {
      const next = new Map(s.viewportByPage);
      next.delete(pageId);
      return { viewportByPage: next };
    });

    if (wasActive) {
      const vp = get().viewportByPage.get(graph.getActivePage());
      useViewportStore.getState().setViewport(vp ?? DEFAULT_VIEWPORT);
      useSelectionStore.getState().clearSelection();
    }

    useSceneStore.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });
  },

  renamePage: (pageId, name) => {
    const graph = useSceneStore.getState().graph;
    graph.renamePage(pageId, name);
    useSceneStore.setState({ version: graph.getVersion() });
  },

  reorderPages: (newOrder) => {
    const graph = useSceneStore.getState().graph;
    graph.reorderPages(newOrder);
    useSceneStore.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });
  },

  duplicatePage: (pageId) => {
    const graph = useSceneStore.getState().graph;
    let counter = 0;
    const newPage = graph.duplicatePage(pageId, () => nextPageId() + `_dup_${++counter}`);
    if (!newPage) return;

    const srcVp = get().viewportByPage.get(pageId);
    if (srcVp) {
      set((s) => {
        const next = new Map(s.viewportByPage);
        next.set(newPage.id, { ...srcVp });
        return { viewportByPage: next };
      });
    }

    useSceneStore.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });
  },

  setActivePage: (pageId) => {
    const graph = useSceneStore.getState().graph;
    if (graph.getActivePage() === pageId) return;

    const currentVp = useViewportStore.getState();
    set((s) => {
      const next = new Map(s.viewportByPage);
      next.set(graph.getActivePage(), { x: currentVp.x, y: currentVp.y, scale: currentVp.scale });
      return { viewportByPage: next };
    });

    graph.setActivePage(pageId);
    useSelectionStore.getState().clearSelection();

    const savedVp = get().viewportByPage.get(pageId);
    useViewportStore.getState().setViewport(savedVp ?? DEFAULT_VIEWPORT);

    useSceneStore.setState({
      version: graph.getVersion(),
      structuralVersion: graph.getStructuralVersion(),
    });
  },

  getPages: () => useSceneStore.getState().graph.getPages(),
  getActivePageId: () => useSceneStore.getState().graph.getActivePage(),
}));
