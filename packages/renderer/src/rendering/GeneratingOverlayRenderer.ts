// packages/renderer/src/rendering/GeneratingOverlayRenderer.ts
import { Container, Graphics, FillGradient } from 'pixi.js';
import { getNodeWorldBounds } from '@repo/engine/geometry';
import { getParentingConfig } from '@repo/engine/nodes';
import type { EngineContext } from '../core/EnginePlugin';
import { BaseRenderer } from './RenderingLayer';
import type { DirtyFlags } from '../types';
import {
  SKELETON_RADIUS,
  SKELETON_BORDER_RADIUS,
  GENERATING_BORDER_COLOR,
  GENERATING_BORDER_WIDTH,
  GENERATING_BORDER_PEAK_ALPHA,
  GENERATING_BORDER_SPEED,
  GENERATING_BORDER_COMETS,
  GENERATING_BORDER_COMET_WIDTH,
  GENERATING_BORDER_SEG_PX,
  GENERATING_PLAIN_BORDER_COLOR,
  GENERATING_PLAIN_BORDER_WIDTH,
  GENERATING_PLAIN_BORDER_ALPHA,
  GENERATING_FILL_LIGHT,
  GENERATING_FILL_DARK,
  GENERATING_FILL_ALPHA,
  SKELETON_IMAGE_FILL_DARK,
  SKELETON_IMAGE_FILL_LIGHT,
  SKELETON_IMAGE_FILL_ALPHA,
  SKELETON_IMAGE_BORDER_COLOR,
  SKELETON_IMAGE_BORDER_WIDTH,
  SKELETON_IMAGE_BORDER_ALPHA,
  SKELETON_IMAGE_GLYPH_COLOR,
  SKELETON_IMAGE_GLYPH_ALPHA,
  SKELETON_IMAGE_GLYPH_FRAC,
  SKELETON_IMAGE_GLYPH_MIN_PX,
  SKELETON_IMAGE_GLYPH_MAX_PX,
  GENERATING_GHOST_FILL_LIGHT,
  GENERATING_GHOST_FILL_DARK,
  GENERATING_GHOST_FILL_ALPHA,
  GENERATING_GHOST_RADIUS,
  GENERATING_ACTIVE_BORDER_COLOR,
  GENERATING_ACTIVE_BORDER_WIDTH,
  GENERATING_ACTIVE_BORDER_ALPHA,
  GENERATION_PULSE_COLOR,
  GENERATION_PULSE_DEPTH_PX,
  GENERATION_PULSE_MAX_ALPHA,
  GENERATION_PULSE_MIN_FACTOR,
  GENERATION_PULSE_PERIOD_MS,
  GENERATION_PULSE_ATTACK,
  GENERATION_PULSE_OVERSHOOT,
} from '../config';
import { appearFadeAlpha, removeFadeAlpha } from './generatingOverlayPhase';

/**
 * Marker key prefix written by the AI agent producer (`@repo/ai`) on run start.
 * Full key shape: `ai/generating/{id}`. The renderer is producer-agnostic
 * — it only knows the prefix + the payload shape it parses below.
 */
const GENERATING_KEY_PATTERN = 'ai/generating/*';

type ScreenBounds = { x: number; y: number; width: number; height: number };

/** Streak intensity (0..1) at perimeter fraction `f`, given the lead streak head
 *  position `head` (0..1, moving with time). `GENERATING_BORDER_COMETS` streaks
 *  are spaced evenly around the perimeter; each is bright (1) at its center and
 *  fades to 0 over `GENERATING_BORDER_COMET_WIDTH`. Returns the strongest streak's
 *  intensity at `f` (0 where no streak reaches → transparent). */
function streakIntensity(f: number, head: number): number {
  const half = GENERATING_BORDER_COMET_WIDTH / 2;
  let best = 0;
  for (let k = 0; k < GENERATING_BORDER_COMETS; k += 1) {
    const center = (head + k / GENERATING_BORDER_COMETS) % 1;
    let d = Math.abs(f - center);
    if (d > 0.5) d = 1 - d; // circular distance around the loop
    if (d < half) {
      const x = d / half; // 0 at center → 1 at edge
      const v = (Math.cos(x * Math.PI) + 1) / 2; // smooth 1 → 0
      if (v > best) best = v;
    }
  }
  return best;
}

/** Sample a rounded-rect outline into ~`step`-px-spaced points, clockwise from the
 *  top edge. Used to stroke the animated gradient border segment by segment. */
