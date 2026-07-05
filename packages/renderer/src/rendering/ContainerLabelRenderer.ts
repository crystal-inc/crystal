import { Container, Text, TextStyle } from 'pixi.js';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  CONTAINER_LABEL_COLOR_LIGHT,
  CONTAINER_LABEL_COLOR_DARK,
  CONTAINER_LABEL_COMPONENT_COLOR,
  CONTAINER_LABEL_HOVER_ALPHA,
} from '../config';
import {
  eligibleForLabel,
  layoutContainerLabels,
  type ContainerLabelColors,
  type LabelMeasure,
  type LaidOutContainerLabel,
} from './helpers/containerLabelLayout';
import { hitTestLabel, type LabelHitInfo } from '../interactions/helpers/chromeHitTest';

const FONT_FAMILY = 'Inter, sans-serif';

/**
 * Renders one screen-space horizontal text label per container node
 * (frame, section, component set) above the rotated top-left corner.
 * Constant pixel size, selection-aware color, ellipsis truncation, collision
 * avoidance.
 *
 * The layout (eligibility + anchor + ellipsis + collision + LOD) lives in the
 * shared `layoutContainerLabels` — the SAME pass the engine-drawn
 * `collectContainerLabelsChrome` consumes, so the live Pixi labels and the
 * render-core chrome can't drift. This renderer is the live (dual-feed) draw:
 * it pools one `Text` per surviving label, styled from the laid-out color +
 * font size; the engine-drawn chrome pass is the flip-time replacement.
 */
export class ContainerLabelRenderer extends BaseRenderer {
  readonly name = 'containerLabels';
  readonly container = new Container();
  private pool = new Map<string, Text>();
  /** Scratch Text used only to measure widths during the shared layout pass. */
  private measureText!: Text;
  /** Screen rects of the labels placed this frame — feeds `hitTestLabel`, front-to-back. */
  private hitRects: LabelHitInfo[] = [];

  init(context: EngineContext): void {
    super.init(context);
    this.container.interactive = false;
    this.measureText = new Text({ text: '', style: new TextStyle({ fontFamily: FONT_FAMILY }) });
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
      this.hitRects = [];
      return;
    }

    const graph = this.context.state.getGraph();
    const viewport = this.context.state.getViewport();
    const { selectedIds, hoveredId } = this.context.state.getSelection();
    const { selectionColor, theme } = this.context.state.getTheme();

    const colors: ContainerLabelColors = {
      default: theme === 'dark' ? CONTAINER_LABEL_COLOR_DARK : CONTAINER_LABEL_COLOR_LIGHT,
      selection: selectionColor,
      component: CONTAINER_LABEL_COMPONENT_COLOR,
    };

    const measure = (text: string, fontSize: number): LabelMeasure => {
      const style = this.measureText.style as TextStyle;
      if (style.fontSize !== fontSize) {
        this.measureText.style = new TextStyle({ fontSize, fontFamily: FONT_FAMILY });
      }
      this.measureText.text = text;
      return { width: this.measureText.width, height: this.measureText.height };
    };

    const laid = layoutContainerLabels({
      graph,
      presence: this.context.presence,
      worldTransformCache: this.context.worldTransformCache,
      viewport,
      selectedIds: new Set(selectedIds),
      hoveredId,
      colors,
      measure,
    });

    // Ensure a pooled Text exists for every ELIGIBLE node — even ones the shared
    // layout hid (min-width gate / collision) — so a hidden label round-trips as
    // `visible = false` rather than vanishing from the pool (renames + re-layouts
    // reuse it). A node no longer eligible (or gone from the graph) is destroyed.
    const eligible = new Set<string>();
    for (const [id, node] of graph.getAllNodes()) {
      if (!eligibleForLabel(node, graph)) continue;
      eligible.add(id);
      this.ensurePoolText(id, node.name).visible = false;
    }
    for (const [id, text] of this.pool) {
      if (eligible.has(id)) continue;
      this.container.removeChild(text);
      text.destroy();
      this.pool.delete(id);
    }

    // Draw the survivors visible; build their hit rects. Survivors come back
    // ordered largest-NODE-area-first (paint order). `unshift` so `hitRects` is
    // front-to-back (topmost, drawn-last label first) for `hitTestLabel`.
    this.hitRects = [];
    for (const label of laid) {
      this.drawLabel(label);
      this.hitRects.unshift({
        nodeId: label.nodeId,
        anchorX: label.anchorX,
        anchorY: label.anchorY,
        width: label.screenWidth,
        height: label.screenHeight,
      });
    }
  }

  /** Get (or lazily create) the pooled `Text` for a node. */
  private ensurePoolText(nodeId: string, name: string): Text {
    let text = this.pool.get(nodeId);
    if (!text) {
      text = new Text({ text: name, style: new TextStyle({ fontFamily: FONT_FAMILY }) });
      text.text = name;
      text.anchor.set(0, 1);
      this.pool.set(nodeId, text);
      this.container.addChild(text);
    }
    return text;
  }

  private drawLabel(label: LaidOutContainerLabel): void {
    const text = this.ensurePoolText(label.nodeId, label.text);

    const style = text.style as TextStyle;
    if (style.fill !== label.color || style.fontSize !== label.fontSize) {
      text.style = new TextStyle({ fontSize: label.fontSize, fill: label.color, fontFamily: FONT_FAMILY });
    }
    text.text = label.text;
    text.x = label.anchorX;
    text.y = label.anchorY;
    // Hovered-but-unselected labels dim; everything else is full alpha.
    text.alpha = !label.selected && label.hovered ? CONTAINER_LABEL_HOVER_ALPHA : 1;
    text.visible = true;
  }

  /**
   * Screen-space hit test against container labels. Returns the node id whose
   * visible label rect contains the canvas point, or null. Driven by
   * `SelectionHandler` — label hits short-circuit the body-drill walk so
   * top-level frames and sections are selectable by name regardless of scope.
   * Delegates to the relocated `hitTestLabel` in `chromeHitTest`; the rects are
   * ordered front-to-back (topmost label first).
   */
  hitTestLabel(canvasX: number, canvasY: number): string | null {
    return hitTestLabel(canvasX, canvasY, this.hitRects);
  }

  destroy(): void {
    this.measureText.destroy();
    this.pool.clear();
    this.container.destroy({ children: true });
  }
}
