// packages/renderer/src/rendering/GenerationStatusRenderer.ts
import { Graphics, Text, TextStyle } from 'pixi.js';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  GENERATION_STATUS_FONT_PX,
  GENERATION_STATUS_LABEL_COLOR_LIGHT,
  GENERATION_STATUS_LABEL_COLOR_DARK,
  GENERATION_STATUS_OFFSET_PX,
  GENERATION_LOADER_DOT_RADIUS,
  GENERATION_LOADER_DOT_GAP,
  GENERATION_LOADER_DOT_COUNT,
  GENERATION_LOADER_STEP_MS,
} from '../config';
import { loaderDotIndex, dotColors } from './generationStatusLayout';

/**
 * Marker key prefix written by the AI agent producer (`@repo/ai`) during a
 * generation run. Full key shape: `ai/status/{runId}`. The renderer is
 * producer-agnostic — it only knows the prefix + the payload shape below.
 */
const AI_STATUS_KEY_PATTERN = 'ai/status/*';

/** Structural shape of the keyed-presence payload (mirrors the producer). The
 *  renderer must not import `@repo/ai`, so this is validated defensively. */
interface GenerationStatusMarker {
  frameId: string;
  label: string;
}

function isGenerationStatusMarker(v: unknown): v is GenerationStatusMarker {
  if (typeof v !== 'object' || v === null) return false;
  const m = v as Record<string, unknown>;
  return typeof m.frameId === 'string' && typeof m.label === 'string';
}

/**
 * On-canvas generation status overlay — a "Generating …" header at the frame's
 * top-left and an animated 3-dot loader at its top-right (one dot AI-pink and
 * cycling 1→2→3, the others a lighter pink). Reads `ai/status/{runId}` keyed
 * presence. Lives on the UI (screen-space) layer, animates via the
 * `tick(deltaMs)` hook, and re-arms `requestAnimation` every frame WHILE a
 * marker exists so idle scenes stay cheap.
 */
export class GenerationStatusRenderer extends BaseRenderer {
  readonly name = 'generationStatus';
  private graphics: Graphics | null = null;
  private text: Text | null = null;
  /** Latest active status by key (last writer wins per key). */
  private markers = new Map<string, GenerationStatusMarker>();
  private elapsedMs = 0;
  private offKeyed: (() => void) | null = null;

  init(context: EngineContext): void {
    super.init(context);
    this.graphics = new Graphics();
    this.graphics.interactive = false;
    context.layers.ui.addChild(this.graphics);

    this.text = new Text({ text: '', style: new TextStyle({ fontFamily: 'Inter, sans-serif' }) });
    this.text.interactive = false;
    this.text.visible = false;
    context.layers.ui.addChild(this.text);

    this.offKeyed = context.presence.subscribeKeyed(AI_STATUS_KEY_PATTERN, (_userId, key, value) => {
      if (value == null) {
        this.markers.delete(key);
      } else if (isGenerationStatusMarker(value)) {
        this.markers.set(key, value);
      } else {
        this.markers.delete(key);
      }
      // Wake the loop so tick() picks up the change immediately.
      context.requestRender();
    });
  }

  // Drawing is driven from tick() (continuous loader animation), not the
  // dirty-gated update() path.
  shouldUpdate(_dirty: DirtyFlags): boolean {
    return false;
  }

  update(_dirty: DirtyFlags): void {
    // no-op — see tick()
  }

  tick(deltaMs: number): void {
    if (!this.graphics) return;

    if (this.markers.size === 0) {
      this.clearVisuals();
      this.elapsedMs = 0;
      return;
    }

    this.elapsedMs += deltaMs;
    this.draw();
    // Keep the rAF loop warm while anything is generating.
    this.context.requestAnimation();
  }

  private draw(): void {
    const g = this.graphics;
    const text = this.text;
    if (!g || !text) return;

    // Use the most-recently-set marker (single run in practice).
    let marker: GenerationStatusMarker | undefined;
    for (const m of this.markers.values()) marker = m;
    if (!marker) {
      this.clearVisuals();
      return;
    }

    const graph = this.context.state.getGraph();
    if (!graph.getNode(marker.frameId)) {
      this.clearVisuals();
      return;
    }

    const { x: vpX, y: vpY, scale } = this.context.state.getViewport();
    const w = getNodeWorldBounds(graph, marker.frameId);
    const fb = {
      x: w.x * scale + vpX,
      y: w.y * scale + vpY,
      width: w.width * scale,
      height: w.height * scale,
    };

    const light = this.context.state.getTheme().theme === 'light';

    // Header (top-left), bottom edge GENERATION_STATUS_OFFSET_PX above the frame top.
    text.text = marker.label;
    text.style = new TextStyle({
      fontSize: GENERATION_STATUS_FONT_PX,
      fill: light ? GENERATION_STATUS_LABEL_COLOR_LIGHT : GENERATION_STATUS_LABEL_COLOR_DARK,
      fontFamily: 'Inter, sans-serif',
    });
    text.visible = true;
    text.x = fb.x;
    text.y = fb.y - GENERATION_STATUS_OFFSET_PX - GENERATION_STATUS_FONT_PX;

    // 3-dot loader (top-right), vertically centered on the header.
    const R = GENERATION_LOADER_DOT_RADIUS;
    const GAP = GENERATION_LOADER_DOT_GAP;
    const count = GENERATION_LOADER_DOT_COUNT;
    const idx = loaderDotIndex(this.elapsedMs, GENERATION_LOADER_STEP_MS, count);
    const colors = dotColors(idx, count);

    const cy = fb.y - GENERATION_STATUS_OFFSET_PX - GENERATION_STATUS_FONT_PX + GENERATION_STATUS_FONT_PX / 2;
    const totalW = count * (2 * R) + (count - 1) * GAP;
    const startCx = fb.x + fb.width - totalW + R; // leftmost dot center

    g.clear();
    for (let i = 0; i < count; i++) {
      const cx = startCx + i * (2 * R + GAP);
      g.circle(cx, cy, R);
      g.fill({ color: colors[i], alpha: 1 });
    }
  }

  private clearVisuals(): void {
    this.graphics?.clear();
    if (this.text) this.text.visible = false;
  }

  destroy(): void {
    this.offKeyed?.();
    this.offKeyed = null;
    this.markers.clear();
    this.graphics?.destroy();
    this.graphics = null;
    this.text?.destroy();
    this.text = null;
  }
}
