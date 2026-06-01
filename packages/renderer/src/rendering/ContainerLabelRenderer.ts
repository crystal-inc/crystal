import { Container, Text, TextStyle } from 'pixi.js';
import { getDisplayConfig, type BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  CONTAINER_LABEL_COLOR_LIGHT,
  CONTAINER_LABEL_COLOR_DARK,
  CONTAINER_LABEL_GAP_PX,
  CONTAINER_LABEL_HOVER_ALPHA,
  CONTAINER_LABEL_MIN_WIDTH_PX,
} from '../config';
import {
  computeContainerLabelLayout,
  eligibleForLabel,
  truncateToWidth,
  type LabelAnchor,
} from './helpers/containerLabelLayout';
import { getEffectiveWorldTransform, getEffectiveLocalSize } from '../core/effectiveTransform';

/**
 * Renders one screen-space horizontal text label per container node
 * (frame, section, component set) above the rotated top-left corner.
 * Constant pixel size, selection-aware color, ellipsis truncation, collision
 * avoidance. Replaces the per-shape world-space-with-inverse-scale label
 * previously attached inside FrameShape/SectionShape's container.
 */
export class ContainerLabelRenderer extends BaseRenderer {
  readonly name = 'containerLabels';
  readonly container = new Container();
  private pool = new Map<string, Text>();

  init(context: EngineContext): void {
    super.init(context);
    this.container.interactive = false;
    context.layers.ui.addChild(this.container);
  }

  shouldUpdate(dirty: DirtyFlags): boolean {
    return (
      dirty.nodes.size > 0 ||
      dirty.viewport ||
      dirty.selection ||
      dirty.presence
    );
  }

  update(_dirty: DirtyFlags): void {
    // LOD: hide all container labels when zoomed too far out. They're tiny
    // screen-space text whose value collapses at low zoom; skipping the whole
    // layout pass also saves the per-frame anchor + collision work.
    if (!this.context.lodFlags.showContainerLabels) {
      for (const text of this.pool.values()) text.visible = false;
      return;
    }

    const graph = this.context.state.getGraph();
    const nodes = graph.getAllNodes();
    // Frames currently showing a "Generating …" status overlay (written by the
    // AI producer as `ai/status/{runId}` keyed presence, shape `{ frameId }`).
    // Their normal name label is suppressed so the status replaces it rather
    // than stacking above it. We only read the prefix + `frameId` field, never
    // import `@repo/ai` — same producer-agnostic contract as GenerationStatusRenderer.
    const generatingFrameIds = collectGeneratingFrameIds(this.context.presence.getKeyedPresences());
    const viewport = this.context.state.getViewport();
    const { selectedIds, hoveredId } = this.context.state.getSelection();
    const { selectionColor, theme } = this.context.state.getTheme();
    const defaultColor = theme === 'dark' ? CONTAINER_LABEL_COLOR_DARK : CONTAINER_LABEL_COLOR_LIGHT;

    // Phase 1: collect eligible nodes + compute their layouts, sort by area.
    interface Pending {
      id: string;
      node: BaseNode;
      layout: LabelAnchor;
      area: number;
    }
    const pending: Pending[] = [];
    const seen = new Set<string>();
    for (const [id, node] of nodes) {
      if (!eligibleForLabel(node, graph)) continue;
      if (generatingFrameIds.has(id)) continue; // status overlay replaces the label
      seen.add(id);
      const world = getEffectiveWorldTransform(graph, this.context.worldTransformCache, this.context.presence, id);
      const size = getEffectiveLocalSize(graph, this.context.presence, id) ?? node.components.transform;
      const layout = computeContainerLabelLayout(
        world.x, world.y, size.width, size.height, world.rotation,
        viewport, CONTAINER_LABEL_GAP_PX,
      );
      pending.push({ id, node, layout, area: size.width * size.height });
    }
    pending.sort((a, b) => b.area - a.area);

    // Phase 2: place each label, applying style + truncation + collision check.
    const placedAABBs: { x: number; y: number; w: number; h: number }[] = [];

    for (const { id, node, layout } of pending) {
      let text = this.pool.get(id);
      if (!text) {
        text = new Text({
          text: node.name,
          style: new TextStyle({
            fontSize: getDisplayConfig(node).containerLabelFontSizePx,
            fill: defaultColor,
            fontFamily: 'Inter, sans-serif',
          }),
        });
        text.anchor.set(0, 1);
        this.pool.set(id, text);
        this.container.addChild(text);
      }

      if (layout.maxWidth < CONTAINER_LABEL_MIN_WIDTH_PX) {
        text.visible = false;
        continue;
      }

      const isSelected = selectedIds.has(id);
      const isHovered = hoveredId === id;
      const fill = isSelected || isHovered ? selectionColor : defaultColor;
      text.alpha = !isSelected && isHovered ? CONTAINER_LABEL_HOVER_ALPHA : 1;
      const fontSize = getDisplayConfig(node).containerLabelFontSizePx;
      const currentStyle = text.style as TextStyle;
      if (currentStyle.fill !== fill || currentStyle.fontSize !== fontSize) {
        text.style = new TextStyle({ fontSize, fill, fontFamily: 'Inter, sans-serif' });
      }

      text.text = node.name;
      // Match `truncateToWidth`'s strict-< "fits comfortably" guard:
      // at exact-equal screen widths sub-pixel rendering can clip, so we
      // truncate there.
      if (text.width >= layout.maxWidth) {
        text.text = truncateToWidth(node.name, layout.maxWidth, (s) => {
          text!.text = s;
          return text!.width;
        });
      }

      text.x = layout.x;
      text.y = layout.y;

      const aabb = { x: text.x, y: text.y - text.height, w: text.width, h: text.height };
      const collides = placedAABBs.some(
        (b) =>
          !(aabb.x + aabb.w <= b.x ||
            b.x + b.w <= aabb.x ||
            aabb.y + aabb.h <= b.y ||
            b.y + b.h <= aabb.y),
      );
      if (collides) {
        text.visible = false;
        continue;
      }
      text.visible = true;
      placedAABBs.push(aabb);
    }

    // Phase 3: drop labels for nodes no longer eligible / no longer in the graph.
    for (const [id, text] of this.pool) {
      if (seen.has(id)) continue;
      this.container.removeChild(text);
      text.destroy();
      this.pool.delete(id);
    }
  }