function roundedRectPerimeter(
  b: ScreenBounds,
  r: number,
  step: number,
): ReadonlyArray<{ x: number; y: number }> {
  const { x, y, width: w, height: h } = b;
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  const out: { x: number; y: number }[] = [];
  const seg = Math.max(2, step);
  const line = (x0: number, y0: number, x1: number, y1: number): void => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.round(len / seg));
    for (let k = 0; k < n; k += 1) {
      const t = k / n;
      out.push({ x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t });
    }
  };
  const arc = (cx: number, cy: number, a0: number, a1: number): void => {
    const len = rad * Math.abs(a1 - a0);
    const n = Math.max(1, Math.round(len / seg));
    for (let k = 0; k < n; k += 1) {
      const a = a0 + (a1 - a0) * (k / n);
      out.push({ x: cx + Math.cos(a) * rad, y: cy + Math.sin(a) * rad });
    }
  };
  line(x + rad, y, x + w - rad, y); // top
  arc(x + w - rad, y + rad, -Math.PI / 2, 0); // top-right
  line(x + w, y + rad, x + w, y + h - rad); // right
  arc(x + w - rad, y + h - rad, 0, Math.PI / 2); // bottom-right
  line(x + w - rad, y + h, x + rad, y + h); // bottom
  arc(x + rad, y + h - rad, Math.PI / 2, Math.PI); // bottom-left
  line(x, y + h - rad, x, y + rad); // left
  arc(x + rad, y + rad, Math.PI, Math.PI * 1.5); // top-left
  return out;
}

/** Element skeleton shape hint — drives the placeholder geometry.
 *  - `image`   — Stitch-style IMAGE placeholder: a rounded rect with a FAINT
 *    theme-aware fill + a thin AI_PINK border and a centered "image" glyph
 *    (mountain triangle + sun circle) in AI_PINK. This is the ONLY placeholder
 *    Stitch draws — shown on image leaves until the real image arrives.
 *  - everything else — NO placeholder is drawn. Text / buttons / containers show
 *    their real content with no skeleton; their transparent layout placeholder
 *    just reserves the slot. These shape values are accepted by the parser for
 *    back-compat but render nothing. */
export type SkeletonShape = 'image' | 'box' | 'bars' | 'surface' | 'border' | 'plainBorder' | 'ghost' | 'pulse';

/**
 * The two marker shapes the overlay accepts, parsed defensively (the renderer
 * must NOT import `@repo/ai`):
 *
 *  - FRAME (legacy / back-compat): parsed but NEVER drawn. Stitch shows no
 *    chrome on the screen frame — no edge-glow, no accent border. The producer
 *    no longer writes frame markers; we keep parsing them so a stray legacy push
 *    is a harmless no-op rather than a malformed-drop.
 *      `{ frameId, bounds? }`               — legacy shape
 *      `{ kind: 'frame', id, bounds? }`     — explicit shape
 *
 *  - ELEMENT: the only drawn marker. `shape: 'image'` draws the Stitch image
 *    placeholder (faint box + thin pink border + image glyph); any other shape
 *    draws nothing.
 *      `{ kind: 'element', id, bounds?, shape }`
 *      (`shape` defaults to `'box'` when absent — which draws nothing.)
 */
type GeneratingMarker =
  | { kind: 'frame'; id: string; bounds?: ScreenBounds }
  | { kind: 'element'; id: string; bounds?: ScreenBounds; shape: SkeletonShape; filled?: boolean; active?: boolean };

function isBounds(v: unknown): v is ScreenBounds {
  if (typeof v !== 'object' || v === null) return false;
  const b = v as Record<string, unknown>;
  return (
    typeof b.x === 'number' &&
    typeof b.y === 'number' &&
    typeof b.width === 'number' &&
    typeof b.height === 'number'
  );
}

/**
 * Parse an opaque keyed-presence value into a `GeneratingMarker`, or `null` if
 * malformed. Accepts the legacy `{ frameId, bounds? }` shape, the explicit
 * `{ kind: 'frame', id, bounds? }` shape, and the element skeleton
 * `{ kind: 'element', id, bounds?, shape }` shape. For BOTH frame and element
 * markers `bounds` is OPTIONAL — the renderer resolves bounds live from the
 * scene by id and uses payload `bounds` only as a fallback. The `shape` field
 * defaults to `'box'` when absent or unrecognized. Frame markers parse but are
 * never drawn (the frame gets no treatment in the Stitch theatre).
 */
export function parseGeneratingMarker(v: unknown): GeneratingMarker | null {
  if (typeof v !== 'object' || v === null) return null;
  const m = v as Record<string, unknown>;

  // Legacy frame shape: { frameId, bounds? }.
  if (typeof m.frameId === 'string') {
    return { kind: 'frame', id: m.frameId, bounds: isBounds(m.bounds) ? m.bounds : undefined };
  }

  // Explicit shapes require a string id.
  if (typeof m.id !== 'string') return null;

  if (m.kind === 'frame') {
    return { kind: 'frame', id: m.id, bounds: isBounds(m.bounds) ? m.bounds : undefined };
  }

  if (m.kind === 'element') {
    const shape: SkeletonShape =
      m.shape === 'image'
        ? 'image'
        : m.shape === 'pulse'
          ? 'pulse'
          : m.shape === 'ghost'
          ? 'ghost'
          : m.shape === 'border'
            ? 'border'
            : m.shape === 'plainBorder'
              ? 'plainBorder'
              : m.shape === 'bars'
                ? 'bars'
                : m.shape === 'surface'
                  ? 'surface'
                  : 'box';
    const bounds = isBounds(m.bounds) ? m.bounds : undefined;
    return { kind: 'element', id: m.id, bounds, shape, filled: m.filled === true, active: m.active === true };
  }

  return null;
}

