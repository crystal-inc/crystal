import { useEffect, useState } from 'react';
import { LayoutTemplate, ChevronRight, ChevronLeft } from 'lucide-react';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { Pill } from '@repo/ui-kit/containers/Pill';
import { getAiConfig } from '@repo/engine/nodes';
import { commandRegistry } from '@repo/ai/runtime';
import { REQUEST_LAYOUTS_COMMAND } from '@repo/ai/experiments/alt-layouts';
import { useAiMode } from '@/features/editor/core/hooks/useAiAgent';
import { useSelectedIds } from '@/features/editor/core/hooks/useSelection';
import { useSceneNode, useSceneStore } from '@/features/editor/core/stores/scene';
import { useAiLayoutsStore } from '@/features/editor/core/stores/aiLayouts';
import { useAiLayoutCarousel, AI_GHOST_FRAME_GAP } from '@/features/editor/core/hooks/useAiLayoutCarousel';
import { resolveLayoutTargetFrame } from '@/features/editor/core/ai-layouts/resolveLayoutTargetFrame';
import { anchorTopRight, type CanvasAnchorPosition } from '@/features/editor/core/hooks/useCanvasAnchor';
import { CanvasAnchor } from './CanvasAnchor';

/**
 * Side gap (screen px) between the frame's right edge and the pill. Tracks the
 * FRAME's on-screen zoom (viewport.scale) so it stays PROPORTIONAL to the frame
 * at every zoom — it shrinks as you zoom out (instead of looking big next to a
 * small frame) and grows as you zoom in (so a huge frame isn't crowded), with
 * just a sliver floor far out. No upper cap: a cap freezes the gap while the
 * frame keeps growing, which reads as too tight at extreme zoom-in.
 */
const SIDE_GAP_SLOPE = 10; // screen-px gap per 1.0 viewport scale
const SIDE_GAP_MIN = 2; // floor — a sliver remains when far zoomed out
/**
 * The pill's lift distance when expanded, in the host's LOCAL space (so it
 * scales with the pill — that's what keeps the lift's toggle animation clean).
 */
const LIFT_GAP = 10;
/** Pill size at/below ZOOM_AT_MIN (zoomed out) — the max-shrink floor. */
const MIN_SCALE = 0.4;
/**
 * The pill eases LINEARLY between MIN_SCALE and full size (1) across this zoom
 * range: at/above ZOOM_AT_MAX it's full size (never grows past it on zoom-in),
 * at/below ZOOM_AT_MIN it's MIN_SCALE.
 */
const ZOOM_AT_MIN = 0.25;
const ZOOM_AT_MAX = 2.5;

/** Pink used while the pill is expanded — matches the AI-mode selection outline. */
const AI_PINK = '#DC8FE8';
const ICON_GRAY = '#75787E';

/**
 * How long the "no layouts suggested" message lingers before the pill collapses
 * back to idle on its own. Long enough to read, short enough not to nag.
 */
const EMPTY_RESULT_DISMISS_MS = 2500;

/**
 * Pill positioner (the `CanvasAnchor` escape hatch). Reuses `anchorTopRight`,
 * then appends a zoom-eased scale (capped at 1 on zoom-in, easing down on
 * zoom-out). The side gap tracks the FRAME's zoom so it stays proportional.
 */
const positionAiPill: CanvasAnchorPosition = (geom, el) => {
  const t = Math.min(1, Math.max(0, (geom.viewport.scale - ZOOM_AT_MIN) / (ZOOM_AT_MAX - ZOOM_AT_MIN)));
  const scale = MIN_SCALE + (1 - MIN_SCALE) * t;
  const gap = Math.max(SIDE_GAP_MIN, SIDE_GAP_SLOPE * geom.viewport.scale);
  anchorTopRight({ x: gap })(geom, el);
  el.style.transform += ` scale(${scale})`;
};

