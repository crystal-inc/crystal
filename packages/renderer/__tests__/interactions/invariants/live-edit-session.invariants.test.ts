/**
 * INVARIANT GUARDIAN for the live-edit primitive.
 *
 * The whole "preview on presence, commit once" design rests on ONE rule:
 *
 *   ▸ a gesture NEVER mutates the committed document before `commit()`.
 *
 * Property 1 below mechanically PROVES that rule for any sequence of previews
 * (node overrides, including ghost ids). If a future change makes `preview()` write the graph, the
 * committed graph's version bumps and this test fails. It is the guardian: keep
 * it rigorous, keep it adversarial, do NOT weaken it to make a red run pass —
 * a red run here means the PRIMITIVE broke the invariant.
 *
 * The graph is a REAL `createStandaloneSceneGraph()` and the class under test is
 * the production `NodeLiveEditSession`; only presence is an in-memory stand-in (see
 * `_arbitraries.ts`). Property-based via `@fast-check/vitest`'s `it.prop`.
 */

import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';

import {
  maybeEmptyPreviewSeqArb,
  previewSeqArb,
  setupGesture,
  type OverlayBackend,
} from './_arbitraries';

/**
 * The invariant is backend-agnostic — NEITHER the presence nor the LocalScene
 * overlay may write the committed graph before commit. Run the whole guardian
 * suite once per backend: presence mirrors node previews to `setLocalPresence`,
 * LocalScene mirrors them to `override` (an overlay map, never `mainScene`).
 * A regression in either backend that reached the graph would fail here.
 */
const BACKENDS: readonly OverlayBackend[] = ['presence', 'localScene'];

describe.each(BACKENDS)(
  'NodeLiveEditSession invariants [%s backend] — previews never mutate the committed doc',
  (overlay) => {
    // ── Property 1: the guardian ────────────────────────────────────────────
    it.prop([previewSeqArb], { numRuns: 300 })(
      'preview never mutates the committed graph before commit',
      (previews) => {
        const { graph, gesture, commitCount } = setupGesture(overlay);
        const before = graph.getVersion();

        gesture.begin();
        for (const p of previews) gesture.preview(p);

        // THE INVARIANT — no preview of any kind touched the committed graph.
        expect(graph.getVersion()).toBe(before);
        // …and nothing was committed while merely previewing.
        expect(commitCount()).toBe(0);
      },
    );

    // ── Property 2: cancel leaves the graph at the pre-gesture version ───────
    it.prop([previewSeqArb], { numRuns: 200 })(
      'cancel leaves the committed graph at the pre-gesture version (no commit, no mutation)',
      (previews) => {
        const { graph, gesture, commitCount } = setupGesture(overlay);
        const before = graph.getVersion();

        gesture.begin();
        for (const p of previews) gesture.preview(p);
        gesture.cancel();

        expect(graph.getVersion()).toBe(before);
        expect(commitCount()).toBe(0);
      },
    );

    // ── Property 3 (guard): all-cancel OR no-preview never bumps ─────────────
    it.prop([maybeEmptyPreviewSeqArb], { numRuns: 100 })(
      'all-cancel and no-preview sequences never bump the version or commit',
      async (previews) => {
        // all-cancel — any (possibly empty) preview run followed by cancel.
        const cancelled = setupGesture(overlay);
        const beforeCancel = cancelled.graph.getVersion();
        cancelled.gesture.begin();
        for (const p of previews) cancelled.gesture.preview(p);
        cancelled.gesture.cancel();
        expect(cancelled.graph.getVersion()).toBe(beforeCancel);
        expect(cancelled.commitCount()).toBe(0);

        // no-preview — a bare click: begin then commit with nothing previewed
        // must not run a commit and must not touch the graph (no undo entry).
        const clicked = setupGesture(overlay);
        const beforeClick = clicked.graph.getVersion();
        clicked.gesture.begin();
        await clicked.gesture.commit('Bare click', () => {
          throw new Error('a no-preview gesture must not finalize');
        });
        expect(clicked.graph.getVersion()).toBe(beforeClick);
        expect(clicked.commitCount()).toBe(0);
      },
    );
  },
);
