/** Canonical Token store file import/export boundary. */

import { serializeTokenStore } from '@repo/engine/tokens';
import { importTokenStore, type WorkspaceDoc } from '@repo/workspace';
import { saveFile } from '@/platform/saveFile';
import { TOKEN_GEOMETRY_PROPAGATION } from '@/features/editor/core/tokens/tokenGeometryPropagation';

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

function diagnosticMessage(
  diagnostic: { readonly path: readonly (string | number)[]; readonly message: string },
): string {
  const location = diagnostic.path.length > 0
    ? ` at ${diagnostic.path.join('.')}`
    : '';
  return `${diagnostic.message}${location}`;
}

export async function importTokens(
  doc: WorkspaceDoc,
  file: File,
): Promise<ImportResult> {
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch (error) {
    return {
      ok: false,
      error: `Invalid JSON in ${file.name}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const format =
    json !== null && typeof json === 'object' && !Array.isArray(json)
      ? Reflect.get(json, 'kind') === 'crystal-token-store'
        ? 'native'
        : Reflect.get(json, 'kind') === 'crystal-standard-token-store'
          ? 'standard'
          : null
      : null;
  if (!format) {
    return {
      ok: false,
      error: `${file.name} is not a supported canonical Token store`,
    };
  }

  const imported = await importTokenStore(
    doc,
    {
      format,
      mode: 'replace',
      input: json,
    },
    TOKEN_GEOMETRY_PROPAGATION,
  );
  if (!imported.ok) {
    return {
      ok: false,
      error: imported.diagnostics.map(diagnosticMessage).join('\n'),
    };
  }
  return { ok: true };
}