/** Per-id removal-fade tracking — set when a marker is cleared. */
interface RemovingState {
  /** elapsedMs value at which the fade began. */
  removeStartMs: number;
  /** The marker snapshot to keep drawing (faded) until the fade completes. */
  marker: GeneratingMarker;
}

/**
 * Draws the AI "generation theatre" placeholders over `ai/generating/{id}` keyed
 * presence markers. Matching Google Stitch exactly, the ONLY treatment is the
 * IMAGE placeholder: a rounded rect with a faint theme-aware fill + a thin
 * AI_PINK border and a centered "image" glyph (mountain triangle + sun circle)
 * in AI_PINK, drawn over `{ kind: 'element', shape: 'image' }` markers until the
 * real image swaps in.
 *
 *  - The screen FRAME gets NO treatment (no edge-glow, no border).
 *  - Text / buttons / containers get NO placeholder — they reveal real with no
 *    skeleton; their markers (if any) draw nothing.
 *
 * Lives on the UI (screen-space) layer and animates from the `tick(deltaMs)`
 * hook, re-arming `requestAnimation` while any marker (or in-flight removal
 * fade) exists so idle scenes stay cheap. Only `appearFadeAlpha` /
 * `removeFadeAlpha` ease the image-icon in/out.
 */
export class GeneratingOverlayRenderer extends BaseRenderer {
  readonly name = 'generatingOverlay';
  /** Root on the UI layer. */
  private root: Container | null = null;
  /** Frame-clipped container holding `base` + `pulseGfx` (masked by `clipMask`). */
  private clipped: Container | null = null;
  /** Graphics the ghosts / borders / image placeholders are drawn into. */
  private base: Graphics | null = null;
  /** Separate Graphics for the phase-1 pulse (4 edge gradient bands), drawn on
   *  its own layer so it composites below the crisp ghosts/borders in `base`. */
  private pulseGfx: Graphics | null = null;
  /** Clip mask applied to `clipped`: the union of the SCREEN-frame rounded-rects
   *  every active marker belongs to, so a generating element's ghost/border/pulse
   *  never spills past the frame it's inside (matching how the frame clips its
   *  real content). Rebuilt each draw. */
  private clipMask: Graphics | null = null;
  /** Four cached edge gradients for the pulse bands (edge color → transparent),
   *  one per direction, in LOCAL texture space (0–1 relative to each band rect)
   *  so the SAME gradient instances serve every band, every frame, every marker.
   *  Created lazily once and destroyed with the renderer. The previous code
   *  allocated 4 fresh `FillGradient`s PER FRAME inside `drawPulse` — at 60fps
   *  over a minutes-long thinking pulse that leaked tens of thousands of GPU
   *  gradient textures and eventually LOST THE WEBGL CONTEXT (dead canvas until
   *  reload). The breathing alpha animates on the fill style instead. */
  private pulseGradients: FillGradient[] | null = null;
  /** Active markers keyed by element/frame id (last writer wins per id). */
  private markers = new Map<string, GeneratingMarker>();
  /** Ids mid removal fade (placeholder fading out after its marker cleared). */
  private removing = new Map<string, RemovingState>();
  /** elapsedMs at which each active marker first appeared → drives the fade-in. */
  private appearedAt = new Map<string, number>();
  private elapsedMs = 0;
  private hasDrawn = false;
  private offKeyed: (() => void) | null = null;

  /** Single gate so OS reduce-motion can suppress the fade animation. When
   *  false, the image placeholder renders fully opaque (no fade). */
  private animationsEnabled = true;