  /**
   * Screen-space hit test against container labels. Returns the node id whose
   * visible label rect contains the canvas point, or null. Driven by
   * `SelectionHandler` — label hits short-circuit the body-drill walk in
   * `findClickTarget` so top-level frames and sections are selectable by name
   * regardless of scope. Iterates the pool front-to-back (reverse insertion
   * order).
   */
  hitTestLabel(canvasX: number, canvasY: number): string | null {
    const ids = Array.from(this.pool.keys());
    for (let i = ids.length - 1; i >= 0; i--) {
      const id = ids[i]!;
      const text = this.pool.get(id);
      if (!text || !text.visible) continue;
      // anchor is (0, 1) — `text.x`/`text.y` is the bottom-left in screen space.
      const left = text.x;
      const top = text.y - text.height;
      const right = left + text.width;
      const bottom = text.y;
      if (canvasX >= left && canvasX <= right && canvasY >= top && canvasY <= bottom) {
        return id;
      }
    }
    return null;
  }

  destroy(): void {
    this.pool.clear();
    this.container.destroy({ children: true });
  }
}

/** Prefix the AI producer writes its generation-status records under. */
const AI_STATUS_KEY_PREFIX = 'ai/status/';

/**
 * Collect the set of frame ids that currently carry a generation-status marker
 * (`ai/status/{runId}` → `{ frameId }`) across all users' keyed presence. Read
 * defensively — only the prefix + `frameId` string field are assumed.
 */
function collectGeneratingFrameIds(
  presences: ReadonlyMap<string, { [key: string]: unknown }>,
): Set<string> {
  const ids = new Set<string>();
  for (const record of presences.values()) {
    for (const key in record) {
      if (!key.startsWith(AI_STATUS_KEY_PREFIX)) continue;
      const value = record[key];
      if (typeof value === 'object' && value !== null) {
        const frameId = (value as { frameId?: unknown }).frameId;
        if (typeof frameId === 'string') ids.add(frameId);
      }
    }
  }
  return ids;
}
