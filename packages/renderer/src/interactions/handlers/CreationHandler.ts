import { screenToWorld, getParentWorldOffset, type Point } from '@repo/engine/geometry';
import { findFrameAtPoint } from '@repo/engine/scene';
import {
  canAcceptChildInGraph,
  createNode as engineCreateNode,
  getCreationConfigByType,
  getEditingConfigByType,
  type BaseNode,
  type NodeType,
} from '@repo/engine/nodes';
import { maybeAbsorbAfterPlace, maybeCleanupNode } from '@repo/engine/operations';
import type { InteractionMode } from '../../types';
import { BaseInputHandler } from '../InteractionLayer';
import { LiveGesture } from '../LiveGesture';
import { MIN_SIZE } from '../../config';
import { isKey } from '../../shortcuts/matching';
import { DragTracker } from '../helpers/DragTracker';

type CreationMode = 'drag' | 'point-to-point' | 'click';

interface ElementConfig {
  type: NodeType;
  mode: CreationMode;
}

function getElementConfig(tool: string, subTool?: string): ElementConfig | null {
  const type = resolveNodeType(tool, subTool);
  if (!type) return null;
  return { type, mode: getCreationConfigByType(type).mode };
}

function resolveNodeType(tool: string, subTool?: string): NodeType | null {
  switch (tool) {
    case 'frame': return subTool === 'slice' ? 'slice' : 'frame';
    case 'shapes':
      switch (subTool) {
        case 'rect':    return 'rect';
        case 'ellipse': return 'ellipse';
        case 'line':    return 'line';
        case 'arrow':   return 'arrow';
        default:        return null;
      }
    case 'section': return 'section';
    case 'text': return 'text';
    default: return null;
  }
}

/**
 * Shape creation (drag-to-size). OVERLAY model — invariant-preserving:
 *
 * - The committed graph is NEVER written while the pointer is down. On the first
 *   threshold-cross the handler stages a GHOST node in `LocalScene` (rendered by
 *   both backends as a live preview) and arms a `LiveGesture({ overlay:
 *   'localScene' })`. A GHOST's transform is LOCAL (parent-relative) — LocalScene
 *   renders local, so no world→local conversion happens per frame.
 * - Every pointermove `gesture.preview({ kind:'node', id: ghostId, patch })`
 *   overrides the ghost so it resizes live (transform for drag; transform +
 *   points for line/arrow).
 * - On pointerup the gesture lands as ONE atomic commit whose `finalize` adds the
 *   REAL final node (the node did NOT exist during the draw), then the ghost is
 *   removed. Timing-independent — there is exactly one write, so a >500ms pause
 *   mid-draw can never split the create from the resize.
 * - Escape / pointercancel / a bare click (threshold never crossed) cancel the
 *   gesture and drop the ghost — a plain click never stages a ghost, so nothing
 *   is left behind.
 *
 * `click` mode and the text-tool click-to-create fallback are discrete creates
 * (a default-sized node committed in one atomic) — not live-preview drags.
 */
export class CreationHandler extends BaseInputHandler {
  readonly name = 'creation';
  readonly priority = 75;

  private readonly tracker = new DragTracker();
  private config: ElementConfig | null = null;
  private startX = 0;
  private startY = 0;
  private gesture: LiveGesture | null = null;
  /** Id of the staged LocalScene ghost, once the drag crosses the threshold. */
  private ghostId: string | null = null;
  private parentFrameId: string | null = null;
  private parentOffset = { x: 0, y: 0 };
  private unsubEscape?: () => void;

  isActiveInMode(mode: InteractionMode): boolean { return mode === 'draw' || mode === 'select'; }

  canHandle(_event: PointerEvent, _canvas: HTMLCanvasElement): boolean {
    const { activeTool } = this.context.state.getActiveTool();
    return activeTool !== 'move';
  }

  onPointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    const { activeTool, activeSubTool } = this.context.state.getActiveTool();
    this.config = getElementConfig(activeTool, activeSubTool);
    if (!this.config) return;

    const worldPoint = this.toWorld(event, canvas);
    this.startX = worldPoint.x;
    this.startY = worldPoint.y;

    if (this.config.mode === 'click') {
      // Discrete create at a default size — no live preview.
      void this.clickModeCreate(worldPoint);
      return;
    }