  init(context: EngineContext): void {
    super.init(context);
    this.root = new Container();
    this.root.interactive = false;

    // Frame-clipped layer holding both the crisp overlay (base) and the blurred
    // pulse. Masking the parent clips both with one mask; the blur on pulseGfx
    // applies before the mask, so the soft glow is clipped at the frame edge.
    this.clipped = new Container();
    this.clipped.interactive = false;

    this.base = new Graphics();
    this.base.interactive = false;

    this.pulseGfx = new Graphics();
    this.pulseGfx.interactive = false;

    this.clipped.addChild(this.base, this.pulseGfx);
    this.root.addChild(this.clipped);

    // Mask the clipped layer to the screen frame(s) so overlay borders/ghosts/
    // pulse are clipped at the frame edge instead of spilling out. The mask child
    // is excluded from rendering by PixiJS when assigned as a mask.
    this.clipMask = new Graphics();
    this.clipMask.interactive = false;
    this.root.addChild(this.clipMask);
    this.clipped.mask = this.clipMask;

    context.layers.ui.addChild(this.root);

    this.offKeyed = context.presence.subscribeKeyed(
      GENERATING_KEY_PATTERN,
      (_userId, key, value) => {
        const id = this.idFromKey(key);
        if (value == null) {
          // Marker cleared. The image placeholder quick-fades out.
          this.beginRemoveOrDrop(id);
        } else {
          const marker = parseGeneratingMarker(value);
          if (!marker) return; // ignore malformed pushes (don't nuke a live overlay)
          this.markers.set(marker.id, marker);
          // A fresh marker for this id cancels any in-flight removal fade.
          this.removing.delete(marker.id);
          // Record first-appearance so the placeholder fades IN rather than popping.
          if (!this.appearedAt.has(marker.id)) this.appearedAt.set(marker.id, this.elapsedMs);
        }
        // Wake the loop so tick() picks up the change immediately.
        context.requestRender();
      },
    );
  }

  /** `ai/generating/{id}` → `{id}`. */
  private idFromKey(key: string): string {
    const slash = key.lastIndexOf('/');
    return slash >= 0 ? key.slice(slash + 1) : key;
  }

  /**
   * Marker removed for `id`. The image placeholder quick-fades out (we keep the
   * last marker snapshot so we still have its shape + bounds).
   */
  private beginRemoveOrDrop(id: string): void {
    const existing = this.markers.get(id);
    this.markers.delete(id);
    this.appearedAt.delete(id);
    if (existing && !this.removing.has(id)) {
      this.removing.set(id, { removeStartMs: this.elapsedMs, marker: existing });
    }
  }

  // Drawing is driven from tick() (continuous animation), not from the
  // dirty-gated update() path — tick runs every frame while we re-arm
  // requestAnimation, update() only on discrete state changes.
  shouldUpdate(_dirty: DirtyFlags): boolean {
    return false;
  }

  update(_dirty: DirtyFlags): void {
    // no-op — see tick()
  }

  tick(deltaMs: number): void {
    if (!this.base) return;

    if (this.markers.size === 0 && this.removing.size === 0) {
      // Idle: clear once, don't re-arm animation.
      if (this.hasDrawn) {
        this.base.clear();
        this.hasDrawn = false;
        this.context.requestRender();
      }
      this.elapsedMs = 0;
      return;
    }

    // Advance the clock even when reduce-motion is on so removal fades progress.
    this.elapsedMs += deltaMs;
    this.draw();
    // Keep the rAF loop warm for the next frame while anything is generating.
    this.context.requestAnimation();
  }

  /** Resolve a node's screen bounds: prefer LIVE scene bounds (tracks
   *  auto-layout reflow / late-settling frames), fall back to the payload
   *  bounds. */
  private nodeScreenBounds(id: string, fallback?: ScreenBounds): ScreenBounds | null {
    const { x: vpX, y: vpY, scale } = this.context.state.getViewport();
    const graph = this.context.state.getGraph();
    if (graph.getNode(id)) {
      const w = getNodeWorldBounds(graph, id);
      return {
        x: w.x * scale + vpX,
        y: w.y * scale + vpY,
        width: w.width * scale,
        height: w.height * scale,
      };
    }
    if (fallback) {
      return {
        x: fallback.x * scale + vpX,
        y: fallback.y * scale + vpY,
        width: fallback.width * scale,
        height: fallback.height * scale,
      };
    }
    return null;
  }

  private draw(): void {
    const base = this.base;
    if (!base) return;
    base.clear();
    this.pulseGfx?.clear();
    this.rebuildClipMask();
    this.hasDrawn = true;
    // Flow clock for the animated gradient border (frozen under reduce-motion).
    const timeSec = this.animationsEnabled ? this.elapsedMs / 1000 : 0;

    for (const marker of this.markers.values()) {
      // Fade the placeholder IN on first appearance, 1 when motion off.
      const appear = this.animationsEnabled
        ? appearFadeAlpha(this.elapsedMs - (this.appearedAt.get(marker.id) ?? this.elapsedMs))
        : 1;
      this.drawMarker(base, marker, appear, timeSec);
    }

    // In-flight removal fades — keep drawing each marker, fading out.
    for (const [id, rem] of this.removing) {
      const fade = removeFadeAlpha(this.elapsedMs - rem.removeStartMs);
      if (fade <= 0) {
        this.removing.delete(id);
        continue;
      }
      this.drawMarker(base, rem.marker, fade, timeSec);
    }
  }

