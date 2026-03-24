// packages/canvas-renderer/src/core/DirtyTracker.ts
import type { CanvasStateProvider, DirtyFlags } from '../types';

const ALL_SENTINEL = '__all__';

export class DirtyTracker {
  private _nodes = new Set<string>();
  private _viewport = false;
  private _selection = false;
  private _background = false;
  private _cursor = false;

  private lastSceneVersion = 0;
  private lastViewportX = 0;
  private lastViewportY = 0;
  private lastViewportScale = 1;
  private lastSelectedCount = 0;
  private lastHoveredId: string | null = null;
  private lastDropTargetId: string | null = null;
  private lastTool = '';
  private lastTheme = '';

  constructor(private readonly state: CanvasStateProvider) {
    this.snapshot();
  }

  poll(): void {
    const graph = this.state.getGraph();
    const v = graph.getVersion();
    if (v !== this.lastSceneVersion) {
      this._nodes.add(ALL_SENTINEL);
      this.lastSceneVersion = v;
    }

    const vp = this.state.getViewport();
    if (vp.x !== this.lastViewportX || vp.y !== this.lastViewportY || vp.scale !== this.lastViewportScale) {
      this._viewport = true;
      this.lastViewportX = vp.x;
      this.lastViewportY = vp.y;
      this.lastViewportScale = vp.scale;
    }

    const sel = this.state.getSelection();
    if (sel.selectedIds.size !== this.lastSelectedCount ||
        sel.hoveredId !== this.lastHoveredId ||
        sel.dropTargetFrameId !== this.lastDropTargetId) {
      this._selection = true;
      this.lastSelectedCount = sel.selectedIds.size;
      this.lastHoveredId = sel.hoveredId;
      this.lastDropTargetId = sel.dropTargetFrameId;
    }

    const theme = this.state.getTheme();
    if (theme.theme !== this.lastTheme) {
      this._background = true;
      this.lastTheme = theme.theme;
    }

    const tool = this.state.getActiveTool();
    if (tool.activeTool !== this.lastTool) {
      this._cursor = true;
      this.lastTool = tool.activeTool;
    }
  }

  flush(): DirtyFlags {
    const nodes = new Set(this._nodes);
    const flags: DirtyFlags = {
      isEmpty: nodes.size === 0 && !this._viewport && !this._selection && !this._background && !this._cursor,
      nodes,
      viewport: this._viewport,
      selection: this._selection,
      background: this._background,
      cursor: this._cursor,
    };
    this._nodes.clear();
    this._viewport = false;
    this._selection = false;
    this._background = false;
    this._cursor = false;
    return flags;
  }

  markNode(id: string): void {
    this._nodes.add(id);
  }

  markAll(): void {
    this._nodes.add(ALL_SENTINEL);
    this._viewport = true;
    this._selection = true;
    this._background = true;
    this._cursor = true;
  }

  private snapshot(): void {
    const graph = this.state.getGraph();
    this.lastSceneVersion = graph.getVersion();
    const vp = this.state.getViewport();
    this.lastViewportX = vp.x;
    this.lastViewportY = vp.y;
    this.lastViewportScale = vp.scale;
    const sel = this.state.getSelection();
    this.lastSelectedCount = sel.selectedIds.size;
    this.lastHoveredId = sel.hoveredId;
    this.lastDropTargetId = sel.dropTargetFrameId;
    this.lastTheme = this.state.getTheme().theme;
    this.lastTool = this.state.getActiveTool().activeTool;
  }
}