/**
 * Carousel-chrome positioner — pins the control's TOP-RIGHT to the GHOST's
 * top-right corner, inset inward (Option B: badge sits on the design corner),
 * and scales it 1:1 with the frame (`viewport.scale`, unclamped — exactly like
 * the design content) so it stays a constant fraction of the ghost instead of
 * dominating a small / zoomed-out frame.
 *
 * The ghost isn't in the real graph, so we derive its on-screen rect from the
 * source's screen rect + `AI_GHOST_FRAME_GAP` (same size, one gap to the right).
 * Transform reads right→left: `translateX(-100%)` right-aligns (element width,
 * scale-independent), `scale(s)` grows it toward that pinned top-right corner
 * (CanvasAnchor's `transform-origin: 0 0` keeps the composition exact), then the
 * `translate(px,py)` lands the corner. Inset scales too, so it tracks the frame.
 */
const BADGE_INSET = 8; // world-ish inset at zoom 1; scales with the frame
const positionCarouselBadge: CanvasAnchorPosition = ({ screen, viewport }, el) => {
  const s = viewport.scale;
  const gapPx = AI_GHOST_FRAME_GAP * s;
  const ghostRight = screen.x + screen.width + gapPx + screen.width;
  const inset = BADGE_INSET * s;
  el.style.transform = `translate(${ghostRight - inset}px, ${screen.y + inset}px) scale(${s}) translateX(-100%)`;
};

/**
 * Positions + sizes the "generating" placeholder to cover the ghost slot exactly
 * — the source frame's on-screen rect, one FRAME_GAP to the right (so the gradient
 * border appears right where the proposed layout will land).
 */
const positionGeneratingGhost: CanvasAnchorPosition = ({ screen, viewport }, el) => {
  const gapPx = AI_GHOST_FRAME_GAP * viewport.scale;
  el.style.transform = `translate(${screen.x + screen.width + gapPx}px, ${screen.y}px)`;
  el.style.width = `${screen.width}px`;
  el.style.height = `${screen.height}px`;
};

/**
 * AI mode's per-frame action button — a pill anchored just OUTSIDE the
 * top-right of the focused frame, tracking it across pan / zoom. Shown only
 * when AI mode is on AND exactly one frame is selected.
 *
 * First consumer of the generic `CanvasAnchor` primitive; owns its own policy —
 * the visibility gate, the look, the zoom-scaling, and the click action: a
 * toggle that expands into the alt-layout carousel and collapses back.
 */
export function AiFrameButton() {
  const aiMode = useAiMode();
  const selectedIds = useSelectedIds();

  if (!aiMode) return null;
  if (selectedIds.size !== 1) return null;

  const frameId = [...selectedIds][0]!;
  // Key by id so the expand / carousel state resets when the focused frame changes.
  return <AiFrameButtonForNode key={frameId} nodeId={frameId} />;
}