  /**
   * Rebuild the clip mask for `base`: the union of the SCREEN-frame rounded-rects
   * that every active (and fading-out) marker belongs to. A child element being
   * generated near the frame edge then has its ghost/border clipped at the frame
   * boundary instead of spilling outside — matching how the frame clips its real
   * content. Markers with NO container ancestor (a truly top-level element) fall
   * back to their own padded rect so their border isn't clipped.
   */
  private rebuildClipMask(): void {
    const mask = this.clipMask;
    if (!mask) return;
    mask.clear();

    // Two buckets: exact frame rects (children clip to the frame edge) and
    // padded self rects (top-level markers with no frame → effectively unclipped).
    const frameIds = new Set<string>();
    const selfIds = new Set<string>();
    const bucket = (id: string): void => {
      const clipId = this.clipFrameForNode(id);
      if (clipId) frameIds.add(clipId);
      else selfIds.add(id);
    };
    for (const m of this.markers.values()) bucket(m.id);
    for (const [, rem] of this.removing) bucket(rem.marker.id);

    const { scale } = this.context.state.getViewport();
    const graph = this.context.state.getGraph();

    for (const id of frameIds) {
      const b = this.nodeScreenBounds(id);
      if (!b || b.width <= 0 || b.height <= 0) continue;
      const node = graph.getNode(id);
      const crRaw = node?.components.cornerRadius?.cornerRadius;
      const cr = (typeof crRaw === 'number' ? crRaw : Array.isArray(crRaw) ? crRaw[0] : 0) * scale;
      const radius = Math.max(0, Math.min(cr, b.width / 2, b.height / 2));
      mask.roundRect(b.x, b.y, b.width, b.height, radius);
      mask.fill(0xffffff);
    }
    // Padded so a standalone marker's own border (centred on its perimeter) is
    // never clipped — the goal is only to contain elements WITHIN a frame.
    const PAD = 64;
    for (const id of selfIds) {
      const b = this.nodeScreenBounds(id);
      if (!b || b.width <= 0 || b.height <= 0) continue;
      mask.rect(b.x - PAD, b.y - PAD, b.width + PAD * 2, b.height + PAD * 2);
      mask.fill(0xffffff);
    }
  }

  /**
   * The SCREEN frame a marker should be clipped to: the TOP-MOST container
   * (frame / section) in its ancestor chain (the "main frame"), or the node
   * itself if it is that top-most container. Returns `null` when the node sits
   * under no container at all (a top-level non-frame element → don't clip).
   */
  private clipFrameForNode(id: string): string | null {
    const graph = this.context.state.getGraph();
    let cur = graph.getNode(id);
    let topContainer: string | null = null;
    let guard = 0;
    while (cur && guard < 64) {
      if (getParentingConfig(cur).acceptsChildren) topContainer = cur.id;
      if (!cur.parentId) break;
      cur = graph.getNode(cur.parentId);
      guard += 1;
    }
    return topContainer;
  }

  /**
   * Draw one marker. Frame markers draw NOTHING (the frame gets no treatment).
   * Element markers: `'image'` → the Stitch image placeholder; `'border'` → the
   * ANIMATED travelling streak around the perimeter (MAIN parent section frames);
   * `'plainBorder'` → a thin, static pink rounded outline (children); every other
   * shape draws nothing.
   */
  private drawMarker(base: Graphics, marker: GeneratingMarker, fade: number, timeSec: number): void {
    if (marker.kind === 'frame') {
      // Re-enabled: the AI-generating frame gets the SAME animated comet border
      // an element 'border' marker does. Bounds resolve identically (live scene
      // by id, payload `bounds` fallback). No fill behind the frame border.
      const frameBounds = this.nodeScreenBounds(marker.id, marker.bounds);
      if (frameBounds) this.drawBorder(base, marker.id, frameBounds, fade, timeSec, false);
      return;
    }
    if (
      marker.shape !== 'image' &&
      marker.shape !== 'border' &&
      marker.shape !== 'plainBorder' &&
      marker.shape !== 'ghost' &&
      marker.shape !== 'pulse'
    )
      return;
    const bounds = this.nodeScreenBounds(marker.id, marker.bounds);
    if (!bounds) return;
    if (marker.shape === 'image') this.drawImagePlaceholder(base, marker.id, bounds, fade);
    else if (marker.shape === 'pulse') {
      if (this.pulseGfx) this.drawPulse(this.pulseGfx, bounds, fade);
    } else if (marker.shape === 'ghost')
      this.drawGhost(base, marker.id, bounds, fade, marker.active === true);
    else if (marker.shape === 'plainBorder')
      this.drawPlainBorder(base, marker.id, bounds, fade, marker.filled === true);
    else this.drawBorder(base, marker.id, bounds, fade, timeSec, marker.filled === true);
  }

