import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cloneNode, type BaseNode } from '@repo/engine/nodes';
import { deepCloneSubtree, type LocalScene, type SceneGraph } from '@repo/engine/scene';
import { generateId } from '@repo/shared';
import type { AltLayoutOption } from '@repo/ai/experiments/alt-layouts';
import { getActiveLocalScene } from '@/features/editor/core/engine/activeLocalScene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useAiLayoutsStore, type AiLayoutsStatus } from '@/features/editor/core/stores/aiLayouts';
import { resolveLayoutTree, type Box } from '@/features/editor/core/ai-layouts/resolveLayoutTree';
import { makeLeafIntrinsic } from '@/features/editor/core/ai-layouts/measureLeafSize';
import { validateLayout } from '@/features/editor/core/ai-layouts/validateLayout';
import { clampLayoutToFrame, collectFreeLeafIds } from '@/features/editor/core/ai-layouts/clampLayout';
import { rankLayouts, type LayoutCandidate } from '@/features/editor/core/ai-layouts/rankLayouts';

/**
 * World-units gap between the source frame and the preview ghost. Exported so
 * the carousel chrome positioner (in `AiFrameButton`) can locate the ghost's
 * on-screen rect (the ghost is a `LocalScene` node, absent from the real graph,
 * so it can't be anchored to directly — we derive it from the source + this gap).
 */
export const AI_GHOST_FRAME_GAP = 10;

const DURATION_MS = 280;
const SLIDE_FRACTION = 0.18; // whole-layout slide distance as a fraction of frame width
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/** A staged layout = one complete ghost-set whose root is the cloned frame.
 *  `LocalScene.removeNode(frameId)` cascades the whole set (children are ghosts
 *  parented under it), so the frame id is the only handle we need. */
interface GhostSet {
  frameId: string;
}

/** A ranked option paired with the resolved, frame-local pixel boxes the
 *  carousel places its child ghosts at. Cached per fresh options set so
 *  staging / transitions reuse the same resolution instead of re-running the
 *  flex pass every frame. */
interface ResolvedOption {
  option: AltLayoutOption;
  bounds: ReadonlyMap<string, Box>;
}

/** The ghost slot's x in the source's parent-local space (one gap to the right). */
function slotXOf(node: BaseNode): number {
  const t = node.components.transform;
  return t.x + t.width + AI_GHOST_FRAME_GAP;
}

/**
 * Resolve, validate, and rank a fresh option set against the source frame. Each
 * option's `tree` is resolved to frame-local boxes via the engine's flex pass,
 * then validated (free-aware: ids under a `free` container may overlap on
 * purpose). An option that validates clean is kept as-is. An option whose ONLY
 * fault is `out-of-bounds` (the `free` escape-hatch can place children past the
 * frame edge) is REPAIRED — every box clamped into the frame — and kept with its
 * clamped bounds if the repair revalidates clean. Options with a HARD fault
 * (`missing`/`extra`/`overlap`, which signal a real problem rather than an
 * overflow) are dropped. The survivors are ordered best→worst by `rankLayouts`
 * (and echoes / near-duplicates pruned). Returns the kept options paired with
 * their (possibly clamped) bounds, ready for `buildGhostSet`.
 */
function resolveOptions(graph: SceneGraph, source: BaseNode, options: readonly AltLayoutOption[]): ResolvedOption[] {
  const t = source.components.transform;
  const frameW = t.width;
  const frameH = t.height;
  const getLeafIntrinsic = makeLeafIntrinsic(graph);

  const childIds = graph.getChildIds(source.id);
  const expectedIds = new Set(childIds);

  const candidates: LayoutCandidate[] = [];
  const boundsByOption = new Map<AltLayoutOption, ReadonlyMap<string, Box>>();
  for (const option of options) {
    const freeIds = collectFreeLeafIds(option.tree);
    let bounds: ReadonlyMap<string, Box> = resolveLayoutTree(option.tree, frameW, frameH, getLeafIntrinsic);
    const { ok, errors } = validateLayout(bounds, expectedIds, frameW, frameH, freeIds);

    if (!ok) {
      // Repairable only when EVERY error is `out-of-bounds` — clamp the boxes
      // into the frame and revalidate. Any hard fault (missing/extra/overlap)
      // is a real problem, not an overflow: drop the option.
      const onlyOutOfBounds = errors.every((e) => e.kind === 'out-of-bounds');
      if (!onlyOutOfBounds) {
        console.warn('[ai-layouts] dropped invalid option', option.strategyName, errors);
        continue;
      }
      const clamped = clampLayoutToFrame(bounds, frameW, frameH);
      const revalidated = validateLayout(clamped, expectedIds, frameW, frameH, freeIds);
      if (!revalidated.ok) {
        console.warn('[ai-layouts] dropped invalid option', option.strategyName, revalidated.errors);
        continue;
      }
      bounds = clamped;
    }

    candidates.push({ option, bounds });
    boundsByOption.set(option, bounds);
  }

  // Original arrangement (current child transform boxes) — the dissimilarity
  // baseline `rankLayouts` scores against.
  const original = new Map<string, Box>();
  for (const child of graph.getChildren(source.id)) {
    const ct = child.components.transform;
    original.set(child.id, { x: ct.x, y: ct.y, width: ct.width, height: ct.height });
  }

  const ranked = rankLayouts(candidates, original, frameW, frameH);
  return ranked.map((option) => ({ option, bounds: boundsByOption.get(option)! }));
}

