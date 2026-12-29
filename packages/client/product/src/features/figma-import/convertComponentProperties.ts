/**
 * Component-property import (CP-F, Layer C).
 *
 * Maps Figma's `.fig` component-property model into crystal's engine carriers:
 *
 *  | Figma (`.fig` kiwi)                         | crystal carrier                         |
 *  |---------------------------------------------|---------------------------------------|
 *  | `componentPropDefs` (on set/component)      | set `componentPropertyDefs`           |
 *  | `componentPropRefs` (on a child)            | child `componentPropertyRefs`         |
 *  | `componentPropAssignments` (on an instance) | instance `componentProperties.values` |
 *
 * The real fig-kiwi field names are `componentPropDefs` / `componentPropRefs` /
 * `componentPropAssignments` (verified against the reverse-engineered kiwi
 * schema: NOT the plugin-API `componentPropertyDefinitions` names). Figma's
 * typed `ComponentPropType` is `BOOL | TEXT | COLOR | INSTANCE_SWAP`; variant
 * axes use the separate explicit `componentSet.variantAxes` model established
 * by the import boundary. `ComponentPropNodeField` is `VISIBLE | TEXT_DATA |
 * OVERRIDDEN_SYMBOL_ID | INHERIT_FILL_STYLE_ID`.
 *
 * **Def identity.** Figma keys typed properties by a def GUID and disambiguates
 * UI-identical display names with a `#X:Y` name suffix. crystal keys defs by a
 * STABLE generated id derived from that GUID (`cpd:<sessionID>:<localID>`), so a
 * rename never re-keys refs and the `#X:Y` suffix is stripped for display
 * Because the id is derived, `componentPropRefs` and
 * `componentPropAssignments` resolve to the SAME id from their own `defID`
 * without any shared mutable map or processing-order dependency.
 *
 * **Never-silent.** Unmappable kinds route through the shared `.fig` warning
 * collector: a `COLOR` def, an `INHERIT_FILL_STYLE_ID` ref field, an unresolved
 * instance-swap target; each records an `ImportWarning`, never a silent drop.
 */

import type {
  BaseNode,
  ComponentPropertyDef,
  ComponentPropertyRefsComponent,
} from '@repo/engine/nodes';
import { hasComponent } from '@repo/engine/nodes';
import { getVariantsOf, findEnclosingComponentSet } from '@repo/engine/scene';
import type {
  FigmaGUID,
  FigmaNodeChange,
  FigmaComponentPropDef,
  FigmaComponentPropRef,
  FigmaComponentPropAssignment,
  FigmaComponentPropValue,
} from './parseFigFile';
import { guidKey } from './resolveInstances';
import type { PushWarning } from './importWarnings';

/** Resolve a swap-target GUID (a component/variant/set) to its engine
 *  componentSet id, or `null` when unresolvable. */
type SwapResolver = (guid: FigmaGUID | undefined) => string | null;
type PreferredSwapResolver = (externalId: string) => string | null;

/**
 * Stable crystal def id from a Figma component-property def GUID.
 *
 * Derived from the GUID (not a name suffix) so refs + assignments resolve to the
 * same id independently, with no shared map or ordering dependency.
 * Namespaced `cpd:` to keep imported typed-property identity explicit.
 */
export function componentPropDefId(guid: FigmaGUID | undefined): string | null {
  const key = guidKey(guid);
  return key ? `cpd:${key}` : null;
}

/** Figma disambiguates UI-identical property names with a trailing `#X:Y`
 *  suffix. crystal keys by a stable id, so the suffix is stripped for display. */
