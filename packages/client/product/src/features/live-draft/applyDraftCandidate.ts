import {
  atomicWithPreparedCandidateResources,
  applyCandidateOperations,
  parseCandidateOperations,
  type CandidateComponentPatch,
  type CandidateOperation,
  type PreparedCandidateImmutableResourceContext,
  type WorkspaceDoc,
  type WorkspacePage,
} from '@repo/workspace';
import type { PreparedCandidateResourcesV1 } from './candidateResourcePreparer';
import type { DraftSlotPlacementV1 } from './draftSlots';

type CandidateTransform = Extract<
  CandidateComponentPatch,
  { component: 'transform' }
>['value'];

/**
 * Every id `applyCandidateOperations` will report as a root, mapped to the box it ENDS UP in — or
 * to `null` when this file cannot read one.
 *
 * The keys mirror the applier's own two root-producing paths, and BOTH are needed:
 *
 *  - `insertNode` with a null parent (`applyCandidateOperations.ts:610-611`);
 *  - `createInstance`, which pushes unconditionally (`:852`). It carries no `parentId` at all, and
 *    `buildCandidateInstanceNode` materializes it at `x: 0, y: 0` — so an instance is always a root
 *    and never one whose position the batch chose. Its size comes from a component set resolved
 *    against the immutable snapshot, which is why this file cannot synthesize its box: the
 *    candidate contract's transform patch is a FULL component value, and guessing a width would
 *    overwrite the instance's real one.
 *
 * A `createInstance` therefore maps to `null` until an explicit `updateComponent` transform patch
 * gives it a box. That patch is what the third branch picks up, and gating that branch on
 * membership here (rather than on a transform already being known) is what lets it reach an
 * instance at all.
 *
 * The values are last-word: a batch may insert a node and then patch its transform, and only the
 * final patch says what the shift is measured against. The reference-order rule the candidate
 * contract enforces is what makes one forward pass sufficient — a patch can never precede the
 * operation that creates its target.
 */
function finalRootTransforms(
  operations: readonly CandidateOperation[],
): ReadonlyMap<string, CandidateTransform | null> {
  const roots = new Map<string, CandidateTransform | null>();
  for (const operation of operations) {
    if (operation.kind === 'insertNode') {
      if (operation.node.parentId === null) {
        roots.set(operation.node.id, operation.node.components.transform);
      }
      continue;
    }
    if (operation.kind === 'createInstance') {
      roots.set(operation.nodeId, null);
      continue;
    }
    if (
      operation.kind === 'updateComponent' &&
      operation.patch.component === 'transform' &&
      roots.has(operation.nodeId)
    ) {
      roots.set(operation.nodeId, operation.patch.value);
    }
  }
  return roots;
}

/**
 * Append the operations that move the batch's left-most root onto `placementX`, carrying every
 * other root by the same delta so the design keeps its own internal layout. Children are
 * untouched: their transforms are parent-relative, so a root's move takes its subtree with it.
 *
 * The roots come from the OPERATIONS, not from the event's `rootIds` — the derivation above
 * mirrors how the applier builds the ids it reports, so the set this function MOVES and the set it
 * RETURNS come from one source and cannot drift apart. The declared list is still read, as a
 * CHECK: two views of the same batch disagreeing is a candidate nobody should commit, and the
 * precedent this replaced (`frontier-dev/placeDevCandidate.ts`) threw on exactly that. Both
 * refusals are loud on purpose; a root that silently keeps its generated coordinates lands on top
 * of the user's existing work while its siblings move.
 */
function shiftRootsTo(
  operations: readonly CandidateOperation[],
  declaredRootIds: readonly string[],
  placementX: number,
): readonly CandidateOperation[] {
  const roots = finalRootTransforms(operations);
  const undeclared = declaredRootIds.filter((rootId) => !roots.has(rootId));
  if (undeclared.length > 0) {
    throw new Error(
      `Draft candidate declares roots the batch does not create at the top level: ${undeclared.join(', ')}`,
    );
  }
  const measured: (readonly [string, CandidateTransform])[] = [];
  const unplaceable: string[] = [];
  for (const [rootId, transform] of roots) {
    if (transform === null) unplaceable.push(rootId);
    else measured.push([rootId, transform]);
  }
  if (unplaceable.length > 0) {
    throw new Error(
      `Draft candidate roots have no readable transform, so they cannot be placed: ${unplaceable.join(', ')}`,
    );
  }
  if (measured.length === 0) return operations;
  const deltaX =
    placementX - Math.min(...measured.map(([, transform]) => transform.x));
  const placement = measured.map(
    ([nodeId, transform]): CandidateOperation => ({
      kind: 'updateComponent',
      nodeId,
      patch: {
        component: 'transform',
        value: { ...transform, x: transform.x + deltaX },
      },
    }),
  );
  // Re-parsed rather than concatenated raw, so an operation this file BUILT is held to the same
  // contract as one that arrived over the wire.
  return parseCandidateOperations([...operations, ...placement]);
}

