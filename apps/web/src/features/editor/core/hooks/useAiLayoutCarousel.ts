import { useCallback, useEffect, useRef, useState } from 'react';
import { cloneNode, setPlainTextOnYFragment, type BaseNode } from '@repo/engine/nodes';
import { deepCloneSubtree, type LocalScene, type SceneGraph } from '@repo/engine/scene';
import { generateId } from '@repo/shared';
import type { AltLayoutResolved } from '@repo/ai/experiments/alt-layouts';
import { getActiveLocalScene } from '@/features/editor/core/engine/activeLocalScene';
import { useSceneStore } from '@/features/editor/core/stores/scene';
import { useAiLayoutsStore, type AiLayoutsStatus } from '@/features/editor/core/stores/aiLayouts';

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

/** The ghost slot's x in the source's parent-local space (one gap to the right). */
function slotXOf(node: BaseNode): number {
  const t = node.components.transform;
  return t.x + t.width + AI_GHOST_FRAME_GAP;
}

/** Set the AI-picked label on the first text node of a freshly-cloned subtree. */
function overrideFirstText(clones: readonly BaseNode[], text: string): void {
  const textNode = clones.find((c) => c.type === 'text' && c.components.text?.doc);
  if (textNode?.components.text?.doc) setPlainTextOnYFragment(textNode.components.text.doc, text);
}

/**
 * Build ONE complete ghost-set for a layout: a faithful clone of the source
 * frame + each direct child's subtree (real colors / text via cloneNode /
 * deepCloneSubtree), each existing child placed at its layout bounds, plus a
 * fresh clone per `addition` (a duplicate of an existing element, optionally
 * re-labelled). Positioned at `x` with frame opacity `opacity` (for crossfade).
 */
function buildGhostSet(
  graph: SceneGraph,
  ls: LocalScene,
  source: BaseNode,
  layout: AltLayoutResolved | undefined,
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

  // Existing direct children, repositioned per the layout (or kept in place).
  for (const child of graph.getChildren(source.id)) {
    const clones = deepCloneSubtree(graph, child.id);
    const root = clones[0];
    if (!root) continue;
    root.parentId = ghostFrame.id;
    const it = layout?.items.find((i) => i.id === child.id);
    const ct = child.components.transform;
    const b = it
      ? { x: it.x, y: it.y, width: it.w, height: it.h }
      : { x: ct.x, y: ct.y, width: ct.width, height: ct.height };
    root.components = { ...root.components, transform: { ...root.components.transform, ...b } };
    for (const c of clones) ls.addNode(c, c.parentId); // parents-first
  }

  // Additions — duplicates of existing elements (clone again, fresh ids).
  for (const add of layout?.additions ?? []) {
    const clones = deepCloneSubtree(graph, add.sourceId);
    const root = clones[0];
    if (!root) continue;
    root.parentId = ghostFrame.id;
    root.components = {
      ...root.components,
      transform: { ...root.components.transform, x: add.x, y: add.y, width: add.w, height: add.h },
    };
    if (add.text !== undefined) overrideFirstText(clones, add.text);
    for (const c of clones) ls.addNode(c, c.parentId);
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
 * Renders the AI alt-layout carousel over the engine's `LocalScene`. Each layout
 * is a COMPLETE, independent ghost-set (faithful clone of the frame + children +
 * any duplicates) staged one FRAME_GAP to the right of the source. Switching
 * CROSSFADES + slides the whole set: the old set fades/slides out while the new
 * one fades/slides in, then the old is removed. Because each layout is a full
 * picture, layouts may differ freely in element count / arrangement (duplicates
 * "just work"). Fade is driven by the ghost frame's opacity (cascades to its
 * child ghosts); slide by the frame's x (children are parent-relative).
 *
 * The AI alone decides how many layouts there are (`count = layouts.length`).
 */
export function useAiLayoutCarousel(node: BaseNode | undefined, active: boolean): AiLayoutCarousel {
  const status = useAiLayoutsStore((s) => s.status);
  const layouts = useAiLayoutsStore((s) => s.layouts);
  const storeFrameId = useAiLayoutsStore((s) => s.frameId);

  const [index, setIndex] = useState(0);
  const rafRef = useRef<number | null>(null);
  const currentRef = useRef<GhostSet | null>(null);
  const outgoingRef = useRef<GhostSet | null>(null);

  // Reset to the first layout when a fresh layout SET arrives — during render
  // (React's "adjust state when a prop changes" idiom), not in an effect.
  const [seenLayouts, setSeenLayouts] = useState(layouts);
  if (layouts !== seenLayouts) {
    setSeenLayouts(layouts);
    setIndex(0);
  }

  const count = layouts.length;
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
      console.log('[ai-carousel] teardown', { ghostsBefore: ls.size().ghosts }); // TEMP
      if (currentRef.current) ls.removeNode(currentRef.current.frameId);
      if (outgoingRef.current) ls.removeNode(outgoingRef.current.frameId);
    }
    currentRef.current = null;
    outgoingRef.current = null;
  }, [cancelRaf]);

  // Stage (snap) the given layout as the sole set.
  const stageInitial = useCallback(
    (n: BaseNode, layoutIdx: number) => {
      const ls = getActiveLocalScene();
      const graph = useSceneStore.getState().graph;
      if (!ls || !graph) return;
      teardown();
      ls.setEnabled(true); // preview consumer disables the overlay on selection change
      currentRef.current = buildGhostSet(graph, ls, n, layouts[layoutIdx], slotXOf(n), 1);
      console.log('[ai-carousel] stageInitial', { layoutIdx, ghosts: ls.size().ghosts }); // TEMP
    },
    [teardown, layouts],
  );

  // Crossfade + slide the whole set to another layout. `d` = slide direction
  // (+1 next → new enters from the right, old exits left; -1 mirrors).
  const transitionTo = useCallback(
    (n: BaseNode, layoutIdx: number, d: 1 | -1) => {
      const ls = getActiveLocalScene();
      const graph = useSceneStore.getState().graph;
      if (!ls || !graph) return;
      cancelRaf();
      console.log('[ai-carousel] transition →', { to: layoutIdx, dir: d, ghostsBefore: ls.size().ghosts }); // TEMP
      // Finalize any still-fading previous outgoing set, then snap current to rest.
      if (outgoingRef.current) {
        ls.removeNode(outgoingRef.current.frameId);
        outgoingRef.current = null;
      }
      const slotX = slotXOf(n);
      const out = currentRef.current;
      if (out) ls.override(out.frameId, { transform: { x: slotX }, appearance: { opacity: 1 } });

      const slide = n.components.transform.width * SLIDE_FRACTION;
      const incoming = buildGhostSet(graph, ls, n, layouts[layoutIdx], slotX + d * slide, 0);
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
    [cancelRaf, layouts],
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
  // ghost re-stages at the new position) and when a fresh layout set arrives.
  useEffect(() => {
    if (!ready || !node) {
      teardown();
      return;
    }
    stageInitial(node, index);
    return () => teardown();
    // `index` excluded on purpose: arrow switches CROSSFADE via step() and must
    // NOT re-stage. The effect re-runs on ready/node/layouts, capturing the
    // current index (reset to 0 during render when a new layout set arrives).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, node, layouts, stageInitial, teardown]);

  return { index, count, status, next, prev };
}
