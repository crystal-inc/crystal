import { hasComponent } from '../guards';
import type { BaseNode, ComponentPropertyDef } from '../types';
import {
  componentNodeAddressKey,
  type ComponentNodeAddress,
  type PageComponentSources,
} from '../../scene/ComponentIndexReader';
import type { ValidatorContext } from './types';

/** Whether the inserted subtree renders any set that would contain it. */
export function wouldCreateComponentCycle({
  parent,
  child,
  hasChildNodes,
  getAncestors,
  getDescendants,
  getComponentSources,
}: ValidatorContext<'instance'>): boolean {
  // An ordinary new layer has no references to inspect, and moving a whole
  // subtree outside component definitions cannot close a component cycle.
  const mayHaveDescendants = !!getDescendants && hasChildNodes?.() !== false;
  if (!hasComponent(child, 'instance') && !mayHaveDescendants) return false;
  const enclosingSets = [parent, ...(getAncestors?.() ?? [])].filter((node) =>
    hasComponent(node, 'componentSet'),
  );
  if (!enclosingSets.length) return false;

  const sources = getComponentSources?.() ?? null;
  const pageId = sources?.pageId ?? '';
  const onPage = (nodeId: string) => ({ pageId, nodeId });
  const definitions = swapDefinitions(enclosingSets);
  const nodes = mayHaveDescendants
    ? [child, ...getDescendants(child.id)]
    : [child];
  return rendersComponentSet(
    nodes.flatMap((node) => renderedSetIds(node, definitions).map(onPage)),
    enclosingSets.map(({ id }) => onPage(id)),
    sources
      ? (reference) => {
          const source = sources.resolveComponentSet(reference);
          return source && openSource(source);
        }
      : (reference) => ({
          address: reference,
          set: undefined,
          content: getDescendants?.(reference.nodeId) ?? [],
        }),
  );
}

/**
 * Whether a slot inside `enclosing` that starts showing `source` would show one
 * of them inside itself: the same rule, for a change of what a slot shows (a
 * swap, a swap property's value or default, a binding) instead of a placement.
 */
export function componentSourceWouldCreateCycle({
  enclosing,
  source,
  resolveComponentSet,
}: {
  readonly enclosing: readonly ComponentNodeAddress[];
  readonly source: ComponentNodeAddress;
  readonly resolveComponentSet: PageComponentSources['resolveComponentSet'];
}): boolean {
  if (!enclosing.length) return false;
  return rendersComponentSet([source], enclosing, (reference) => {
    const resolved = resolveComponentSet(reference);
    return resolved && openSource(resolved);
  });
}

/** Whether the swaps `node` itself carries show a component inside itself. */
export function carriesComponentCycle(
  { pageId, resolveComponentSet }: PageComponentSources,
  node: BaseNode,
): boolean {
  const { instance, componentSet } = node.components;
  const shown = instance
    ? resolveComponentSet({ pageId, nodeId: instance.componentSetId })?.address
    : componentSet && { pageId, nodeId: node.id };
  if (!shown) return false;
  const swapped = instance
    ? swappedInSetIds(node)
    : swapDefinitions([node]).flatMap(({ defaultValue }) =>
        typeof defaultValue === 'string' ? [defaultValue] : [],
      );
  return swapped.some((nodeId) =>
    componentSourceWouldCreateCycle({
      enclosing: [shown],
      source: { pageId: shown.pageId, nodeId },
      resolveComponentSet,
    }),
  );
}

interface OpenedSource {
  readonly address: ComponentNodeAddress;
  readonly set: BaseNode | undefined;
  readonly content: readonly BaseNode[];
}

function openSource({
  address,
  node,
  scene,
}: NonNullable<
  ReturnType<PageComponentSources['resolveComponentSet']>
>): OpenedSource {
  return {
    address,
    set: node,
    get content() {
      return scene.getDescendants(address.nodeId);
    },
  };
}

/** Whether any of `sources`, through whatever its own content shows, is one of `targets`. */
function rendersComponentSet(
  sources: readonly ComponentNodeAddress[],
  targets: readonly ComponentNodeAddress[],
  open: (reference: ComponentNodeAddress) => OpenedSource | undefined,
): boolean {
  const targetKeys = new Set(targets.map(componentNodeAddressKey));
  const pending: ComponentNodeAddress[] = [];
  const queued = new Set<string>();
  const queue = (reference: ComponentNodeAddress) => {
    const key = componentNodeAddressKey(reference);
    if (queued.has(key)) return;
    queued.add(key);
    pending.push(reference);
  };
  sources.forEach(queue);

  const visited = new Set<string>();
  // Nearest first: what a source shows directly is the usual answer.
  for (let index = 0; index < pending.length; index++) {
    const source = open(pending[index]!);
    if (!source) continue;
    const { address, set } = source;
    const key = componentNodeAddressKey(address);
    if (targetKeys.has(key)) return true;
    if (visited.has(key)) continue;
    visited.add(key);
    const definitions = swapDefinitions(set ? [set] : []);
    for (const node of source.content)
      for (const nodeId of renderedSetIds(node, definitions))
        queue({ pageId: address.pageId, nodeId });
  }
  return false;
}

function swapDefinitions(
  sets: readonly BaseNode[],
): readonly ComponentPropertyDef[] {
  return sets.flatMap(
    ({ components }) =>
      components.componentPropertyDefs?.definitions.filter(
        ({ type }) => type === 'instanceSwap',
      ) ?? [],
  );
}

/** The sets an instance can show: its own, those it swaps in, and the default
 * of the swap property it is bound to among `definitions`. */
function renderedSetIds(
  node: BaseNode,
  definitions: readonly ComponentPropertyDef[],
): readonly string[] {
  const { instance, componentPropertyRefs } = node.components;
  if (!instance) return [];
  const ids = [instance.componentSetId, ...swappedInSetIds(node)];
  const bound = componentPropertyRefs?.mainComponent;
  const fallback =
    bound && definitions.find(({ id }) => id === bound)?.defaultValue;
  if (typeof fallback === 'string') ids.push(fallback);
  return ids;
}

/** Set ids an instance puts into its slots: property values, slot source
 * overrides. A text value stays in: it names no set, so nothing follows it. */
function swappedInSetIds({ components }: BaseNode): readonly string[] {
  const ids: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === 'string') ids.push(value);
  };
  Object.values(components.componentProperties?.values ?? {}).forEach(add);
  for (const { property, value } of components.instanceOverrides?.properties ??
    []) {
    if (value.kind !== 'value' || property.kind !== 'component-field') continue;
    if (
      property.component === 'componentProperties' ||
      (property.component === 'instance' &&
        property.path[0] === 'componentSetId')
    )
      add(value.value);
  }
  return ids;
}
