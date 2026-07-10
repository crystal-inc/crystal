import { useMemo } from 'react';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { snapshotNodes, restoreNodes, type ScrubSnapshot } from './scrubSnapshot';

/**
 * Batch-on-release write path for live property edits.
 *
 * A scrub (drag on a numeric field's label, a color-picker drag) previews every
 * frame WITHOUT touching undo history, then lands the whole gesture as ONE undo
 * entry when the pointer is released. The boundary is the release, not a timer —
 * so pausing mid-drag can never split one gesture into two undo steps (the flaw
 * of a time-coalescing write path).
 *
 * Mechanism (the same pattern canvas gestures use, see `WorkspaceDoc.ephemeralLive`):
 * - per frame → `ephemeralLive(mutate)` — untracked graph write, live on canvas;
 * - on release → capture the final state, `ephemeralLive(revert to the start
 *   snapshot)`, then one `atomic(restore the final state)` → a single clean A→B
 *   stack item;
 * - on Escape → `ephemeralLive(revert)` only — no undo entry at all.
 *
 * The commit re-applies the CAPTURED final state, not a replay of the last
 * mutate — so it lands the full net effect of the whole gesture (px + a
 * multi-id bbox resize + a sourceable field's detach + collection-item fields),
 * whatever the previews touched, in one entry. Revert and commit share the same
 * `restoreNodes` primitive, one toward start, one toward final.
 *
 * A typed field commit (Enter / blur — no scrub) skips all of this and writes a
 * single `atomic` directly.
 *
 * One live scrub exists at a time (pointer lock is exclusive), so the whole app
 * shares ONE ambient session — a module singleton, like `currentDoc`. `doc`
 * comes from context (test-safe) and the graph from `requireGraph()`, matching
 * the property hooks this backs.
 *
 * Multiplayer note: `ephemeralLive` writes the shared Y.Doc untracked. Today
 * (no live multiplayer) that is strictly better than the old per-frame tracked
 * writes. The eventual multiplayer-correct preview channel is presence
 * (awareness), which canvas transform gestures already use; extending it to
 * arbitrary component overrides is a separate renderer-side effort.
 */

interface SessionState {
  active: boolean;
  /** Pre-scrub state of the touched nodes — the revert target. Also the set of
   *  ids the commit re-snapshots (`null` until the first previewed frame). */
  snapshot: ScrubSnapshot | null;
  /** Undo label for the coalesced commit — the last previewed frame's label. */
  label: string | null;
}

const session: SessionState = { active: false, snapshot: null, label: null };

function reset(): void {
  session.active = false;
  session.snapshot = null;
  session.label = null;
}

export interface LiveScrub {
  /**
   * Write a property value. During a scrub it previews; outside a scrub it
   * commits a single atomic (a typed edit).
   *
   * `mutate` reads the LIVE graph and drives it toward the target — so a frame
   * reaches the absolute target whatever the previous frame left, and the
   * release re-snapshots the resulting state to commit. Never an incremental
   * delta the commit would have to replay.
   */
  run(label: string, mutate: () => void, ids: readonly string[]): void;
  /** Scrub gesture began — from `useScrub.onScrubStart`. */
  begin(): void;
  /** Scrub released — commit the whole gesture as one undo entry. */
  end(): void;
  /** Scrub abandoned (Escape) — revert previews, commit nothing. */
  cancel(): void;
}

export function useLiveScrub(): LiveScrub {
  const doc = useWorkspaceDoc();
  return useMemo<LiveScrub>(
    () => ({
      begin: () => {
        session.active = true;
        session.snapshot = null;
        session.label = null;
      },
      run: (label, mutate, ids) => {
        if (!session.active) {
          void doc.atomic(label, mutate); // typed edit — one discrete undo entry
          return;
        }
        // The first previewed frame captures the pre-scrub state (BEFORE the
        // mutate) for the revert; every frame previews untracked.
        if (session.snapshot === null) session.snapshot = snapshotNodes(requireGraph(), ids);
        session.label = label;
        doc.ephemeralLive(mutate);
      },
      end: () => {
        const { snapshot, label } = session;
        if (snapshot) {
          const graph = requireGraph();
          // Capture the net result of every previewed frame, revert to start
          // (untracked), then re-apply the final as ONE tracked atomic — a
          // single clean A→B entry immune to mid-scrub pauses.
          const finalState = snapshotNodes(graph, [...snapshot.keys()]);
          doc.ephemeralLive(() => restoreNodes(requireGraph(), snapshot));
          void doc.atomic(label ?? 'Edit', () => restoreNodes(requireGraph(), finalState));
        }
        reset();
      },
      cancel: () => {
        const { snapshot } = session;
        if (snapshot) doc.ephemeralLive(() => restoreNodes(requireGraph(), snapshot));
        reset();
      },
    }),
    [doc],
  );
}
