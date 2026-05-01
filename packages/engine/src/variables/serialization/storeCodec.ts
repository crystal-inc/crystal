import type { VariableStore } from '../VariableStore';
import { specializeDTCGDimension } from '../dtcg-import';
import {
  type Variable,
  type VariableSet,
  type SerializedVariableStore,
  type AnyVariableValue,
  type PrimitiveVariableValue,
  type ColorModifier,
  type ImportReport,
  type ImportSkippedEntry,
  type ImportMigratedEntry,
} from '../types';
import {
  parseVariableValue,
  serializeVariableValue,
  internalToDtcgType,
  dtcgToInternalType,
  colorModifierToModify,
  modifyToColorModifier,
  extractModify,
  isDTCGEntry,
  COLOR_MODIFY_EXTENSION_KEY,
  detectCompositionMigration,
  SKIPPED_DTCG_TYPES,
} from './valueCodec';

export interface FlattenResult {
  variables: Record<string, Variable>;
  report: ImportReport;
}

export function flattenDTCG(json: object): FlattenResult {
  const variables: Record<string, Variable> = {};
  const skipped: ImportSkippedEntry[] = [];
  const migrated: ImportMigratedEntry[] = [];

  function walk(obj: Record<string, unknown>, prefix: string): void {
    for (const [key, val] of Object.entries(obj)) {
      if (key.startsWith('$')) continue;

      if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
        const child = val as Record<string, unknown>;
        const path = prefix ? `${prefix}.${key}` : key;

        if (isDTCGEntry(child)) {
          const sourceType = child.$type;

          if (SKIPPED_DTCG_TYPES.has(sourceType)) {
            skipped.push({
              path,
              type: sourceType,
              reason: `'${sourceType}' tokens aren't supported — token skipped on import.`,
            });
            continue;
          }

          if (sourceType === 'composition') {
            const migration = detectCompositionMigration(child.$value);
            if (migration.type === null) {
              const compKeys = (typeof child.$value === 'object' && child.$value !== null && !Array.isArray(child.$value))
                ? Object.keys(child.$value as Record<string, unknown>).join(', ')
                : '';
              const fallbackReason = compKeys
                ? `Composition with keys [${compKeys}] doesn't match typography/border/boxShadow — token skipped.`
                : `Empty or invalid composition — token skipped.`;
              skipped.push({
                path,
                type: 'composition',
                reason: migration.reason ?? fallbackReason,
              });
              continue;
            }

            const value = parseVariableValue(child.$value, migration.type);
            const variable: Variable = { name: key, type: migration.type, value };
            if (typeof child.$description === 'string') variable.description = child.$description;
            variables[path] = variable;
            migrated.push({
              path,
              fromType: 'composition',
              toType: migration.type,
            });
            continue;
          }

          const type = dtcgToInternalType(sourceType);

          if (sourceType === 'shadow') {
            migrated.push({ path, fromType: 'shadow', toType: 'boxShadow' });
          }

          let value: AnyVariableValue;
          if (type === 'color') {
            const modify = extractModify(child.$extensions);
            const baseToken = parseVariableValue(child.$value, 'color') as PrimitiveVariableValue<'color'>;
            if (modify) {
              const modifier = modifyToColorModifier(modify);
              if (modifier) {
                value = { ...baseToken, modifier };
              } else {
                value = baseToken;
              }
            } else {
              value = baseToken;
            }
          } else {
            value = parseVariableValue(child.$value, type);
          }

          const variable: Variable = { name: key, type, value };

          if (typeof child.$description === 'string') {
            variable.description = child.$description;
          }

          const scopes = child.$extensions && (child.$extensions as Record<string, unknown>).scopes;
          if (Array.isArray(scopes)) {
            variable.scopes = scopes as string[];
          }

          variables[path] = variable;
        } else {
          walk(child, path);
        }
      }
    }
  }

  walk(json as Record<string, unknown>, '');
  return { variables, report: { skipped, migrated } };
}

// --- unflattenToJSON ---

export function unflattenToJSON(variables: Record<string, Variable>): object {
  const root: Record<string, unknown> = {};

  for (const [path, variable] of Object.entries(variables)) {
    const parts = path.split('.');
    let current = root;

    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]!;
      if (!(part in current) || typeof current[part] !== 'object') {
        current[part] = {};
      }
      current = current[part] as Record<string, unknown>;
    }

    const entry: Record<string, unknown> = {
      $value: serializeVariableValue(variable.value, variable.type),
      $type: internalToDtcgType(variable.type),
    };

    if (variable.description) {
      entry.$description = variable.description;
    }

    const extensions: Record<string, unknown> = {};
    if (variable.scopes && variable.scopes.length > 0) {
      extensions.scopes = variable.scopes;
    }

    // Emit color modifier under the DTCG color-modify extension.
    const tok = variable.value as Record<string, unknown>;
    if (variable.type === 'color' && tok.modifier) {
      const mod = tok.modifier as ColorModifier;
      extensions[COLOR_MODIFY_EXTENSION_KEY] = { modify: colorModifierToModify(mod) };
    }

    if (Object.keys(extensions).length > 0) {
      entry.$extensions = extensions;
    }

    const lastPart = parts[parts.length - 1]!;
    current[lastPart] = entry;
  }

  return root;
}

// --- VariableStore serialization ---

export function serializeVariableStore(store: VariableStore): SerializedVariableStore {
  const sets: SerializedVariableStore['sets'] = {};
  for (const [id, set] of store.getSets()) {
    sets[id] = {
      name: set.name,
      variables: unflattenToJSON(set.variables),
    };
  }

  const modes: SerializedVariableStore['modes'] = {};
  for (const [id, mode] of store.getVariableModes()) {
    modes[id] = structuredClone(mode);
  }

  const collections: SerializedVariableStore['collections'] = {};
  for (const [id, collection] of store.getVariableCollections()) {
    collections[id] = structuredClone(collection);
  }

  const activeModes: Record<string, string> = {};
  for (const [collectionId, modeId] of store.getActiveVariableModes()) {
    activeModes[collectionId] = modeId;
  }

  const result: SerializedVariableStore = { sets, modes, collections, activeModes };
  const baseFontSize = store.getBaseFontSize();
  if (baseFontSize !== 16) {
    result.metadata = { baseFontSize };
  }
  return result;
}

/**
 * Apply a `SerializedVariableStore` payload into the provided store.
 */
export function deserializeIntoVariableStore(
  store: VariableStore,
  data: SerializedVariableStore,
): ImportReport {
  const report: ImportReport = { skipped: [], migrated: [] };

  for (const [id, setData] of Object.entries(data.sets)) {
    const flat = flattenDTCG(setData.variables);
    const variables: Record<string, Variable> = {};
    for (const [path, variable] of Object.entries(flat.variables)) {
      variables[path] = specializeDTCGDimension(variable);
    }
    const set: VariableSet = { id, name: setData.name, variables };
    store.addSet(set);
    report.skipped.push(...flat.report.skipped);
    report.migrated.push(...flat.report.migrated);
  }

  for (const [, collection] of Object.entries(data.collections)) {
    store.addVariableCollection(structuredClone(collection));
  }

  for (const [, mode] of Object.entries(data.modes)) {
    store.addVariableMode(structuredClone(mode));
  }

  for (const [collectionId, modeId] of Object.entries(data.activeModes)) {
    store.setActiveVariableMode(collectionId, modeId);
  }

  if (typeof data.metadata?.baseFontSize === 'number') {
    store.setBaseFontSize(data.metadata.baseFontSize);
  }

  return report;
}
