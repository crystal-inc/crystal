import {
  applyCandidateOperations,
  createCandidateImmutableResourceContext,
  parseCandidateOperations,
  type CandidateComponentPatch,
  type CandidateImmutableResourceContext,
  type CandidateOperation,
  type WorkspaceDoc,
  type WorkspacePage,
} from '@repo/workspace';
import type { LiveDraftCandidateV1 } from './liveDraftRun';

/**
 * Commit a finished draft candidate to the document.
 *
 * The page is a PARAMETER rather than something resolved from the active-page store, so this is
 * exercisable against a bare `WorkspaceTesting` doc with no editor mounted. The composer, which
 * has the store, injects it.
 *
 * `placementX` is likewise given, never derived. The run freezes ONE placement when the plan
 * arrives, projects its slots there, and passes the same number here — recomputing it would land
 * the design where the placeholders never stood, which would make the projection a lie about
 * location. `slotPlacement.ts` owns the rule; this file only obeys the result.
 */

type CandidateTransform = Extract<
  CandidateComponentPatch,
  { component: 'transform' }
>['value'];

/**
 * Where each of the batch's top-level nodes ENDS UP — which is not necessarily where it was
 * inserted, since a batch may insert a node and then patch its transform, and only the last word
 * says what the shift is measured against. The reference-order rule the candidate contract
 * enforces is what makes one forward pass sufficient: a patch can never precede its insert.
 *
 * The roots come from the OPERATIONS, not from the event's `rootIds`. `applyCandidateOperations`
 * derives the ids it reports by exactly this rule (`insertNode` with a null parent), so taking the
 * same source here means the set this function MOVES and the set it RETURNS cannot disagree —
 * whereas trusting the declared list would leave an undeclared top-level node sitting off the
 * column the user was shown.
 */
function finalRootTransforms(
  operations: readonly CandidateOperation[],
): ReadonlyMap<string, CandidateTransform> {
  const transforms = new Map<string, CandidateTransform>();
  for (const operation of operations) {
    if (operation.kind === 'insertNode' && operation.node.parentId === null) {
      transforms.set(operation.node.id, operation.node.components.transform);
      continue;
    }
    if (
      operation.kind === 'updateComponent' &&
      operation.patch.component === 'transform' &&
      transforms.has(operation.nodeId)
    ) {
      transforms.set(operation.nodeId, operation.patch.value);
    }
  }
  return transforms;
}

/**
 * Append the operations that move the batch's left-most root onto `placementX`, carrying every
 * other root by the same delta so the design keeps its own internal layout. Children are
 * untouched: their transforms are parent-relative, so a root's move takes its subtree with it.
 */
function shiftRootsTo(
  operations: readonly CandidateOperation[],
  placementX: number,
): readonly CandidateOperation[] {
  const transforms = [...finalRootTransforms(operations)];
  if (transforms.length === 0) return operations;
  const deltaX =
    placementX - Math.min(...transforms.map(([, transform]) => transform.x));
  const placement = transforms.map(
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

/**
 * Register the bundle's binary resources, which the candidate's nodes reference by id. This runs
 * BEFORE the apply because the applier's frozen-resource check reads them off the document and
 * refuses a reference it cannot resolve.
 *
 * Only fonts and images. A bundle's variable sets, modes and collections name definitions the
 * candidate treats as ALREADY present — the applier verifies them against the store, and the
 * `createVariableSet` / `setVariable` operations are what introduce new ones. So there is nothing
 * for this function to install, and equally nothing to refuse: a bundle carrying variables is a
 * legitimate candidate, and the dev harness's outright rejection of one is a limitation of that
 * harness, not a rule of the product.
 */
function installBinaryResources(
  doc: WorkspaceDoc,
  context: CandidateImmutableResourceContext,
): void {
  for (const font of context.resources.fonts) {
    doc.addFont({
      id: font.id,
      family: font.family,
      weight: font.weight,
      italic: font.style === 'italic',
      bytes: Uint8Array.from(font.bytes),
    });
  }
  for (const image of context.resources.images) {
    doc.addImage(image.id, Uint8Array.from(image.bytes));
  }
}

export async function applyDraftCandidate(input: {
  readonly doc: WorkspaceDoc;
  readonly page: WorkspacePage;
  readonly candidate: LiveDraftCandidateV1;
  readonly placementX: number;
}): Promise<readonly string[]> {
  const operations = parseCandidateOperations(input.candidate.operations);
  const resources = createCandidateImmutableResourceContext({
    snapshot: input.candidate.snapshot,
    resources: input.candidate.resources,
  });
  installBinaryResources(input.doc, resources);
  // ONE call, so the whole batch lands inside the executor's single labeled action and the user
  // takes the draft back with one Cmd+Z. Splitting it would give them a design that comes back in
  // pieces.
  const applied = await applyCandidateOperations({
    workspace: input.doc,
    page: input.page,
    operations: shiftRootsTo(operations, input.placementX),
    resources,
  });
  if (!applied.ok) {
    throw new Error(
      applied.diagnostics[0]?.message ?? 'The draft could not be applied',
    );
  }
  return applied.rootIds;
}