/**
 * Build ONE complete ghost-set for a resolved option: a faithful clone of the
 * source frame + each direct child's subtree (real colors / text via cloneNode /
 * deepCloneSubtree), each child placed at its resolved layout box. Positioned at
 * `x` with frame opacity `opacity` (for crossfade). Phase 1 trees reference the
 * frame's existing children only — there are no duplicates/additions.
 */
function buildGhostSet(
  graph: SceneGraph,
  ls: LocalScene,
  source: BaseNode,
  bounds: ReadonlyMap<string, Box>,
  x: number,
  opacity: number,
): GhostSet {
  const ghostFrame = cloneNode(source);
  // `cloneNode` KEEPS the source id — must reassign, or the ghost shadows the
  // real frame in LocalScene (real frame "moves" to the ghost slot) AND the
  // outgoing/incoming sets collide on the same id mid-crossfade (flicker).
  ghostFrame.id = generateId();
  ghostFrame.parentId = source.parentId;
  ghostFrame.components = {
    ...ghostFrame.components,
    transform: { ...ghostFrame.components.transform, x },
    appearance: { ...ghostFrame.components.appearance, opacity },
  };
  ls.addNode(ghostFrame, source.parentId);

  // Each direct child, repositioned at its resolved frame-local box.
  for (const [childId, box] of bounds) {
    const clones = deepCloneSubtree(graph, childId);
    const root = clones[0];
    if (!root) continue;
    root.parentId = ghostFrame.id;
    root.components = { ...root.components, transform: { ...root.components.transform, ...box } };
    for (const c of clones) ls.addNode(c, c.parentId); // parents-first
  }

  return { frameId: ghostFrame.id };
}

export interface AiLayoutCarousel {
  index: number;
  count: number;
  status: AiLayoutsStatus;
  next: () => void;
  prev: () => void;
}

/**
 * Renders the AI alt-layout carousel over the engine's `LocalScene`. Each option
 * is a COMPLETE, independent ghost-set (faithful clone of the frame + children)
 * staged one FRAME_GAP to the right of the source. Switching CROSSFADES + slides
 * the whole set: the old set fades/slides out while the new one fades/slides in,
 * then the old is removed. Fade is driven by the ghost frame's opacity (cascades
 * to its child ghosts); slide by the frame's x (children are parent-relative).
 *
 * A fresh option set is resolved, validated, and ranked ONCE (cached on the
 * option-array identity); invalid options are dropped, so `count` reflects only
 * the renderable options. If every option fails validation the carousel shows
 * nothing for that frame (count 0) — handled gracefully.
 */