    // Defer the ghost until the pointer actually crosses the drag threshold.
    // A plain click never stages a ghost, so nothing is left behind.
    this.tracker.begin(worldPoint);
    this.unsubEscape = this.context.keyboard.onKeydown(this.onKeyDown);
  }

  onPointerMove(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.config || !this.tracker.isActive) return;

    const worldPoint = this.toWorld(event, canvas);
    const drag = this.tracker.update(worldPoint);
    if (!drag?.pastThreshold) return;

    // First time past threshold → stage the ghost + arm the gesture.
    if (this.ghostId === null) this.stageGhost();
    if (this.ghostId === null || !this.gesture) return;

    this.previewGeometry(worldPoint);
  }

  async onPointerUp(event: PointerEvent, _canvas: HTMLCanvasElement): Promise<void> {
    const config = this.config;
    if (!config || !this.tracker.isActive) {
      this.reset();
      return;
    }

    const gesture = this.gesture;
    const ghostId = this.ghostId;
    const parentId = this.parentFrameId;

    // pointercancel — abandon the gesture, drop the ghost, no commit.
    if (event.type === 'pointercancel') {
      gesture?.cancel();
      if (ghostId !== null) this.context.localScene.removeNode(ghostId);
      this.reset();
      return;
    }

    // Threshold never crossed → plain click. Non-text tools create nothing.
    // The text tool click-creates an auto-width text node at the click point.
    if (ghostId === null || gesture === null) {
      if (getEditingConfigByType(config.type).textEditable) {
        await this.clickCreateText();
      }
      this.reset();
      return;
    }

    // Drag create — snapshot the ghost's final state, then land the REAL node in
    // a single atomic commit. The ghost's transform is already LOCAL.
    const ghost = this.context.localScene.getNode(ghostId);
    const textEditable = getEditingConfigByType(config.type).textEditable;
    const label = `Create ${config.type}`;
    // Idle the handler up front so a fresh gesture can begin cleanly while this
    // commit resolves; the captured locals drive the rest.
    this.reset();

    if (!ghost) {
      gesture.cancel();
      this.context.localScene.removeNode(ghostId);
      return;
    }

    const realNode = this.buildFinalNode(ghost, textEditable);
    const state = this.context.state;
    try {
      await gesture.commit(label, (graph) => {
        graph.addNode(realNode, parentId ?? undefined);
        maybeAbsorbAfterPlace(graph, realNode.id);
      });
      // Session-state (not graph writes) — after the commit resolves.
      state.select([realNode.id]);
      state.setActiveTool('move');
      if (textEditable) this.context.textEditing?.enterEditing(realNode.id);
    } finally {
      // Drop the ghost once the real node has landed (same synchronous turn — no
      // frame renders in between, so the id-preserving handoff is seamless).
      this.context.localScene.removeNode(ghostId);
    }
  }

  /** Stage the LocalScene ghost + arm the gesture on the first threshold-cross. */
  private stageGhost(): void {
    const state = this.context.state;
    const graph = state.getGraph();
    const node = this.buildCreationNode();

    this.parentFrameId = this.resolveParent(node);
    this.parentOffset = this.parentFrameId
      ? getParentWorldOffset(graph, this.parentFrameId)
      : { x: 0, y: 0 };

    // The ghost renders in LOCAL space — offset the initial world transform.
    const t = node.components.transform;
    node.components.transform = { ...t, x: t.x - this.parentOffset.x, y: t.y - this.parentOffset.y };

    this.context.localScene.addNode(node, this.parentFrameId);
    this.ghostId = node.id;

    this.gesture = new LiveGesture({
      presence: this.context.presence,
      state,
      localScene: this.context.localScene,
      overlay: 'localScene',
    });
    this.gesture.begin();
  }

  /** Preview the current drag geometry onto the ghost (LOCAL coords). */
  private previewGeometry(worldPoint: Point): void {
    const config = this.config;
    const ghostId = this.ghostId;
    const gesture = this.gesture;
    if (!config || ghostId === null || !gesture) return;

    if (config.mode === 'drag') {
      const x = Math.min(this.startX, worldPoint.x);
      const y = Math.min(this.startY, worldPoint.y);
      // Clamp to MIN_SIZE — guarantees a visible shape even on pure
      // horizontal/vertical drags where one dimension would otherwise be 0.
      const width = Math.max(MIN_SIZE, Math.abs(worldPoint.x - this.startX));
      const height = Math.max(MIN_SIZE, Math.abs(worldPoint.y - this.startY));

      gesture.preview({
        kind: 'node',
        id: ghostId,
        patch: {
          transform: {
            x: x - this.parentOffset.x,
            y: y - this.parentOffset.y,
            width,
            height,
            rotation: 0,
          },
        },
      });
    } else if (config.mode === 'point-to-point') {
      const dx = worldPoint.x - this.startX;
      const dy = worldPoint.y - this.startY;
      const minX = Math.min(0, dx);
      const minY = Math.min(0, dy);

      gesture.preview({
        kind: 'node',
        id: ghostId,
        patch: {
          transform: {
            x: this.startX + minX - this.parentOffset.x,
            y: this.startY + minY - this.parentOffset.y,
            width: Math.abs(dx),
            height: Math.abs(dy),
            rotation: 0,
          },
          points: {
            points: [
              [-minX, -minY],
              [dx - minX, dy - minY],
            ],
          },
        },
      });
    }
  }

  /**
   * Build the node the ghost is staged from, at WORLD coords. `stageGhost`
   * converts it to LOCAL; the first `previewGeometry` overrides its geometry.
   */
  private buildCreationNode(): BaseNode {
    const { type, mode } = this.config!;
    if (mode === 'point-to-point') {
      return engineCreateNode(type, {
        transform: { x: this.startX, y: this.startY, width: 0, height: 0 },
        points: { points: [[0, 0], [0, 0]] },
      });
    }
    if (getEditingConfigByType(type).textEditable) {
      // Text-component defaults (preset-backed PM doc, autoResize, …) are
      // populated by engineCreateNode via getNodeDefaults('text').
      return engineCreateNode('text', {
        transform: { x: this.startX, y: this.startY, width: 0, height: 0 },
      });
    }
    return engineCreateNode(type, {
      transform: { x: this.startX, y: this.startY, width: 0, height: 0 },
    });
  }

  /**
   * Snapshot the ghost into the real final node (reusing the ghost id so the
   * handoff carries no id churn). Drag-created text locks its box size.
   */
  private buildFinalNode(ghost: BaseNode, textEditable: boolean): BaseNode {
    const node: BaseNode = { ...ghost, components: { ...ghost.components } };
    if (textEditable && node.components.text) {
      node.components.text = { ...node.components.text, autoResize: 'fixed' };
    }
    return node;
  }

  /**
   * The frame the drag started inside, when the guard rules allow this child
   * type there (e.g. slice must live at root). `null` = document root.
   */
  private resolveParent(node: BaseNode): string | null {
    const graph = this.context.state.getGraph();
    const candidateParentId = findFrameAtPoint(graph, this.startX, this.startY);
    const candidateParent = candidateParentId ? graph.getNode(candidateParentId) : null;
    return candidateParent && canAcceptChildInGraph(graph, candidateParent, node)
      ? candidateParentId
      : null;
  }

  /** Offset a WORLD-space node to LOCAL coords under `parentId`. */
  private toLocalNode(node: BaseNode, parentId: string | null): BaseNode {
    if (!parentId) return node;
    const offset = getParentWorldOffset(this.context.state.getGraph(), parentId);
    const t = node.components.transform;
    return {
      ...node,
      components: {
        ...node.components,
        transform: { ...t, x: t.x - offset.x, y: t.y - offset.y },
      },
    };
  }

  /** Discrete `click`-mode create: a default-sized node committed in one atomic. */
  private async clickModeCreate(worldPoint: Point): Promise<void> {
    const type = this.config!.type;
    const size = getCreationConfigByType(type).clickCreateSize;
    const node = engineCreateNode(type, {
      transform: { x: worldPoint.x, y: worldPoint.y, width: size.width, height: size.height },
    });
    const parentId = this.resolveParent(node);
    const localNode = this.toLocalNode(node, parentId);
    const textEditable = getEditingConfigByType(type).textEditable;
    this.reset();
    await this.discreteCreate(localNode, parentId, textEditable);
  }

  /** Text-tool click-to-create: an auto-width text node at the click point. */
  private async clickCreateText(): Promise<void> {
    const type = this.config!.type;
    const size = getCreationConfigByType(type).clickCreateSize;
    const node = engineCreateNode('text', {
      transform: { x: this.startX, y: this.startY, width: size.width, height: size.height },
    });
    if (node.components.text) {
      node.components.text = { ...node.components.text, autoResize: 'auto-both' };
    }
    const parentId = this.resolveParent(node);
    const localNode = this.toLocalNode(node, parentId);
    await this.discreteCreate(localNode, parentId, true);
  }

  /**
   * Add a fully-built LOCAL node to the graph in one labeled atomic commit, then
   * run the post-create UX. A non-text node that lands degenerate is dropped.
   */
  private async discreteCreate(
    localNode: BaseNode,
    parentId: string | null,
    textEditable: boolean,
  ): Promise<void> {
    const state = this.context.state;
    await state.commit(`Create ${localNode.type}`, () => {
      const graph = state.getGraph();
      graph.addNode(localNode, parentId ?? undefined);
      // Defensive cleanup for a degenerate (zero width/height) create; text is
      // legitimately auto-width so it's exempt.
      if (!textEditable && maybeCleanupNode(graph, localNode.id)) return;
      maybeAbsorbAfterPlace(graph, localNode.id);
    });
    if (!state.getGraph().getNode(localNode.id)) return; // cleaned up
    state.select([localNode.id]);
    state.setActiveTool('move');
    if (textEditable) this.context.textEditing?.enterEditing(localNode.id);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (isKey(e, 'escape')) {
      e.stopPropagation();
      this.cancelCreation();
    }
  };

  private cancelCreation(): void {
    this.gesture?.cancel();
    if (this.ghostId !== null) this.context.localScene.removeNode(this.ghostId);
    this.reset();
  }

  private toWorld(event: PointerEvent, canvas: HTMLCanvasElement): Point {
    const rect = canvas.getBoundingClientRect();
    const viewport = this.context.state.getViewport();
    return screenToWorld(event.clientX - rect.left, event.clientY - rect.top, viewport);
  }

  private reset(): void {
    this.unsubEscape?.();
    this.unsubEscape = undefined;
    this.tracker.end();
    this.config = null;
    this.gesture = null;
    this.ghostId = null;
    this.parentFrameId = null;
    this.parentOffset = { x: 0, y: 0 };
  }

  destroy(): void {
    // Mid-creation — abandon the gesture and drop the ghost (never a real node).
    this.gesture?.cancel();
    if (this.ghostId !== null) this.context.localScene.removeNode(this.ghostId);
    this.reset();
  }
}