  /**
   * Phase-1 "thinking" PULSE: a soft pink inset glow at the frame's inner edges,
   * fading smoothly to a clear centre, breathing in and out. Drawn as FOUR linear
   * gradient bands — one per edge, each pink at the edge → transparent `depth` px
   * inward. The bands overlap at the corners (slightly stronger there, like the
   * reference) and the clip mask rounds the outer boundary to the frame. The
   * overall alpha is animated by a sine-wave pulse on `elapsedMs` (steady max
   * under reduce-motion); `fade` carries the appear/remove easing.
   *
   * `g` is `pulseGfx` (its own layer) so the crisp ghosts/borders stay sharp.
   */
  private drawPulse(g: Graphics, b: ScreenBounds, fade: number): void {
    if (b.width <= 0 || b.height <= 0 || fade <= 0.001) return;
    // SPRING breathe: a quick ease-out attack with a slight overshoot, then a
    // soft ease-in-out release — reads organic/springy rather than a flat sine.
    // `phase` ∈ [0, ~1+overshoot] across one cycle, continuous at the loop seam.
    let phase: number;
    if (!this.animationsEnabled) {
      phase = 1;
    } else {
      const p = (this.elapsedMs % GENERATION_PULSE_PERIOD_MS) / GENERATION_PULSE_PERIOD_MS;
      const attack = GENERATION_PULSE_ATTACK;
      if (p < attack) {
        // easeOutBack(a): overshoots past 1 near the top → the spring "kick".
        const a = p / attack;
        const c = GENERATION_PULSE_OVERSHOOT;
        phase = 1 + (c + 1) * Math.pow(a - 1, 3) + c * Math.pow(a - 1, 2);
      } else {
        // Soft cosine release 1→0 over the rest of the cycle.
        const r = (p - attack) / (1 - attack);
        phase = (1 + Math.cos(r * Math.PI)) / 2;
      }
    }
    const pulse = GENERATION_PULSE_MIN_FACTOR + (1 - GENERATION_PULSE_MIN_FACTOR) * phase;
    const alpha = GENERATION_PULSE_MAX_ALPHA * pulse * fade;
    if (alpha <= 0.002) return;

    const depth = Math.min(GENERATION_PULSE_DEPTH_PX, b.width / 2, b.height / 2);
    if (depth <= 0) return;

    const { x, y, width: w, height: h } = b;
    const [top, bottom, left, right] = this.getPulseGradients();

    // Each band: a rect filled with one of the four CACHED edge→clear gradients
    // (LOCAL texture space, so the gradient maps onto each band's own bounds).
    // The breathing alpha rides on the fill style — never re-bakes the gradient.
    g.rect(x, y, w, depth).fill({ fill: top!, alpha });
    g.rect(x, y + h - depth, w, depth).fill({ fill: bottom!, alpha });
    g.rect(x, y, depth, h).fill({ fill: left!, alpha });
    g.rect(x + w - depth, y, depth, h).fill({ fill: right!, alpha });
  }

  /** Lazily build the four static pulse-band gradients (top/bottom/left/right:
   *  full-alpha edge color at the frame boundary → transparent inward). */
  private getPulseGradients(): FillGradient[] {
    if (!this.pulseGradients) {
      const c = GENERATION_PULSE_COLOR;
      const rgb = `${(c >> 16) & 255},${(c >> 8) & 255},${c & 255}`;
      const colorStops = [
        { offset: 0, color: `rgba(${rgb},1)` },
        { offset: 1, color: `rgba(${rgb},0)` },
      ];
      const make = (sx: number, sy: number, ex: number, ey: number): FillGradient =>
        new FillGradient({
          type: 'linear',
          start: { x: sx, y: sy },
          end: { x: ex, y: ey },
          colorStops,
          textureSpace: 'local',
        });
      this.pulseGradients = [
        make(0.5, 0, 0.5, 1), // top band: edge at top → clear downward
        make(0.5, 1, 0.5, 0), // bottom band: edge at bottom → clear upward
        make(0, 0.5, 1, 0.5), // left band: edge at left → clear rightward
        make(1, 0.5, 0, 0.5), // right band: edge at right → clear leftward
      ];
    }
    return this.pulseGradients;
  }

  /**
   * Skeleton-screen GHOST body: an OPAQUE theme-aware grey rounded box drawn over a
   * committed-but-hidden node until it reveals real. When `active`, a solid pink
   * (#DC8FE8) outline is stroked on top — the single "currently generating" marker.
   */
  private drawGhost(g: Graphics, id: string, b: ScreenBounds, fade: number, active: boolean): void {
    if (b.width <= 0 || b.height <= 0 || fade <= 0.001) return;
    const radius = Math.min(GENERATING_GHOST_RADIUS, b.width / 2, b.height / 2);
    const fillColor = this.pageBackgroundIsLight(id) ? GENERATING_GHOST_FILL_LIGHT : GENERATING_GHOST_FILL_DARK;
    g.roundRect(b.x, b.y, b.width, b.height, radius);
    g.fill({ color: fillColor, alpha: GENERATING_GHOST_FILL_ALPHA * fade });
    if (active) {
      g.roundRect(b.x, b.y, b.width, b.height, radius);
      g.stroke({
        width: GENERATING_ACTIVE_BORDER_WIDTH,
        color: GENERATING_ACTIVE_BORDER_COLOR,
        alpha: GENERATING_ACTIVE_BORDER_ALPHA * fade,
      });
    }
  }