export function useAiLayoutCarousel(node: BaseNode | undefined, active: boolean): AiLayoutCarousel {
  const status = useAiLayoutsStore((s) => s.status);
  const options = useAiLayoutsStore((s) => s.options);
  const storeFrameId = useAiLayoutsStore((s) => s.frameId);

  const [index, setIndex] = useState(0);
  const rafRef = useRef<number | null>(null);
  const currentRef = useRef<GhostSet | null>(null);
  const outgoingRef = useRef<GhostSet | null>(null);

  // Resolved + ranked options for the current set, memoized on the source-options
  // identity (and the source frame) so staging / transitions don't re-run the
  // flex pass every frame.
  const resolved = useMemo(() => {
    const graph = useSceneStore.getState().graph;
    return graph && node?.type === 'frame' ? resolveOptions(graph, node, options) : [];
  }, [options, node]);

  // Reset to the first option when a fresh option SET arrives — during render
  // (React's "adjust state when a prop changes" idiom), not in an effect.
  const [seenOptions, setSeenOptions] = useState(options);
  if (options !== seenOptions) {
    setSeenOptions(options);
    setIndex(0);
  }

  // `count` reflects only the renderable (resolved + validated) options. Computed
  // here so the carousel chrome (and the `ready` gate) see the post-validation
  // count, not the raw option-array length.
  const count = active && node?.type === 'frame' && storeFrameId === node?.id ? resolved.length : 0;
  const ready = active && node?.type === 'frame' && status === 'ready' && count > 0 && storeFrameId === node?.id;

  const cancelRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const teardown = useCallback(() => {
    cancelRaf();
    const ls = getActiveLocalScene();
    if (ls) {
      if (currentRef.current) ls.removeNode(currentRef.current.frameId);
      if (outgoingRef.current) ls.removeNode(outgoingRef.current.frameId);
    }
    currentRef.current = null;
    outgoingRef.current = null;
  }, [cancelRaf]);

  // Stage (snap) the given option as the sole set.
  const stageInitial = useCallback(
    (n: BaseNode, optionIdx: number) => {
      const ls = getActiveLocalScene();
      const graph = useSceneStore.getState().graph;
      if (!ls || !graph) return;
      const chosen = resolved[optionIdx];
      if (!chosen) return;
      teardown();
      ls.setEnabled(true); // preview consumer disables the overlay on selection change
      currentRef.current = buildGhostSet(graph, ls, n, chosen.bounds, slotXOf(n), 1);
    },
    [teardown, resolved],
  );

  // Crossfade + slide the whole set to another option. `d` = slide direction
  // (+1 next → new enters from the right, old exits left; -1 mirrors).
  const transitionTo = useCallback(
    (n: BaseNode, optionIdx: number, d: 1 | -1) => {
      const ls = getActiveLocalScene();
      const graph = useSceneStore.getState().graph;
      if (!ls || !graph) return;
      const chosen = resolved[optionIdx];
      if (!chosen) return;
      cancelRaf();
      // Finalize any still-fading previous outgoing set, then snap current to rest.
      if (outgoingRef.current) {
        ls.removeNode(outgoingRef.current.frameId);
        outgoingRef.current = null;
      }
      const slotX = slotXOf(n);
      const out = currentRef.current;
      if (out) ls.override(out.frameId, { transform: { x: slotX }, appearance: { opacity: 1 } });

      const slide = n.components.transform.width * SLIDE_FRACTION;
      const incoming = buildGhostSet(graph, ls, n, chosen.bounds, slotX + d * slide, 0);
      outgoingRef.current = out;
      currentRef.current = incoming;

      const start = performance.now();
      const tick = (now: number): void => {
        const p = Math.min(1, (now - start) / DURATION_MS);
        const e = easeOutCubic(p);
        if (out) {
          ls.override(out.frameId, { transform: { x: slotX - d * slide * e }, appearance: { opacity: 1 - e } });
        }
        ls.override(incoming.frameId, { transform: { x: slotX + d * slide * (1 - e) }, appearance: { opacity: e } });
        if (p < 1) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          rafRef.current = null;
          if (out) ls.removeNode(out.frameId);
          outgoingRef.current = null;
        }
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [cancelRaf, resolved],
  );

  const step = useCallback(
    (d: 1 | -1) => {
      if (count <= 1 || node?.type !== 'frame') return;
      const to = (index + d + count) % count;
      setIndex(to);
      transitionTo(node, to, d);
    },
    [count, index, node, transitionTo],
  );

  const next = useCallback(() => step(1), [step]);
  const prev = useCallback(() => step(-1), [step]);

  // Stage / re-stage / teardown. Re-runs when the source frame changes (the
  // ghost re-stages at the new position) and when a fresh option set arrives.
  useEffect(() => {
    if (!ready || !node) {
      teardown();
      return;
    }
    stageInitial(node, index);
    return () => teardown();
    // `index` excluded on purpose: arrow switches CROSSFADE via step() and must
    // NOT re-stage. The effect re-runs on ready/node/options, capturing the
    // current index (reset to 0 during render when a new option set arrives).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, node, options, stageInitial, teardown]);

  return { index, count, status, next, prev };
}
