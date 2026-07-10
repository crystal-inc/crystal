/**
 * INVARIANT GUARDIAN for the live-gesture primitive.
 *
 * The whole "preview on presence, commit once" design rests on ONE rule:
 *
 *   ▸ a gesture NEVER mutates the committed document before `commit()`.
 *
 * Property 1 below mechanically PROVES that rule for any sequence of previews
 * (node overrides — including ghost ids — plus keyed docState / variable
 * previews). If a future change makes `preview()` write the graph, the
 * committed graph's version bumps and this test fails. It is the guardian: keep
 * it rigorous, keep it adversarial, do NOT weaken it to make a red run pass —
 * a red run here means the PRIMITIVE broke the invariant.
 *
 * The graph is a REAL `createStandaloneSceneGraph()` and the class under test is
 * the production `LiveGesture`; only presence is an in-memory stand-in (see
 * `_arbitraries.ts`). Property-based via `@fast-check/vitest`'s `it.prop`.
 */

import { describe, expect } from 'vitest';
import { it } from '@fast-check/vitest';

import {
  maybeEmptyPreviewSeqArb,
  opacityPreviewSeqArb,
  previewSeqArb,
  SEEDED_NODE_IDS,
  SEED_DEFAULT_OPACITY,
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
  'LiveGesture invariants [%s backend] — a gesture never mutates the committed doc before commit',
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

    // ── Property 2: commit bumps the version once, applies the final override ─
    it.prop([opacityPreviewSeqArb], { numRuns: 200 })(
      'commit bumps the version once and applies the LAST override per id',
      async (previews) => {
        const { graph, gesture, commitCount } = setupGesture(overlay);
        const before = graph.getVersion();

        gesture.begin();
        for (const p of previews) gesture.preview(p);
        await gesture.commit('Scrub opacity');

        const after = graph.getVersion();
        // Exactly one bump: the version increased, and a second read is stable
        // (no lingering drift after the single atomic write).
        expect(after).toBeGreaterThan(before);
        expect(graph.getVersion()).toBe(after);
        expect(commitCount()).toBe(1);

        // Every previewed id reflects the LAST override that targeted it
        // (`preview` is replace-per-id, so last write wins).
        const expectedFinal = new Map<string, number>();
        for (const p of previews) expectedFinal.set(p.id, p.patch.appearance.opacity);
        for (const [id, opacity] of expectedFinal) {
          expect(graph.getNode(id)?.components.appearance?.opacity).toBe(opacity);
        }

        // Ids never previewed keep their committed value — the commit wrote ONLY
        // what was previewed.
        for (const id of SEEDED_NODE_IDS) {
          if (expectedFinal.has(id)) continue;
          expect(graph.getNode(id)?.components.appearance?.opacity).toBe(SEED_DEFAULT_OPACITY);
        }
      },
    );

    // ── Property 3: cancel leaves the graph at the pre-gesture version ───────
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

    // ── Property 4 (guard): all-cancel OR no-preview never bumps ─────────────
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
        await clicked.gesture.commit('Bare click');
        expect(clicked.graph.getVersion()).toBe(beforeClick);
        expect(clicked.commitCount()).toBe(0);
      },
    );
  },
);
