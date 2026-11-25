import { observeImportWarnings } from '@/features/product-analytics/core/observeImportWarnings';
import { FigImportError } from './FigImportError';
/**
 * Parse a `.fig` archive into a brand-new workspace and return its `workspaceId`.
 *
 * The forest is persisted before this resolves. The result owns a warm handoff:
 * navigation transfers it to the editor, while abandoning the import must call
 * `dispose`. Import is wrapped in a single labeled transaction so undo reverts
 * the whole operation as one step — though in practice undo is rarely used on a
 * freshly-imported workspace.
 */

import type { WorkspaceCatalog, WorkspaceLocation } from '@repo/workspace';
import {
  SourceImportValidationError,
  finalizeSourceImport,
} from '@repo/workspace/operations';
import {
  IMPORT_WRITE_SLICES,
  registerImportedWorkspace,
  type RegisterImportedWorkspaceOptions,
  type CommittedWorkspace,
} from '@/features/workspace-catalog';
import { parseFigFile } from './parseFigFile';
import { buildTree } from './buildTree';
import { buildComponentLibrary } from './convertNode';
import { convertFigmaTreeToSourceIR } from './convertToSourceIR';
import type { ImportWarning } from './importWarnings';

// Document fonts (Roboto, Pacifico, …) are NOT loaded at import time —
// the parse step only produces a workspace doc on disk. When the user
// later opens that workspace (`PrimaryLayout` → `useBootstrapWorkspace`
// → `bootstrapDocumentFonts`), the boot scans the doc's text nodes and
// fans out parallel `ensureFontLoaded` calls. Same flow as any other
// workspace open.

export interface FigmaImportResult {
  committed?: CommittedWorkspace;
  /** The new workspace to navigate to. */
  workspaceId: string;
  /** Client-side fidelity losses recorded during conversion (unsupported layer
   *  types, blend modes, effects, emoji paints, substituted fonts, …). Empty when
   *  the import was clean. Collection import controls surface these in an amber
   *  summary and gate navigation behind an explicit "Open file" click. */
  warnings: ImportWarning[];
  /** Release the warm import handoff when the caller abandons this workspace.
   *  Navigation transfers ownership to the editor, so callers must not dispose
   *  before the editor has a chance to claim it. */
  dispose: () => void;
}

export interface ImportFigFileOptions {
  beforeRegister?: () => void | Promise<void>;
  hosted?: RegisterImportedWorkspaceOptions['hosted'];
  assertCurrent?: () => void;
  catalog: WorkspaceCatalog;
  /** The project the import lands in — every workspace belongs to one. */
  location: WorkspaceLocation;
  generateId?: () => string;
  now?: () => number;
}

export async function importFigFile(
  file: File,
  options: ImportFigFileOptions,
): Promise<FigmaImportResult> {
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  // Pure up to the IR (parse, tree, library, conversion): no document is
  // touched until `populate`, so these steps can run off the main thread.
  const { nodeChanges, blobs, zipImages } = await parseFigFile(file);
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  const tree = buildTree(nodeChanges);

  // tree root is DOCUMENT, children are CANVAS (pages)
  const canvasNodes = tree.children.filter((c) => c.type === 'CANVAS');
  if (canvasNodes.length === 0) {
    throw new FigImportError('no-pages', 'No pages found in .fig file');
  }

  // Global component library across every canvas — lets a childless INSTANCE
  // on one page resolve + inline a component that lives on another (Figma keeps
  // shared components on a hidden "Internal Only" canvas).
  const componentLibrary = buildComponentLibrary(canvasNodes);

  // Lower the parsed canvases into the shared source-IR: one page per canvas,
  // content-addressed image assets (deduped by hash), parents-first node graphs,
  // and the unified warnings — the same normalization web import produces.
  const ir = convertFigmaTreeToSourceIR(
    canvasNodes,
    blobs,
    zipImages,
    componentLibrary,
  );

  const workspaceName = file.name.replace(/\.fig$/i, '');

  // Open a fresh workspace and let the shared helper create its warm handoff.
  // `finalizeSourceImport` validates the IR
  // off-document, stages every asset once, and inserts all pages as ONE atomic
  // (it maps IR pages to doc pages positionally, allocating surplus outside the
  // atomic so the page-registry observer can see them before the insert),
  // written in slices so the thread stays responsive.
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  await options.beforeRegister?.();
  options.assertCurrent?.();
  options.hosted?.runtime.scope.assertActive();
  const { workspaceId, dispose, committed } = await registerImportedWorkspace({
    ...options,
    workspaceName,
    populate: async (doc) => {
      try {
        await finalizeSourceImport(doc, ir, {
          label: 'Import Figma file',
          slices: IMPORT_WRITE_SLICES,
        });
      } catch (error) {
        if (error instanceof SourceImportValidationError)
          throw new FigImportError('invalid-design', error.message, {
            cause: error,
          });
        throw error;
      }
    },
  });

  // The `.fig` importer's `ImportWarning` is already the unified IR shape; copy
  // into a mutable array to match the (mutable) public result type.
  observeImportWarnings(
    'figma',
    ir.warnings.map((w) => ({ kind: w.feature })),
  );
  return { workspaceId, warnings: [...ir.warnings], dispose, committed };
}
