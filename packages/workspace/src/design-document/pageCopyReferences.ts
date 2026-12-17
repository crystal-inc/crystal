/**
 * The node references a page copy follows that live INSIDE a stored property
 * value, shared by both page cloners (the Yjs `pageClone` and the compact
 * `CompactWorkspacePages.duplicatePage`): a prototype interaction's target
 * frame, a behavior entry's declared `nodeRefs`, and the interactions of an
 * instance's own prototype, stored as a root override. Each is rewritten with
 * the engine's own remap, the one a forest copy (duplicate, clipboard) uses,
 * so a reference to a node copied with the page points at the copy and one
 * outside the page stays put. A behavior `navigate.frameId` is a soft
 * reference a forest copy keeps too, so it is not rewritten here either.
 *
 * Both stores keep these properties under the same keys as plain JSON values.
 */

import {
  remapBehaviorNodeRefs,
  remapPrototypeInteractionsValue,
  remapPrototypeTargets,
  validatePrototypeComponent,
} from '@repo/engine/nodes';
import {
  BEHAVIOR_ROW_PREFIX,
  INSTANCE_OVERRIDE_ENTRY_PREFIX,
  PROTOTYPE,
} from '@repo/engine/scene';

type Remap = (nodeId: string) => string | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `value` (stored under `key`) with its node references rewritten through
 * `remap`, or `undefined` when it holds none or none changed. Untrusted: a
 * value of the wrong shape is left as it is, for its reader to judge.
 */
export function remapPageCopyReference(
  key: string,
  value: unknown,
  remap: Remap,
): unknown {
  if (key === PROTOTYPE) {
    const component = validatePrototypeComponent(value);
    if (component === null) return undefined;
    const remapped = remapPrototypeTargets(component, remap);
    return remapped === component ? undefined : remapped;
  }
  if (key.startsWith(BEHAVIOR_ROW_PREFIX)) {
    if (!isRecord(value) || !isRecord(value.nodeRefs)) return undefined;
    const nodeRefs = value.nodeRefs;
    if (!Object.values(nodeRefs).every((id) => typeof id === 'string'))
      return undefined;
    const remapped = remapBehaviorNodeRefs(
      nodeRefs as Record<string, string>,
      remap,
    );
    return remapped === nodeRefs ? undefined : { ...value, nodeRefs: remapped };
  }
  if (key.startsWith(INSTANCE_OVERRIDE_ENTRY_PREFIX)) {
    if (!isRecord(value) || !isRecord(value.property) || !isRecord(value.value))
      return undefined;
    const { property } = value;
    if (
      property.kind !== 'component-field' ||
      property.component !== 'prototype' ||
      !Array.isArray(property.path) ||
      property.path[0] !== 'interactions' ||
      value.value.kind !== 'value'
    )
      return undefined;
    const interactions = remapPrototypeInteractionsValue(
      value.value.value,
      remap,
    );
    return interactions === value.value.value
      ? undefined
      : { ...value, value: { ...value.value, value: interactions } };
  }
  return undefined;
}
