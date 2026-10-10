/**
 * The shared "commit a source import into a workspace" step.
 *
 * Every importer (svg / figma / web) normalizes its native output into ONE
 * off-document {@link SourceImportIR}; this function is the single place that
 * validates that IR and applies it to a live `WorkspaceDoc` as one atomic,
 * undoable action. It mirrors the token store's
 * "validate a complete plan off-document, then apply in one transaction" model
 * (`preflightCompleteImportPlan` → `applyImportPlan`), one layer up at the
 * scene-node level.
 *
 * The contract, in order:
 *
 *   1. **Validate FIRST, off-document.** `validateSourceIR` runs before any
 *      write. A structural defect throws {@link SourceImportValidationError}
 *      (typed, carries the full problem list) and NOTHING is mutated — never a
 *      partially-applied import.
 *   2. **Stage assets content-addressed + deduped.** Every `[hash, bytes]` in
 *      `ir.assets` lands in the doc's image registry via `WorkspaceDoc.addImage`,
 *      skipping a hash already present (identical bytes across imports — or across
 *      nodes within one import — collapse to a single registry entry).
 *   3. **Insert each page's nodes.** Parents-first ordering is a validated IR
 *      invariant, so `insertNodeForest` runs the nodes as-is (no re-sort).
 *
 * Steps 2 + 3 (and the per-page rename) run inside ONE labeled action opened
 * through `WorkspaceActionRunner` — the single sanctioned document-write
 * boundary — so the whole import is a single undo step and a single
 * collaboration/persist flush.
 *
 * ## Pages
 *
 * Each IR page maps to a doc page positionally: existing pages are reused (the
 * fresh-import workspace already carries a seeded default page), and any surplus
 * IR pages are allocated with `doc.addPage`. Page allocation happens BEFORE the
 * atomic on purpose — Yjs delivers the page-registry observer (which registers a
 * new page so `doc.getPage(id)` can see it) only AFTER the outermost transaction
 * commits, so a page created inside the atomic would be invisible to the very
 * insert that needs it. A single-page import (svg / web) therefore reuses the
 * default page and writes nothing outside the atomic → exactly one undo step.
 *
 * ## Image NODES (`imageNodeAssets`) — the honest current state
 *
 * The IR carries each image NODE's asset in `page.imageNodeAssets` (`nodeId →
 * hash`) and the validator proves those hashes resolve in `ir.assets`, so step 2
 * stages an image node's bytes exactly like an image fill's. The one thing
 * finalize does NOT do is rewrite the node to reference the registry by hash:
 * `ImageComponent` still addresses its bytes through `src` (a data-URL), and the
 * render-core resolves an image node purely from that `src` — there is no
 * getImage-by-hash path for an image NODE yet (that channel serves only image
 * FILLS via `ImagePaint.imageHash`). So the node keeps the `src` the importer
 * set as its render channel; the registry copy is staged + deduped now, ready for
 * the flip.
 *
 * TODO(ImageComponent.imageHash): once `ImageComponent` grows an `imageHash`
 * field (and the render-core resolves an image node's bytes from the doc image
 * registry), finalize writes the `imageNodeAssets` hash onto the node here and
 * the importer stops carrying the inline `src` data-URL — at which point the
 * registry becomes the SOLE image store and the base64 leaves the nodes for good.
 */
import {
  describeSourceIRProblem,
  validateSourceIR,
  type ImportWarning,
  type SourceImportIR,
  type SourceIRProblem,
} from '@repo/engine/import';
import { insertNodeForest } from '../operations/insertNodeForest';
import { AtomicError } from '../atomic/AtomicError';
import { WorkspaceActionRunner } from '../mutations';
import type { WorkspaceDoc } from '../doc/WorkspaceDoc';

/**
 * Thrown by {@link finalizeSourceImport} when the IR fails off-document
 * validation. Carries the FULL problem list (validation collects every defect,
 * never stops at the first) so a caller can surface all of them. When thrown,
 * the document is untouched — validation runs before any write.
 */
const DESCRIBED_PROBLEMS = 3;

function describeImportRejection(problems: readonly SourceIRProblem[]): string {
  const described = problems
    .slice(0, DESCRIBED_PROBLEMS)
    .map(describeSourceIRProblem);
  const more = problems.length - described.length;
  return [
    'This file could not be imported.',
    ...described,
    ...(more > 0 ? [`…and ${more} more problem${more === 1 ? '' : 's'}.`] : []),
  ].join(' ');
}

export class SourceImportValidationError extends Error {
  readonly code = 'SourceImportValidationFailed' as const;
  readonly problems: readonly SourceIRProblem[];

  constructor(problems: readonly SourceIRProblem[]) {
    super(describeImportRejection(problems));
    this.name = 'SourceImportValidationError';
    this.problems = problems;
  }
}

export interface FinalizeSourceImportOptions {
  /** Undo-stack label for the single atomic this import commits as. */
  readonly label: string;
}

export interface FinalizeSourceImportResult {
  /** The IR's unified fidelity warnings, surfaced to the caller for the UI. */
  readonly warnings: readonly ImportWarning[];
  /** doc pageId → the root node ids inserted for that page. */
  readonly rootIdsByPage: ReadonlyMap<string, readonly string[]>;
}

export async function finalizeSourceImport(
  doc: WorkspaceDoc,
  ir: SourceImportIR,
  options: FinalizeSourceImportOptions,
): Promise<FinalizeSourceImportResult> {
  // 1. Validate the WHOLE IR off-document FIRST. A defect aborts before any
  //    write with a typed error — the document is never partially mutated.
  const validation = validateSourceIR(ir);
  if (!validation.ok)
    throw new SourceImportValidationError(validation.problems);

  // Map IR pages to doc pages positionally. Allocation is OUTSIDE the atomic (see
  // the "Pages" note above — the page-registry observer only registers a new page
  // after the outermost transaction commits).
  const existingPages = doc.getPages();
  const pageIds: string[] = [];
  for (let i = 0; i < ir.pages.length; i += 1) {
    const existing = existingPages[i];
    pageIds.push(existing ? existing.id : doc.addPage(ir.pages[i]!.meta.name));
  }

  const rootIdsByPage = new Map<string, readonly string[]>();

  // One labeled action through the sanctioned runner. The body is synchronous,
  // so every write (asset stage, node insert, page rename) lands in a single Yjs
  // transaction under the action origin → one undo step.
  const runner = new WorkspaceActionRunner(doc, { ownerId: 'source-import' });
  const outcome = await runner.run(options.label, (mutation) => {
    // 2. Stage assets content-addressed; dedup — skip a hash already registered.
    doc.stageBinaryResourcesForAtomic({
      fonts: ir.fonts ?? [],
      images: [...ir.assets]
        .filter(([id]) => doc.getImage(id) === null)
        .map(([id, bytes]) => ({ id, bytes })),
    });

    // 3. Insert each page's nodes (parents-first is a validated invariant → no
    //    re-sort) and name the page after its IR meta.
    for (let i = 0; i < ir.pages.length; i += 1) {
      const irPage = ir.pages[i]!;
      const pageId = pageIds[i]!;
      insertNodeForest(mutation.scene(pageId), irPage.nodes);
      doc.renamePage(pageId, irPage.meta.name);
      rootIdsByPage.set(pageId, irPage.rootIds);
    }
  });

  if (!outcome.ok) {
    throw new AtomicError(
      options.label,
      outcome.error.cause,
      outcome.error.rolledBack,
    );
  }

  return { warnings: ir.warnings, rootIdsByPage };
}