function stripNameSuffix(name: string | undefined): string | undefined {
  return name?.replace(/#\d+:\d+$/, '');
}

const TYPE_MAP: Record<string, 'boolean' | 'text' | 'instanceSwap'> = {
  BOOL: 'boolean',
  TEXT: 'text',
  INSTANCE_SWAP: 'instanceSwap',
  // COLOR has no crystal component-property equivalent → warned + dropped.
};

const FIELD_MAP: Record<string, 'visible' | 'characters' | 'mainComponent'> = {
  VISIBLE: 'visible',
  TEXT_DATA: 'characters',
  OVERRIDDEN_SYMBOL_ID: 'mainComponent',
  // INHERIT_FILL_STYLE_ID (bind a fill style to a property) has no crystal
  // equivalent → warned + dropped.
};

/** Extract a crystal scalar from a `ComponentPropValue`, inferred from the value's
 *  populated field (the three are mutually exclusive in the kiwi union). Swap
 *  guids resolve to a componentSet id; an unresolved swap returns `null`. */
function extractPropValue(
  value: FigmaComponentPropValue | undefined,
  resolveSwap: SwapResolver,
): string | boolean | null {
  if (!value) return null;
  if (typeof value.boolValue === 'boolean') return value.boolValue;
  if (value.textValue?.characters != null) return value.textValue.characters;
  if (value.guidValue) return resolveSwap(value.guidValue);
  return null;
}

/**
 * Map Figma's typed `componentPropDefs` (BOOL / TEXT / INSTANCE_SWAP) onto crystal
 * `ComponentPropertyDef[]`. Variant axes are a separate domain model and are
 * never represented as typed component-property definitions.
 * `COLOR` defs and defs with an unresolvable GUID warn + drop.
 */
export function convertComponentPropDefs(
  defs: FigmaComponentPropDef[] | undefined,
  resolveSwap: SwapResolver,
  resolvePreferredSwap: PreferredSwapResolver,
  push: PushWarning,
  nodeId: string,
): ComponentPropertyDef[] {
  if (!defs?.length) return [];
  const out: ComponentPropertyDef[] = [];
  for (const def of defs) {
    if (def.isDeleted) continue;
    const id = componentPropDefId(def.id);
    if (!id) continue;
    const crystalType = TYPE_MAP[def.type ?? ''];
    if (!crystalType) {
      push(
        'Component property',
        `property "${stripNameSuffix(def.name) ?? id}" has an unsupported type (${def.type ?? 'unknown'}) and was dropped`,
        nodeId,
      );
      continue;
    }

    const name = stripNameSuffix(def.name) ?? id;
    let defaultValue: string | boolean;
    if (crystalType === 'boolean') {
      defaultValue =
        typeof def.initialValue?.boolValue === 'boolean'
          ? def.initialValue.boolValue
          : false;
    } else if (crystalType === 'text') {
      defaultValue = def.initialValue?.textValue?.characters ?? '';
    } else {
      defaultValue = resolveSwap(def.initialValue?.guidValue) ?? '';
    }

    const crystalDef: ComponentPropertyDef = {
      id,
      name,
      type: crystalType,
      defaultValue,
    };
    if (
      crystalType === 'instanceSwap' &&
      def.preferredValues?.stringValues?.length
    ) {
      const resolved: string[] = [];
      for (const externalId of def.preferredValues.stringValues) {
        const setId = resolvePreferredSwap(externalId);
        if (!setId) {
          push(
            'Component property',
            `preferred instance-swap target "${externalId}" could not be resolved and was dropped`,
            nodeId,
          );
          continue;
        }
        if (!resolved.includes(setId)) resolved.push(setId);
      }
      if (resolved.length > 0) crystalDef.preferredValues = resolved;
    }
    out.push(crystalDef);
  }
  return out;
}

/**
 * Map a child's `componentPropRefs` (each `{ defID, componentPropNodeField }`)
 * onto crystal `componentPropertyRefs` (`visible` / `characters` / `mainComponent`
 * each a def id). Returns `null` when nothing maps. `INHERIT_FILL_STYLE_ID` and
 * unknown fields warn + drop.
 */
export function mapComponentPropRefs(
  refs: FigmaComponentPropRef[] | undefined,
  push: PushWarning,
  nodeId: string,
): ComponentPropertyRefsComponent | null {
  if (!refs?.length) return null;
  const out: ComponentPropertyRefsComponent = {};
  for (const ref of refs) {
    if (ref.isDeleted) continue;
    const field = FIELD_MAP[ref.componentPropNodeField ?? ''];
    if (!field) {
      push(
        'Component property',
        `a layer property binding (${ref.componentPropNodeField ?? 'unknown'}) isn't supported and was dropped`,
        nodeId,
      );
      continue;
    }
    const defId = componentPropDefId(ref.defID);
    if (!defId) continue;
    out[field] = defId;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Resolve a swap-target GUID → engine componentSet id via the guid map. A guid
 *  pointing at a variant/component resolves to its enclosing set; a guid already
 *  pointing at a set resolves to that set. */
function makeSwapResolver(
  guidMap: Map<string, string>,
  byId: Map<string, BaseNode>,
): SwapResolver {
  return (guid) => {
    const key = guidKey(guid);
    if (!key) return null;
    const engineId = guidMap.get(key);
    if (!engineId) return null;
    const target = byId.get(engineId);
    if (!target) return null;
    const found = findEnclosingComponentSet(target, (n) =>
      n.parentId ? (byId.get(n.parentId) ?? null) : null,
    );
    return found ? found.set.id : null;
  };
}

/** Resolve Figma's external preferred-value key to the engine component-set id.
 * Official plugin data uses component/component-set asset keys; older internal
 * archives may instead carry a GUID string, so both domains are accepted. */
function makePreferredSwapResolver(
  guidMap: Map<string, string>,
  byId: Map<string, BaseNode>,
  ncMap: Map<string, FigmaNodeChange>,
): PreferredSwapResolver {
  const externalToEngine = new Map<string, string>();
  for (const [engineId, nc] of ncMap) {
    if (typeof nc.componentKey === 'string')
      externalToEngine.set(nc.componentKey, engineId);
    if (typeof nc.key === 'string') externalToEngine.set(nc.key, engineId);
  }
  return (externalId) => {
    const engineId = byId.has(externalId)
      ? externalId
      : (guidMap.get(externalId) ?? externalToEngine.get(externalId));
    if (!engineId) return null;
    const target = byId.get(engineId);
    if (!target) return null;
    return (
      findEnclosingComponentSet(target, (n) =>
        n.parentId ? (byId.get(n.parentId) ?? null) : null,
      )?.set.id ?? null
    );
  };
}

/**
 * Pass: map every child's `componentPropRefs` onto `componentPropertyRefs`.
 * No guid resolution needed (a ref is `defID` + a field), so this is independent
 * of the other passes.
 */
export function applyComponentPropertyRefs(
  nodes: BaseNode[],
  ncMap: Map<string, FigmaNodeChange>,
  push: PushWarning,
): void {
  for (const node of nodes) {
    const refs = mapComponentPropRefs(
      ncMap.get(node.id)?.componentPropRefs,
      push,
      node.id,
    );
    if (refs) node.components.componentPropertyRefs = refs;
  }
}

/**
 * Pass: attach each componentSet's typed BOOL/TEXT/INSTANCE_SWAP definitions.
 * Variant axes live in the explicit `componentSet.variantAxes` domain model.
 * Typed defs live on the SET's nc for a real set, or on the wrapped
 * component's nc for a synthetic set (a standalone COMPONENT wrapped by
 * `wrapVariantInComponentSet`).
 */
export function applyComponentPropertyDefs(
  nodes: BaseNode[],
  ncMap: Map<string, FigmaNodeChange>,
  guidMap: Map<string, string>,
  push: PushWarning,
): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const resolveSwap = makeSwapResolver(guidMap, byId);
  const resolvePreferredSwap = makePreferredSwapResolver(guidMap, byId, ncMap);
  const getChildren = (parentId: string): BaseNode[] =>
    nodes.filter((n) => n.parentId === parentId);

  for (const set of nodes) {
    if (!hasComponent(set, 'componentSet')) continue;

    const variants = getVariantsOf(set.id, getChildren);

    // Typed defs: the set's own nc (real set), else the wrapped variant's nc
    // (synthetic set for a standalone component).
    let typedSource = ncMap.get(set.id);
    if (!typedSource?.componentPropDefs?.length) {
      typedSource = variants
        .map((v) => ncMap.get(v.id))
        .find((nc): nc is FigmaNodeChange => !!nc?.componentPropDefs?.length);
    }
    const typed = convertComponentPropDefs(
      typedSource?.componentPropDefs,
      resolveSwap,
      resolvePreferredSwap,
      push,
      set.id,
    );

    if (typed.length > 0) {
      set.components.componentPropertyDefs = { definitions: typed };
    }
  }
}

/**
 * Pass: map every node's `componentPropAssignments` (an instance's per-property
 * values) onto `componentProperties.values` (`def id → value`). Instance-swap
 * values resolve their target guid to a componentSet id; an unresolved swap
 * warns + drops that value.
 *
 * Attached to any node carrying assignments, not only surviving `instance`
 * nodes: imported instances are usually FLATTENED to editable content (no
 * `instance` marker), and this keeps the authored values as data the renderer
 * rework (Layer B) will later consume.
 */
export function applyComponentPropertyAssignments(
  nodes: BaseNode[],
  ncMap: Map<string, FigmaNodeChange>,
  guidMap: Map<string, string>,
  push: PushWarning,
): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const resolveSwap = makeSwapResolver(guidMap, byId);

  for (const node of nodes) {
    const assignments: FigmaComponentPropAssignment[] | undefined = ncMap.get(
      node.id,
    )?.componentPropAssignments;
    if (!assignments?.length) continue;

    const values: Record<string, string | boolean> = {};
    for (const assignment of assignments) {
      const id = componentPropDefId(assignment.defID);
      if (!id) continue;
      if (assignment.varValue?.dataType === 'SLOT_CONTENT_ID') {
        push(
          'Component property',
          `the content of a slot in "${node.name}" was dropped; the component's own content is shown instead`,
          node.id,
        );
        continue;
      }
      // An unresolved swap is the only case `extractPropValue` returns null for a
      // populated value (a swap guid that maps to no set): warn on exactly that.
      const isSwap = assignment.value?.guidValue != null;
      const value = extractPropValue(assignment.value, resolveSwap);
      if (value === null) {
        if (isSwap) {
          push(
            'Component property',
            `an instance's component-swap value couldn't be resolved to a component and was dropped`,
            node.id,
          );
        }
        continue;
      }
      values[id] = value;
    }

    if (Object.keys(values).length > 0) {
      node.components.componentProperties = { values };
    }
  }
}
