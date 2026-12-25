/**
 * Persisted form of the `instanceOverrides` component.
 *
 * Each override is its own node-level key,
 * `instanceOverrides:entry:<instanceOverrideKey(layerPath, property)>`, so two
 * peers overriding different layers (or different properties) of one instance
 * concurrently both keep their change: last-writer-wins per override rather
 * than per instance. `instanceOverrides:present` marks the component when it
 * holds no override at all.
 *
 * Documents written before this layout carry every override in one JSON array
 * (`instanceOverrides:properties`). A node with only that array reads it
 * verbatim. Otherwise the array and the entries are merged by override key,
 * entries winning, which also folds in an array an older client wrote after
 * migration. The next write migrates: it writes the entries and deletes the
 * array.
 *
 * Text-colour ranges inside overrides are persisted as `{ from, to, id }`;
 * their CRDT anchors live in `instanceOverrides:rangeAnchor:<id>`.
 */
import type * as Y from 'yjs';
import type { InstancePropertyOverride } from './componentIdentity';
import {
  INSTANCE_OVERRIDE_ENTRY_PREFIX,
  INSTANCE_OVERRIDES_PRESENT,
  INSTANCE_OVERRIDES_PROPERTIES,
  INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX,
} from './keys';
import {
  getInstanceRootNameOverride,
  instanceOverrideKey,
  normalizeInstancePropertyOverrides,
} from './instanceOverrideStorage';
import {
  dehydrateTextRange,
  readTextRangeAnchor,
  rehydrateTextRange,
  writeInitialTextRangeAnchors,
  writeTextRangeAnchors,
} from './textRangeAnchorStorage';
import { deepClone } from '../utils/clone';
import { repairPrototypeField } from '../nodes/prototype';

type Overrides = readonly InstancePropertyOverride[];

function textRangeOf(override: InstancePropertyOverride) {
  const property = override.property;
  return 'range' in property ? property.range : undefined;
}

function dehydrateOverride(
  override: InstancePropertyOverride,
  anchors: Map<string, string>,
): InstancePropertyOverride {
  const range = textRangeOf(override);
  if (range?.anchor === undefined) return override;
  return {
    ...override,
    property: {
      ...override.property,
      range: dehydrateTextRange(range, anchors),
    },
  } as InstancePropertyOverride;
}

function rehydrateOverride(
  yNode: Y.Map<unknown>,
  override: InstancePropertyOverride,
): InstancePropertyOverride {
  const range = textRangeOf(override);
  if (range === undefined) return override;
  const hydrated = rehydrateTextRange(range, (id) =>
    readTextRangeAnchor(yNode, INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX, id),
  );
  return hydrated === range
    ? override
    : ({
        ...override,
        property: { ...override.property, range: hydrated },
      } as InstancePropertyOverride);
}

/** Persisted entries keyed by their override key, with anchors split off. */
function persistedEntries(properties: Overrides): {
  entries: Map<string, InstancePropertyOverride>;
  anchors: Map<string, string>;
} {
  const entries = new Map<string, InstancePropertyOverride>();
  const anchors = new Map<string, string>();
  for (const override of properties) {
    entries.set(
      instanceOverrideKey(override.layerPath, override.property),
      dehydrateOverride(override, anchors),
    );
  }
  return { entries, anchors };
}

/**
 * An instance's own prototype is as untrusted as a node's `prototype` value:
 * its override reads repaired, and one with nothing valid in it (or for a
 * field the component does not have) is no override. Null says so.
 */
function readPrototypeOverride(
  override: InstancePropertyOverride,
): InstancePropertyOverride | null {
  const { property } = override;
  if (property.kind !== 'component-field' || property.component !== 'prototype')
    return override;
  const path: readonly string[] = property.path;
  const [field] = path;
  if (path.length !== 1 || (field !== 'interactions' && field !== 'flowStart'))
    return null;
  const stored = override.value as
    { readonly kind?: unknown; readonly value?: unknown } | null | undefined;
  // The component always has a list, so an absent one is an empty one.
  if (stored?.kind === 'absent' && field === 'flowStart') return override;
  const { value, repairs } = repairPrototypeField(
    field,
    stored?.kind === 'absent' ? [] : stored?.value,
  );
  if (value === undefined) return null;
  return repairs.length === 0 && stored?.kind === 'value'
    ? override
    : ({
        ...override,
        value: { kind: 'value', value },
      } as unknown as InstancePropertyOverride);
}

function readOverrides(stored: Overrides): Overrides {
  return stored.flatMap((override) => readPrototypeOverride(override) ?? []);
}

