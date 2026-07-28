/**
 * Parse a `.fig` archive into a brand-new workspace and return its `workspaceId`.
 *
 * The forest is persisted before this resolves; the caller just navigates to the
 * editor URL for that id (the editor opens the workspace from persistence — the
 * import's own doc handle is released by `createImportedWorkspace`). Import is
 * wrapped in a single labeled transaction so undo reverts the whole operation as
 * one step — though in practice undo is rarely used on a freshly-imported workspace.
 */

import type { WorkspaceCatalog, WorkspaceLocation } from '@repo/workspace';
import { finalizeSourceImport } from '@repo/workspace/operations';
import { registerImportedWorkspace } from '@/features/workspace-catalog';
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
  /** The new workspace to navigate to. The editor opens it from persistence —
   *  the import's own doc handle is already released (see `createImportedWorkspace`). */
  workspaceId: string;
  /** Client-side fidelity losses recorded during conversion (unsupported layer
   *  types, blend modes, effects, emoji paints, substituted fonts, …). Empty when
   *  the import was clean. The workspace picker surfaces these in an amber summary
   *  and gates navigation behind an explicit "Open workspace" click. */
  warnings: ImportWarning[];
}

export interface ImportFigFileOptions {
  catalog: WorkspaceCatalog;
  location?: WorkspaceLocation;
  generateId?: () => string;
  now?: () => number;
}

export async function importFigFile(
  file: File,
  options: ImportFigFileOptions,
): Promise<FigmaImportResult> {
  const { nodeChanges, blobs, zipImages } = await parseFigFile(file);
  const tree = buildTree(nodeChanges);

  // tree root is DOCUMENT, children are CANVAS (pages)
  const canvasNodes = tree.children.filter((c) => c.type === 'CANVAS');
  if (canvasNodes.length === 0) {
    throw new Error('No pages found in .fig file');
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

  // Open a fresh workspace and let the shared helper own its lifecycle (id +
  // pooled open + handle release). `finalizeSourceImport` validates the IR
  // off-document, stages every asset once, and inserts all pages as ONE atomic
  // (it maps IR pages to doc pages positionally, allocating surplus outside the
  // atomic so the page-registry observer can see them before the insert).
  const { workspaceId } = await registerImportedWorkspace({
    ...options,
    workspaceName,
    populate: async (doc) => {
      await finalizeSourceImport(doc, ir, { label: 'Import Figma file' });
    },
  });

  // The `.fig` importer's `ImportWarning` is already the unified IR shape; copy
  // into a mutable array to match the (mutable) public result type.
  return { workspaceId, warnings: [...ir.warnings] };
}
