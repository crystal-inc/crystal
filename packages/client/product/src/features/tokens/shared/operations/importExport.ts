/** Canonical Token store file import/export boundary. */

import {
  serializeTokenStore,
  type TokenStoreImportMode,
} from '@repo/engine/tokens';
import {
  importTokenStore,
  prepareWorkspaceTokenStoreImport,
  type WorkspaceDoc,
} from '@repo/workspace';
import { saveFile } from '@/platform/saveFile';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';
import {
  classifyTokenFile,
  countTokenImport,
  type ImportableTokenFile,
  type TokenImportCounts,
} from '../domain/tokenFileFormats';

export async function exportTokens(doc: WorkspaceDoc): Promise<void> {
  const data = serializeTokenStore(doc.tokenStore);
  await saveFile(
    JSON.stringify(data, null, 2),
    'tokens.crystal.json',
    'application/json',
  );
}

export type ImportResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

function diagnosticMessage(diagnostic: {
  readonly path: readonly (string | number)[];
  readonly message: string;
}): string {
  const location =
    diagnostic.path.length > 0 ? ` at ${diagnostic.path.join('.')}` : '';
  return `${diagnostic.message}${location}`;
}

export type ReadTokenFileResult =
  | {
      readonly ok: true;
      readonly fileName: string;
      readonly file: ImportableTokenFile;
    }
  | { readonly ok: false; readonly error: string };

/** Parse and classify a picked file. Nothing is written. */
export async function readTokenFile(file: File): Promise<ReadTokenFileResult> {
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch {
    return {
      ok: false,
      error: `Could not read valid JSON from ${file.name}. Check the file and try again.`,
    };
  }
  const classified = classifyTokenFile(json, file.name);
  return classified.ok
    ? { ok: true, fileName: file.name, file: classified }
    : { ok: false, error: `${file.name}: ${classified.error}` };
}

export type ImportModeCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string };

export interface TokenImportPreview {
  readonly counts: TokenImportCounts;
  readonly append: ImportModeCheck;
  readonly replace: ImportModeCheck;
  readonly notices: readonly string[];
}

/**
 * Preflight both modes against the live workspace. Pure: nothing is written.
 * It runs the SAME preflight the commit runs (`prepareWorkspaceTokenStoreImport`),
 * so a mode offered here is a mode the commit accepts.
 */
export function previewTokenImport(
  doc: WorkspaceDoc,
  file: ImportableTokenFile,
): TokenImportPreview {
  const prepare = (mode: TokenStoreImportMode) =>
    prepareWorkspaceTokenStoreImport(doc, {
      format: file.format,
      mode,
      input: file.input,
    });
  const append = prepare('append');
  const replace = prepare('replace');
  const check = (result: typeof append): ImportModeCheck =>
    result.ok
      ? { ok: true }
      : {
          ok: false,
          error: result.diagnostics.map(diagnosticMessage).join('\n'),
        };
  const notices = append.ok
    ? append.diagnostics
    : replace.ok
      ? replace.diagnostics
      : [];
  return {
    counts: countTokenImport(file),
    append: check(append),
    replace: check(replace),
    notices: notices.map(diagnosticMessage),
  };
}

/**
 * Write a classified file in the chosen mode as one workspace action. The
 * workspace re-runs the total preflight, so a store that moved since the
 * preview is refused rather than half-written.
 */
export async function commitTokenImport(
  doc: WorkspaceDoc,
  file: ImportableTokenFile,
  mode: TokenStoreImportMode,
): Promise<ImportResult> {
  const imported = await importTokenStore(
    doc,
    { format: file.format, mode, input: file.input },
    TOKEN_GEOMETRY_PROPAGATION,
  );
  return imported.ok
    ? { ok: true }
    : {
        ok: false,
        error: imported.diagnostics.map(diagnosticMessage).join('\n'),
      };
}