/** The component as stored, or `undefined` when the node carries none. */
export function readInstanceOverrideProperties(
  yNode: Y.Map<unknown>,
): Overrides | undefined {
  const stored = yNode.get(INSTANCE_OVERRIDES_PROPERTIES) as
    Overrides | undefined;
  const legacy = Array.isArray(stored) ? readOverrides(stored) : stored;
  // Every write of an entry also sets the marker in the same transaction (a
  // concurrent removal cannot delete a marker it never saw), so a node
  // without the marker has no entries and its keys need not be scanned.
  if (yNode.get(INSTANCE_OVERRIDES_PRESENT) !== true)
    return yNode.has(INSTANCE_OVERRIDES_PROPERTIES) ? legacy : undefined;
  const entries: InstancePropertyOverride[] = [];
  for (const [key, value] of yNode) {
    if (key.startsWith(INSTANCE_OVERRIDE_ENTRY_PREFIX))
      entries.push(rehydrateOverride(yNode, value as InstancePropertyOverride));
  }
  return normalizeInstancePropertyOverrides([
    ...(Array.isArray(legacy) ? legacy : []),
    ...readOverrides(entries),
  ]);
}

/** The authored empty-path name without assembling the whole component. */
export function readInstanceRootNameOverride(
  yNode: Y.Map<unknown>,
): string | undefined {
  const entry = yNode.get(
    `${INSTANCE_OVERRIDE_ENTRY_PREFIX}${instanceOverrideKey([], {
      kind: 'node-field',
      field: 'name',
    })}`,
  ) as InstancePropertyOverride | undefined;
  return (
    getInstanceRootNameOverride(entry === undefined ? undefined : [entry]) ??
    getInstanceRootNameOverride(
      yNode.get(INSTANCE_OVERRIDES_PROPERTIES) as Overrides | undefined,
    )
  );
}

/** Initial writer for a detached node shell: sets without reading. */
export function writeInitialInstanceOverrideProperties(
  yNode: Y.Map<unknown>,
  properties: Overrides,
): void {
  const { entries, anchors } = persistedEntries(properties);
  for (const [key, entry] of entries)
    yNode.set(`${INSTANCE_OVERRIDE_ENTRY_PREFIX}${key}`, deepClone(entry));
  writeInitialTextRangeAnchors(
    yNode,
    INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX,
    anchors,
  );
  yNode.set(INSTANCE_OVERRIDES_PRESENT, true);
}

/**
 * Diff the complete override list onto per-override keys. Only entries this
 * writer can see are removed or rewritten, so a peer's concurrent override of
 * another layer survives.
 */
export function writeInstanceOverrideProperties(
  yNode: Y.Map<unknown>,
  properties: Overrides,
): void {
  const { entries, anchors } = persistedEntries(properties);
  for (const key of [...yNode.keys()]) {
    if (
      key.startsWith(INSTANCE_OVERRIDE_ENTRY_PREFIX) &&
      !entries.has(key.slice(INSTANCE_OVERRIDE_ENTRY_PREFIX.length))
    )
      yNode.delete(key);
  }
  let wroteEntry = false;
  for (const [key, entry] of entries) {
    const field = `${INSTANCE_OVERRIDE_ENTRY_PREFIX}${key}`;
    if (JSON.stringify(yNode.get(field)) !== JSON.stringify(entry)) {
      yNode.set(field, deepClone(entry));
      wroteEntry = true;
    }
  }
  writeTextRangeAnchors(yNode, INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX, anchors);
  // Re-assert the marker with every entry write: a peer's concurrent removal
  // of the component deletes only the marker it saw, never this new one.
  if (wroteEntry || yNode.get(INSTANCE_OVERRIDES_PRESENT) !== true)
    yNode.set(INSTANCE_OVERRIDES_PRESENT, true);
  if (yNode.has(INSTANCE_OVERRIDES_PROPERTIES))
    yNode.delete(INSTANCE_OVERRIDES_PROPERTIES);
}

export function deleteInstanceOverrideProperties(yNode: Y.Map<unknown>): void {
  for (const key of [...yNode.keys()]) {
    if (
      key.startsWith(INSTANCE_OVERRIDE_ENTRY_PREFIX) ||
      key.startsWith(INSTANCE_OVERRIDES_RANGE_ANCHOR_PREFIX)
    )
      yNode.delete(key);
  }
  yNode.delete(INSTANCE_OVERRIDES_PRESENT);
  yNode.delete(INSTANCE_OVERRIDES_PROPERTIES);
}
