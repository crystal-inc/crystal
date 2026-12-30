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
 *      (typed, carries the full problem list) and NOTHING is mutated, never a
 *      partially-applied import.
 *   2. **Stage assets content-addressed + deduped.** Every `[hash, bytes]` in
 *      `ir.assets` lands in the doc's image registry via `WorkspaceDoc.addImage`,
 *      skipping a hash already present (identical bytes across imports, or across
 *      nodes within one import, collapse to a single registry entry).
 *      Then the shader definitions (`ir.programs`), by their own ids, and the
 *      tokens (`ir.tokens`), as a set of their own.
 *   3. **Insert each page's nodes.** Parents-first ordering is a validated IR
 *      invariant, so `insertNodeForest` runs the nodes as-is (no re-sort).
 *      Then the properties the tokens drive are bound to them.
 *
 * Steps 2 + 3 (and the per-page rename) run inside ONE labeled action opened
 * through `WorkspaceActionRunner`, the single sanctioned document-write
 * boundary, so the whole import is a single undo step and a single
 * collaboration/persist flush.
 *
 * ## Pages
 *
 * Each IR page maps to a doc page positionally: existing user pages (or the
 * `intoPages` given) are reused; an IR page with the `library` role goes to the
 * document's one library page instead and keeps its name. Existing pages are reused (the fresh-import workspace already carries a
 * seeded default page), and any surplus IR pages are allocated with `doc.addPage`. Page allocation happens BEFORE the
 * atomic on purpose: Yjs delivers the page-registry observer (which registers a
 * new page so `doc.getPage(id)` can see it) only AFTER the outermost transaction
 * commits, so a page created inside the atomic would be invisible to the very
 * insert that needs it. A single-page import (svg / web) therefore reuses the
 * default page and writes nothing outside the atomic → exactly one undo step.
 *
 * ## Image NODES (`imageNodeAssets`)
 *
 * The IR carries each image NODE's asset in `page.imageNodeAssets` (`nodeId →
 * hash`) and the validator proves those hashes resolve in `ir.assets`, so step 2
 * stages an image node's bytes exactly like an image fill's, and step 3 points
 * the node's `src` at that key (`bindImageNodeAssets`). The renderer resolves a
 * key `src` through the document's images, so the node no longer carries its
 * bytes a second time as a data URL.
 */
import {
  describeSourceIRProblem,
  importedPageNodes,
  validateSourceIR,
  validateSourceIRSteps,
  type ImportWarning,
  type SourceImportIR,
  type SourceIRProblem,
} from '@repo/engine/import';
import {
  insertNodeForest,
  insertNodeForestInSlices,
  type ForestInsertSlices,
} from '../operations/insertNodeForest';
import { runStepsInSlices } from '../operations/writeInSlices';
import { AtomicError } from '../atomic/AtomicError';
import { WorkspaceActionRunner } from '../mutations';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';
import { bindSourceTokens, writeSourceTokens } from './writeSourceTokens';
import { prepareSourceFonts } from '../resources/prepareSourceFonts';

/**
 * Thrown by {@link finalizeSourceImport} when the IR fails off-document
 * validation. Carries the FULL problem list (validation collects every defect,
 * never stops at the first) so a caller can surface all of them. When thrown,
 * the document is untouched: validation runs before any write.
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
  /**
   * Name each page after its IR page (default). False keeps the names of the
   * pages it imports into, for an import into a file someone already works in.
   */
  readonly renamePages?: boolean;
  /** The existing pages it may write into, in order (default all); it adds pages for the rest. */
  readonly intoPages?: readonly string[];
  /**
   * Write the nodes in slices that yield between them, so a large import
   * never holds the thread. Still one action: one undo step, one update out.
   */
  readonly slices?: ForestInsertSlices;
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
  //    write with a typed error: the document is never partially mutated.
  //    Sliced, a large IR is validated in turns too: it takes longer than a
  //    frame, and nothing is written before it passes.
  const validation = options.slices
    ? await runStepsInSlices(validateSourceIRSteps(ir), options.slices)
    : validateSourceIR(ir);
  if (!validation.ok)
    throw new SourceImportValidationError(validation.problems);
  const fonts = await prepareSourceFonts(ir.fonts ?? []);
  // Validation and the write each take a turn of their own when sliced.
  await options.slices?.yield();

  // Map IR pages to doc pages positionally. Allocation is OUTSIDE the atomic (see
  // the "Pages" note above: the page-registry observer only registers a new page
  // after the outermost transaction commits).
  // A library page's content goes to the document's library page; the rest
  // map onto the user pages in order.
  const existingPages =
    options.intoPages ?? doc.getUserPages().map((page) => page.id);
  const pageIds: string[] = [];
  let userPage = 0;
  for (const irPage of ir.pages) {
    if (irPage.meta.role === 'library') {
      // The empty page is kept outside history, so undoing the import is one step.
      let libraryId = doc.getLibraryPage()?.id;
      if (!libraryId)
        doc.writeOutsideHistory(() => {
          libraryId = doc.ensureLibraryPage();
        });
      pageIds.push(libraryId!);
      continue;
    }
    const existing = existingPages[userPage];
    userPage += 1;
    pageIds.push(existing ?? doc.addPage(irPage.meta.name));
  }

  const rootIdsByPage = new Map<string, readonly string[]>();
  const cutNameWarnings: ImportWarning[] = [];

  // One labeled action through the sanctioned runner → one undo step, also
  // when the node writes are sliced across turns of the thread.
  const runner = new WorkspaceActionRunner(doc, { ownerId: 'source-import' });
  const outcome = await runner.run(options.label, async (mutation) => {
    // 2. Stage assets content-addressed; dedup: skip a hash already registered.
    await doc.stageImportResources(
      {
        fonts,
        images: [...ir.assets]
          .filter(([id]) => !doc.hasImage(id))
          .map(([id, bytes]) => ({ id, bytes })),
      },
      options.slices,
    );

    for (const program of ir.programs ?? []) doc.programs.upsert(program);
    const tokens = ir.tokens && writeSourceTokens(mutation.tokens(), ir.tokens);

    // 3. Insert each page's nodes (parents-first is a validated invariant → no
    //    re-sort) and name the page after its IR meta.
    for (let i = 0; i < ir.pages.length; i += 1) {
      const irPage = ir.pages[i]!;
      const pageId = pageIds[i]!;
      const { nodes, cutNameIds } = importedPageNodes(irPage);
      for (const nodeId of cutNameIds)
        cutNameWarnings.push({
          nodeId,
          feature: 'Layer name',
          reason: 'Layer name was cut to the longest a document holds',
        });
      if (options.slices)
        await insertNodeForestInSlices(
          mutation.scene(pageId),
          nodes,
          options.slices,
        );
      else insertNodeForest(mutation.scene(pageId), nodes);
      if (options.renamePages !== false && irPage.meta.role !== 'library')
        doc.renamePage(pageId, irPage.meta.name);
      rootIdsByPage.set(pageId, irPage.rootIds);
    }

    if (ir.tokens && tokens) {
      const pageOf = new Map(
        ir.pages.flatMap(({ nodes }, index) =>
          nodes.map(({ id }): [string, string] => [id, pageIds[index]!]),
        ),
      );
      const steps = bindSourceTokens(doc, mutation, ir.tokens, tokens, pageOf);
      if (options.slices) await runStepsInSlices(steps, options.slices);
      else for (const _ of steps);
    }
  });

  if (!outcome.ok) {
    throw new AtomicError(
      options.label,
      outcome.error.cause,
      outcome.error.rolledBack,
    );
  }

  return {
    warnings: cutNameWarnings.length
      ? [...ir.warnings, ...cutNameWarnings]
      : ir.warnings,
    rootIdsByPage,
  };
}