  /**
   * CHILD plain border: a thin, ordinary pink rounded-rect OUTLINE — no animation,
   * no travelling streak (the earliest, simplest treatment). `filled` draws the
   * grey #FAFAFA placeholder panel behind it (during the node's own dwell), the
   * same fill the animated border gets.
   */
  private drawPlainBorder(
    g: Graphics,
    id: string,
    b: ScreenBounds,
    fade: number,
    filled: boolean,
  ): void {
    if (b.width <= 0 || b.height <= 0 || fade <= 0.001) return;
    const radius = Math.min(SKELETON_BORDER_RADIUS, b.width / 2, b.height / 2);

    if (filled) {
      const fillColor = this.backgroundIsLight(id) ? GENERATING_FILL_LIGHT : GENERATING_FILL_DARK;
      g.roundRect(b.x, b.y, b.width, b.height, radius);
      g.fill({ color: fillColor, alpha: GENERATING_FILL_ALPHA * fade });
    }

    g.roundRect(b.x, b.y, b.width, b.height, radius);
    g.stroke({
      width: GENERATING_PLAIN_BORDER_WIDTH,
      color: GENERATING_PLAIN_BORDER_COLOR,
      alpha: GENERATING_PLAIN_BORDER_ALPHA * fade,
    });
  }

  /**
   * The "generating" border — an ANIMATED gradient outline that flows around the
   * element's rounded-rect perimeter while it's being generated (the pink→violet→
   * indigo AI gradient travelling around, like the reference). Drawn as a sequence
   * of short perimeter segments, each coloured from a cyclic palette sampled at
   * `(perimeterFraction + time*speed)` so the colours travel. No fill; the real
   * element fills the box on reveal. `fade` carries the appear/remove easing.
   */
  private drawBorder(
    g: Graphics,
    id: string,
    b: ScreenBounds,
    fade: number,
    timeSec: number,
    filled: boolean,
  ): void {
    if (b.width <= 0 || b.height <= 0 || fade <= 0.001) return;
    const radius = Math.min(SKELETON_BORDER_RADIUS, b.width / 2, b.height / 2);

    // Grey-pink placeholder fill behind the border (leaves only) — a filled card
    // while it generates, theme-aware via the background luminance.
    if (filled) {
      const fillColor = this.backgroundIsLight(id) ? GENERATING_FILL_LIGHT : GENERATING_FILL_DARK;
      g.roundRect(b.x, b.y, b.width, b.height, radius);
      g.fill({ color: fillColor, alpha: GENERATING_FILL_ALPHA * fade });
    }

    const pts = roundedRectPerimeter(b, radius, GENERATING_BORDER_SEG_PX);
    if (pts.length < 2) return;
    const head = (timeSec * GENERATING_BORDER_SPEED) % 1; // streak position, moving
    const n = pts.length;
    for (let i = 0; i < n; i += 1) {
      // Only segments under a travelling streak are drawn (bright→transparent);
      // the rest of the outline stays invisible.
      const intensity = streakIntensity(i / n, head);
      if (intensity <= 0.01) continue;
      const a = pts[i]!;
      const c = pts[(i + 1) % n]!;
      g.moveTo(a.x, a.y);
      g.lineTo(c.x, c.y);
      g.stroke({
        width: GENERATING_BORDER_WIDTH,
        color: GENERATING_BORDER_COLOR,
        alpha: intensity * GENERATING_BORDER_PEAK_ALPHA * fade,
      });
    }
  }