function AiFrameButtonForNode({ nodeId }: { nodeId: string }) {
  const node = useSceneNode(nodeId);
  // Real-site imports (and any deeply-nested design) bury the content under a
  // chain of single-child wrapper frames — selecting the page then yields one
  // atom and nothing to propose. Operate on the first frame that actually has
  // ≥2 blocks. No-op for a hand-built frame the user selected directly. The pill
  // + ghost anchor to this target so they sit on the content being rearranged.
  const graph = useSceneStore.getState().graph;
  const targetId = graph ? resolveLayoutTargetFrame(graph, nodeId) : nodeId;
  const targetNode = useSceneNode(targetId);
  const [lifted, setLifted] = useState(false);
  // The carousel owns all ghost lifecycle (stage / morph / teardown), driven by
  // the AI layouts store. Called unconditionally (before the early return).
  const carousel = useAiLayoutCarousel(targetNode, lifted);

  // Reset the layouts store when this frame's button unmounts (frame switch / AI
  // off) so a stale result never leaks into the next session.
  useEffect(() => () => useAiLayoutsStore.getState().reset(), []);

  // Generation finished but produced nothing renderable — either the experiment
  // pushed `options: []` (model error / no children) or the carousel validated
  // every option away. The generating ghost already stops (it's gated on
  // `status === 'generating'`); show a brief "nothing suggested" note instead.
  const emptyResult = lifted && carousel.status === 'ready' && carousel.count === 0;

  // Auto-dismiss the empty-result note: collapse the pill + reset the store after
  // a short read window. Timer starts when the empty state becomes true and is
  // cleared on cleanup / when it flips false, so it never leaks or double-fires.
  useEffect(() => {
    if (!emptyResult) return;
    const timer = window.setTimeout(() => {
      setLifted(false);
      useAiLayoutsStore.getState().reset();
    }, EMPTY_RESULT_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [emptyResult]);

  // Expand ⇄ collapse. On expand, ask the experiment to generate (it idles
  // awaiting this command) and enter the generating state; on collapse, reset.
  const toggle = (): void => {
    const next = !lifted;
    setLifted(next);
    if (next) {
      useAiLayoutsStore.getState().request(targetId);
      commandRegistry.emit(REQUEST_LAYOUTS_COMMAND, { frameId: targetId });
    } else {
      useAiLayoutsStore.getState().reset();
    }
  };

  // Eligibility from the engine's typeConfig (`ai.layoutButton`), NOT a node.type
  // branch — same per-type registry as every other knob.
  if (!node || !getAiConfig(node).layoutButton) return null;

  return (
    <>
      <CanvasAnchor target={{ nodeId: targetId }} position={positionAiPill}>
        {/* Glass morphism from ui-kit (theme `--glass-*`) instead of a hand-rolled
            white pill — clones the button, so its lift transform/transition survive. */}
        <Glass>
          <button
            type="button"
            aria-label="AI layouts"
            onClick={toggle}
            style={{
              // Lifted: sit fully ABOVE the frame's top with a LIFT_GAP gap below
              // the pill (`-100%` = the pill's own height). Animates back on collapse.
              transform: lifted ? `translateY(calc(-100% - ${LIFT_GAP}px))` : 'translateY(0)',
              transition: 'transform 280ms cubic-bezier(0.34, 1.4, 0.64, 1)',
            }}
            className="flex items-center gap-2 rounded-2xl px-4 py-3"
          >
            <LayoutTemplate
              className="size-5"
              style={{ color: lifted ? AI_PINK : ICON_GRAY, transition: 'color 200ms ease' }}
            />
            <ChevronRight
              className="size-5"
              style={{
                color: lifted ? AI_PINK : ICON_GRAY,
                transform: lifted ? 'rotate(90deg)' : 'rotate(0deg)',
                transition: 'color 200ms ease, transform 280ms cubic-bezier(0.34, 1.4, 0.64, 1)',
              }}
            />
          </button>
        </Glass>
      </CanvasAnchor>

      {lifted && carousel.status === 'generating' && (
        <CanvasAnchor target={{ nodeId: targetId }} position={positionGeneratingGhost}>
          {/* Rotating gradient border over the ghost slot while the AI proposes. */}
          <div className="ai-generating-ghost" />
        </CanvasAnchor>
      )}

      {lifted && carousel.status === 'ready' && carousel.count > 0 && (
        <CanvasAnchor target={{ nodeId: targetId }} position={positionCarouselBadge}>
          {/* ui-kit Pill = Glass + `flex items-center rounded-full p-1`. */}
          <Pill className="gap-0.5">
            <button
              type="button"
              aria-label="Previous layout"
              onClick={carousel.prev}
              className="flex size-4 items-center justify-center rounded-full text-[var(--foreground-muted)] hover:bg-black/5"
            >
              <ChevronLeft className="size-3" />
            </button>
            <span className="min-w-[1.5rem] text-center text-[10px] font-medium tabular-nums text-[var(--foreground)]">
              {carousel.index + 1} / {carousel.count}
            </span>
            <button
              type="button"
              aria-label="Next layout"
              onClick={carousel.next}
              className="flex size-4 items-center justify-center rounded-full text-[var(--foreground-muted)] hover:bg-black/5"
            >
              <ChevronRight className="size-3" />
            </button>
          </Pill>
        </CanvasAnchor>
      )}

      {emptyResult && (
        <CanvasAnchor target={{ nodeId: targetId }} position={positionCarouselBadge}>
          {/* Brief note where the proposed layout would have landed; auto-dismisses. */}
          <Pill className="px-2 py-0.5">
            <span className="whitespace-nowrap text-[10px] font-medium text-[var(--foreground-muted)]">
              AI nie zaproponowało układów
            </span>
          </Pill>
        </CanvasAnchor>
      )}
    </>
  );
}
