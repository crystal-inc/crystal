/**
 * An incremental delta reaches every node a Flex reallocation moves.
 *
 * Invariant: for any tree of Flex frames (fixed / hug containers, fill /
 * fixed / hug items, absolute and hidden children, text, any per-axis
 * alignment, distribution, gap, padding or wrap) and any sequence of committed
 * edits (sizes, positions, container configuration, item sizing, visibility,
 * removal, order, reparenting), preview edits (overrides, reparents, ghosts,
 * their release) and bulk re-seeds, the mirror the deltas build holds exactly
 * what a fresh bulk of the same effective scene does: boxes, order and content.
 * The serializer sends the enclosing containers and, of what they lay out, only
 * the nodes the solve moves; a container whose solve changes a nested
 * container's allocation pulls that container in, so a missed node shows up
 * here as a stale box.
 */
import { describe } from 'vitest';
import { fc, it } from '@fast-check/vitest';
import { edit, Scenario, tree } from './_flexReflow';

describe('incremental Flex reflow', () => {
  it.prop([tree, fc.array(edit, { minLength: 1, maxLength: 8 })], {
    numRuns: 120,
  })('matches a fresh bulk of the same scene', (root, edits) => {
    const scenario = new Scenario(root);
    try {
      for (const step of edits) {
        scenario.apply(step);
        scenario.expectBulkEquivalent();
      }
    } finally {
      scenario.dispose();
    }
  });
});
