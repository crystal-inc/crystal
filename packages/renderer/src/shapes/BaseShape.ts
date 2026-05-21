import { Container, Graphics } from 'pixi.js';
import type { Text } from 'pixi.js';
import type { BaseNode } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { applyTransform, drawFills, drawStrokes, type PatternFillOptions } from './helpers';
import { applyEffects } from './applyEffects';
import { GradientPatternCache } from '../rendering/GradientPatternCache';

const sharedPatternCache = new GradientPatternCache();

/** Clear the shared gradient pattern texture cache. Call on engine destroy. */
export function clearPatternCache(): void {
  sharedPatternCache.clear();
}

export abstract class BaseShape {
  readonly container: Container;
  protected graphics: Graphics;
  protected node: BaseNode;
  protected context: EngineContext;

  constructor(node: BaseNode, context: EngineContext) {
    this.node = node;
    this.context = context;
    this.container = new Container();
    this.graphics = new Graphics();
    this.container.addChild(this.graphics);
  }

  init(): void {
    applyTransform(this.container, this.node);
    this.onCreate();
    this.applyNodeEffects();
  }

  update(node: BaseNode): void {
    this.node = node;
    applyTransform(this.container, this.node);
    this.onUpdate();
    this.applyNodeEffects();
  }

  destroy(): void {
    try {
      this.onDestroy();
    } catch {
      // Subclass destroy may throw if display objects were already destroyed.
    }
    try {
      this.container.destroy({ children: true });
    } catch {
      // Swallow — container may already be partially destroyed.
    }
  }

  /**
   * Subclasses return `true` if their rendering depends on `viewport.scale` —
   * e.g. screen-stable outlines that must redraw when the user zooms. Default
   * `false` lets pure world-space shapes skip the extra work.
   */
  isViewportScaleDependent(): boolean {
    return false;
  }

  /**
   * Override in container shapes that own a label (frame, section): switch
   * the label's color between selection-accent and the muted default. No-op
   * for shapes without a label.
   */
  setLabelSelected(_selected: boolean): void {
    // default: no label, nothing to do
  }

  /**
   * Container shapes (frame, section) return their name-label Text node so
   * callers can hit-test it in screen space. Default returns null (no label).
   */
  getLabel(): Text | null {
    return null;
  }

  /**
   * Container shapes recolor the label when the user hovers them (cursor on
   * label, or — for empty frames — on body). Default is no-op for shapes
   * without a label. Hover and selected states are layered: selected wins.
   */
  setLabelHovered(_hovered: boolean): void {
    // default: no label, nothing to do
  }

  protected onCreate(): void { this.redraw(); }
  protected onUpdate(): void { this.redraw(); }
  protected onDestroy(): void {}

  protected redraw(): void {
    this.graphics.clear();
    this.drawFills();
    this.drawStrokes();
  }

  protected getPatternOpts(): PatternFillOptions {
    const { width, height } = this.node.components.transform;
    return { patternCache: sharedPatternCache, width, height };
  }

  protected drawFills(): void {
    const fills = this.node.components.fills?.fills ?? [];
    drawFills(this.graphics, fills, (g) => this.drawShape(g), this.getPatternOpts());
  }

  protected drawStrokes(): void {
    const strokes = this.node.components.strokes?.strokes ?? [];
    drawStrokes(this.graphics, strokes, (g, inset) => this.drawShape(g, inset), this.getPatternOpts());
  }

  protected abstract drawShape(g: Graphics, inset?: number): void;

  private applyNodeEffects(): void {
    const effects = this.node.components.effects?.effects ?? [];
    applyEffects(this.container, effects, this.node);
  }
}