  /**
   * Stitch-style IMAGE placeholder: a rounded rect with a FAINT theme-aware fill
   * + a thin AI_PINK border, and a CENTERED "image" glyph drawn in AI_PINK — a
   * mountain (filled triangle) plus a small sun (circle) in the upper area. The
   * glyph scales to ~40% of the box's min dimension, clamped to a sane screen-px
   * range, centered. `fade` carries the appear/remove fade so the placeholder
   * eases in/out. Theme-aware fill via the bg-luminance palette.
   */
  private drawImagePlaceholder(g: Graphics, id: string, b: ScreenBounds, fade: number): void {
    if (b.width <= 0 || b.height <= 0 || fade <= 0.001) return;
    const radius = Math.min(SKELETON_RADIUS, b.width / 2, b.height / 2);
    const light = this.backgroundIsLight(id);
    const fillColor = light ? SKELETON_IMAGE_FILL_LIGHT : SKELETON_IMAGE_FILL_DARK;

    // Faint box fill + thin pink border.
    g.roundRect(b.x, b.y, b.width, b.height, radius);
    g.fill({ color: fillColor, alpha: SKELETON_IMAGE_FILL_ALPHA * fade });
    g.roundRect(b.x, b.y, b.width, b.height, radius);
    g.stroke({
      width: SKELETON_IMAGE_BORDER_WIDTH,
      color: SKELETON_IMAGE_BORDER_COLOR,
      alpha: SKELETON_IMAGE_BORDER_ALPHA * fade,
    });

    // Centered "image" glyph (mountain triangle + sun circle), scaled to the box.
    const glyph = Math.max(
      SKELETON_IMAGE_GLYPH_MIN_PX,
      Math.min(SKELETON_IMAGE_GLYPH_MAX_PX, Math.min(b.width, b.height) * SKELETON_IMAGE_GLYPH_FRAC),
    );
    // Don't draw a glyph that won't fit inside the box at all.
    if (glyph > b.width || glyph > b.height) return;
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    const half = glyph / 2;
    const left = cx - half;
    const top = cy - half;
    const glyphAlpha = SKELETON_IMAGE_GLYPH_ALPHA * fade;

    // Mountain: a filled triangle sitting on the glyph's lower edge, peak in the
    // lower-middle so it reads as a hill against the box.
    g.poly([
      left, top + glyph, // bottom-left
      left + glyph * 0.42, top + glyph * 0.45, // peak
      left + glyph, top + glyph, // bottom-right
    ]);
    g.fill({ color: SKELETON_IMAGE_GLYPH_COLOR, alpha: glyphAlpha });

    // Sun: a small circle in the upper-right area.
    g.circle(left + glyph * 0.74, top + glyph * 0.26, glyph * 0.13);
    g.fill({ color: SKELETON_IMAGE_GLYPH_COLOR, alpha: glyphAlpha });
  }

  /** Walk up the element's ancestors to the nearest opaque solid fill and decide
   *  if the background behind it is light (luminance > 0.5). Falls back to the
   *  app theme when no opaque fill is found in the chain. Drives the image
   *  placeholder's theme-aware faint fill (light wash on dark bg, dark on light). */
  private backgroundIsLight(id: string): boolean {
    const graph = this.context.state.getGraph();
    let cur = graph.getNode(id);
    let guard = 0;
    while (cur && guard < 64) {
      const fills = cur.components.fills?.fills;
      if (fills) {
        for (const f of fills) {
          if (f.visible && f.opacity > 0 && f.paint.type === 'solid' && f.paint.color.a > 0.5) {
            const { r, g, b } = f.paint.color; // 0–1
            return 0.299 * r + 0.587 * g + 0.114 * b > 0.5;
          }
        }
      }
      cur = cur.parentId ? graph.getNode(cur.parentId) : undefined;
      guard += 1;
    }
    return this.context.state.getTheme().theme === 'light';
  }

  /** Decide light/dark from the PAGE background (the rootmost ancestor frame's
   *  opaque fill), NOT the node's own fill. The skeleton ghost must be a UNIFORM
   *  neutral colour across the whole design — keying off each node's own fill
   *  makes dark-filled nodes (buttons, CTAs, dark sections) paint near-black
   *  while light ones stay invisible on white. Walks to the topmost ancestor,
   *  reads its first opaque solid fill, falls back to the app theme. */
  private pageBackgroundIsLight(id: string): boolean {
    const graph = this.context.state.getGraph();
    let root = graph.getNode(id);
    let guard = 0;
    while (root?.parentId && guard < 64) {
      const parent = graph.getNode(root.parentId);
      if (!parent) break;
      root = parent;
      guard += 1;
    }
    const fills = root?.components.fills?.fills;
    if (fills) {
      for (const f of fills) {
        if (f.visible && f.opacity > 0 && f.paint.type === 'solid' && f.paint.color.a > 0.5) {
          const { r, g, b } = f.paint.color; // 0–1
          return 0.299 * r + 0.587 * g + 0.114 * b > 0.5;
        }
      }
    }
    return this.context.state.getTheme().theme === 'light';
  }

  destroy(): void {
    this.offKeyed?.();
    this.offKeyed = null;
    if (this.pulseGradients) {
      for (const grad of this.pulseGradients) grad.texture.destroy(true);
      this.pulseGradients = null;
    }
    this.markers.clear();
    this.removing.clear();
    this.appearedAt.clear();
    if (this.clipped) this.clipped.mask = null;
    this.root?.destroy({ children: true });
    this.root = null;
    this.clipped = null;
    this.base = null;
    this.pulseGfx = null;
    this.clipMask = null;
  }
}
