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
import type { DraftSlotPlacementV1 } from './draftSlots';
import type { LiveDraftCandidateV1 } from './liveDraftRun';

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

/**
 * The four-byte signatures a font file opens with: TrueType (`0x00010000`), CFF OpenType (`OTTO`),
 * legacy Mac TrueType (`true`), a collection (`ttcf`), and the two WOFF wrappers.
 */
const FONT_SIGNATURES: readonly (readonly number[])[] = [
  [0x00, 0x01, 0x00, 0x00],
  [0x4f, 0x54, 0x54, 0x4f],
  [0x74, 0x72, 0x75, 0x65],
  [0x74, 0x74, 0x63, 0x66],
  [0x77, 0x4f, 0x46, 0x46],
  [0x77, 0x4f, 0x46, 0x32],
];

function looksLikeFont(bytes: readonly number[]): boolean {
  return FONT_SIGNATURES.some((signature) =>
    signature.every((byte, index) => bytes[index] === byte),
  );
}

/**
 * Refuse a candidate whose bundle carries bytes that cannot be a font.
 *
 * This is not defensive typing — it is a live wound. The backend's layout adapter emits Inter faces
 * whose bytes are a FOUR-BYTE authority handle (`[70, 48, weight/100, italic]`, and its own comment
 * says "not a font: the projector never reads them"). `doc.addFont` would put those under the Inter
 * tuple, and `workspace-preview/generation/collectPreviewResources.ts` prefers an embedded document
 * face over the resident one BY TUPLE — so ONE kept draft would make every later preview bake
 * resolve Inter to garbage, for the whole page rather than the drafted part. A document that also
 * holds a real embedded Inter loses preview generation outright, because `embeddedFontsByTuple`
 * throws on two byte arrays for one tuple. And because resource registries are content-addressed
 * and sit OUTSIDE `UndoManager` scope, `Cmd+Z` takes the nodes back and leaves the poison.
 *
 * REFUSE rather than skip, and the applier is what settles it: `validateImmutableContext` requires
 * every font in the bundle to be present on the document with byte-identical content, so a skipped
 * face fails the batch anyway — as `Immutable font "…" is missing or changed`, which points at the
 * document instead of at the bundle that is actually wrong. Same outcome, worse sentence, and a
 * write already made. Refusing here is the same answer said honestly, before anything is written.
 */
function assertInstallableFonts(
  context: CandidateImmutableResourceContext,
): void {
  const unusable = context.resources.fonts.filter(
    (font) => !looksLikeFont(font.bytes),
  );
  if (unusable.length === 0) return;
  const ids = unusable.map((font) => font.id).join(', ');
  console.warn(
    'Draft candidate carried font resources that are not fonts; refusing rather than registering them',
    ids,
  );
  throw new Error(
    `Draft candidate carries font resources whose bytes are not a font: ${ids}`,
  );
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
  readonly candidate: LiveDraftCandidateV1;
  readonly placement: DraftSlotPlacementV1;
}): Promise<readonly string[]> {
  const operations = parseCandidateOperations(input.candidate.operations);
  const resources = createCandidateImmutableResourceContext({
    snapshot: input.candidate.snapshot,
    resources: input.candidate.resources,
  });
  // EVERY synchronous refusal happens before the first write. The registries are content-addressed
  // and outside undo scope, so a resource registered ahead of a throw is one the user can neither
  // see nor take back.
  assertInstallableFonts(resources);
  const placed = shiftRootsTo(
    operations,
    input.candidate.rootIds,
    input.placement.x,
  );
  installBinaryResources(input.doc, resources);
  // ONE call, so the whole batch lands inside the executor's single labeled action and the user
  // takes the draft back with one Cmd+Z. Splitting it would give them a design that comes back in
  // pieces.
  const applied = await applyCandidateOperations({
    workspace: input.doc,
    page: input.page,
    operations: placed,
    resources,
  });
  if (!applied.ok) {
    throw new Error(
      applied.diagnostics[0]?.message ?? 'The draft could not be applied',
    );
  }
  return applied.rootIds;
}