export interface DraftCandidatePayloadV1 {
  readonly rootIds: readonly string[];
  readonly operations: unknown;
  readonly snapshot: unknown;
  readonly resources: unknown;
}

export interface PreparedDraftCandidateV1 {
  readonly operations: readonly CandidateOperation[];
  readonly resources: PreparedCandidateImmutableResourceContext;
}

/**
 * Validate and place a candidate without writing to the user's document.
 *
 * Preview and final acceptance both pass through this boundary. The prepared resource sidecar is
 * materialized here without entering canonical JSON, and the returned immutable context is the
 * exact context both executors consume. Token Sets, Themes and Theme
 * Groups name definitions the candidate treats as already present: the applier verifies them
 * against the store, while `createTokenSet` / `setToken` operations introduce new ones. A bundle
 * carrying Tokens is therefore legitimate and requires no separate resource installation here.
 */
export function prepareDraftCandidate(input: {
  readonly candidate: DraftCandidatePayloadV1;
  readonly placement: DraftSlotPlacementV1;
  readonly preparedResources: PreparedCandidateResourcesV1;
}): PreparedDraftCandidateV1 {
  const operations = parseCandidateOperations(input.candidate.operations);
  const resources = input.preparedResources.materialize(
    input.candidate.snapshot,
  );
  const placed = shiftRootsTo(
    operations,
    input.candidate.rootIds,
    input.placement.x,
  );
  return Object.freeze({ operations: placed, resources });
}

/**
 * Commit a finished draft candidate to the document.
 *
 * The page is a PARAMETER rather than something resolved from the active-page store, so this is
 * exercisable against a bare `WorkspaceTesting` doc with no editor mounted. `resolveDraftPage`
 * holds the resolution rule; the composer wires the two together.
 *
 * `placement` is likewise given, never derived. The run freezes ONE placement when the plan
 * arrives, draws its slots there, and hands the same value here — recomputing it would land the
 * design where the placeholders never stood, which would make the projection a lie about location.
 * `slotPlacement.ts` owns the rule; this file only obeys the result.
 *
 * Only `placement.x` is applied, and the promise is therefore about the COLUMN, not the exact
 * rectangle. `slotPlacement` derives `x` alone — its `y: 0` is, in its own words, "a choice with no
 * consequence" once the column clears every root's right edge, and `width` is the chrome width a
 * label reads at. Snapping the design's top edge to that `y`, or its width to that `width`, would
 * move the generated design for a reason nothing measured.
 */
export async function applyDraftCandidate(input: {
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly candidate: DraftCandidatePayloadV1;
  readonly placement: DraftSlotPlacementV1;
  readonly preparedResources: PreparedCandidateResourcesV1;
  readonly expectedRevision: string;
}): Promise<readonly string[]> {
  // Parsing, resource materialization and placement all refuse before the first write. Resource-dependent
  // candidate validation has to see the binary entries on the document, so resource staging and
  // execution share one outer atomic below; its workspace-owned compensation restores the caches
  // if any later validation or target write fails.
  const prepared = prepareDraftCandidate(input);
  return applyPreparedDraftCandidate({
    doc: input.doc,
    page: input.page,
    preparedCandidate: prepared,
    expectedRevision: input.expectedRevision,
  });
}

/** Commit the exact placed resource context that produced the installed preview. */
export async function applyPreparedDraftCandidate(input: {
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly preparedCandidate: PreparedDraftCandidateV1;
  readonly expectedRevision: string;
}): Promise<readonly string[]> {
  const prepared = input.preparedCandidate;
  return atomicWithPreparedCandidateResources(
    input.doc,
    'Apply draft candidate',
    input.expectedRevision,
    prepared.resources.resources,
    async () => {
      // The executor's WorkspaceActionRunner reenters the outer atomic. It therefore contributes
      // its entire batch to this one action rather than opening a second undo entry.
      const applied = await applyCandidateOperations({
        workspace: input.doc,
        page: input.page,
        operations: prepared.operations,
        resources: prepared.resources,
      });
      if (!applied.ok) {
        throw new Error(
          applied.diagnostics[0]?.message ?? 'The draft could not be applied',
        );
      }
      return applied.rootIds;
    },
  );
}
