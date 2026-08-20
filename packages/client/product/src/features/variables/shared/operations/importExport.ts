/**
 * Import/export variable files.
 *
 * Export serializes the active doc's complete VariableStore to Crystal's
 * canonical multi-set interchange shape. Import accepts that current native
 * shape or a standard nested DTCG token tree.
 *
 * Imports wipe any existing sets/modes/collections and replace them with
 * the imported contents inside a single labeled transaction so Cmd+Z
 * reverts the whole operation.
 */

import {
  serializeVariableStore,
  replaceVariableStoreFromSerialized,
  replaceVariableStoreFromDtcg,
  type SerializedVariableStore,
  type DtcgVariableStoreInput,
  type ImportReport,
} from '@repo/engine/variables';
import { generateId } from '@repo/shared';
import { type WorkspaceDoc, propagateAllValueSources } from '@repo/workspace';
import { saveFile } from '@/platform/saveFile';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';

export async function exportVariables(doc: WorkspaceDoc): Promise<void> {
  const data = serializeVariableStore(doc.variableStore);
  const json = JSON.stringify(data, null, 2);
  await saveFile(json, 'variables.tokens.json', 'application/json');
}

export type ImportResult = { ok: true; report: ImportReport } | { ok: false; error: string };

/**
 * Replace the doc's variable store contents with `data` inside a single
 * labeled transaction. Existing sets/modes/collections are wiped first.
 * Returns the import report so the caller can surface skipped / migrated
 * tokens in the UI.
 */
async function replaceAll(
  doc: WorkspaceDoc,
  data: SerializedVariableStore,
): Promise<ImportReport> {
  return runWorkspaceAction(doc, 'Import variables', (mutation) => {
    const report = replaceVariableStoreFromSerialized(
      mutation.variables(),
      data,
    );
    propagateAllValueSources(doc, mutation);
    return report;
  });
}

async function replaceAllDtcg(
  doc: WorkspaceDoc,
  data: DtcgVariableStoreInput,
): Promise<ImportReport> {
  return runWorkspaceAction(doc, 'Import variables', (mutation) => {
    const report = replaceVariableStoreFromDtcg(mutation.variables(), data);
    propagateAllValueSources(doc, mutation);
    return report;
  });
}

export async function importVariables(doc: WorkspaceDoc, file: File): Promise<ImportResult> {
  const text = await file.text();

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: `Invalid JSON in ${file.name}: ${(err as Error).message}` };
  }

  if (typeof json !== 'object' || json === null) {
    return { ok: false, error: `${file.name} is not a JSON object` };
  }

  const obj = json as Record<string, unknown>;

  if (obj.kind === 'crystal-variable-store') {
    try {
      const report = await replaceAll(doc, obj as unknown as SerializedVariableStore);
      return { ok: true, report };
    } catch (err) {
      return { ok: false, error: `Malformed variable-store file: ${(err as Error).message}` };
    }
  }

  try {
    const name = file.name.replace(/\.(tokens\.json|tokens|json)$/, '') || 'Imported';
    const setId = generateId();
    const report = await replaceAllDtcg(doc, {
      sets: { [setId]: { name, variables: obj } },
      modes: {},
      collections: {},
      activeModes: {},
      setStatuses: { [setId]: 'enabled' },
    });
    return { ok: true, report };
  } catch (err) {
    return { ok: false, error: `Malformed DTCG tokens: ${(err as Error).message}` };
  }
}
