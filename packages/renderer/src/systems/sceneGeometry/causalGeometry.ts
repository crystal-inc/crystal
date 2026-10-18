import { createCacheScope } from '@repo/shared';
import type { TransformComponent } from '@repo/engine/nodes';
import { resolveCurrentLayoutBox } from '@repo/engine/layout';
import type { SceneGraphLike, SceneGraphWriteFact } from '@repo/engine/scene';
import type { GeometryQuantity, GeometryQuantityRef } from './dependencyGraph';
import type {
  GeometryOutputScope,
  GeometryOutputTracking,
  GeometryTransformField,
} from './types';

type TransformFactNode = {
  readonly id: string;
  readonly components: { readonly transform: Readonly<TransformComponent> };
};

/** Classify the actual canonical result, after the engine's write normalization. */
export function canonicalTransformWriteFact(
  before: TransformFactNode,
  after: TransformFactNode | undefined,
): SceneGraphWriteFact | null {
  if (!after) return null;
  const keys = Object.entries(after.components.transform).flatMap(
    ([field, value]) =>
      Object.is(
        value,
        before.components.transform[field as keyof TransformComponent],
      )
        ? []
        : [
            {
              key: `transform:${['rotation', 'skew', 'flipHorizontal', 'flipVertical'].includes(field) ? 'basis' : field}`,
              action: 'update' as const,
            },
          ],
  );
  return keys.length
    ? { kind: 'map', nodeId: before.id, path: [], keys }
    : null;
}

interface InputAdmission {
  readonly permit: (() => boolean) | null;
  readonly permits: readonly (() => boolean)[];
}
const UNOWNED_INPUT: InputAdmission = { permit: null, permits: [] };

/** One evaluation wrapper per incoming batch; authority is still checked live. */
function inputAdmission(permit: (() => boolean) | null): InputAdmission {
  return permit ? { permit: () => permit(), permits: [permit] } : UNOWNED_INPUT;
}

/** The closed quantity vocabulary fits one bit mask. Admission stays live;
 * materialized revisions retain independent completion and revocation state. */
interface InputGroup {
  readonly key: string;
  quantities: readonly GeometryQuantity[];
  readonly order: number;
  orders?: number[];
  admission: InputAdmission;
  overrides?: (InputAdmission | undefined)[];
  active: number;
  revisions?: (InputRevision | undefined)[];
}
function groupAdmission(group: InputGroup, index: number): InputAdmission {
  return group.overrides?.[index] ?? group.admission;
}
function groupOrder(group: InputGroup, index: number): number {
  return group.orders?.[index] ?? group.order + index;
}
/** Retire only this quantity, releasing its private source references. Rebase
 * an unused common admission so another retained quantity cannot hold it alive. */
function removeGroupQuantity(group: InputGroup, index: number): void {
  group.active &= ~(1 << index);
  if (group.revisions) group.revisions[index] = undefined;
  if (group.overrides) group.overrides[index] = undefined;
  if (!group.active) return;
  if (group.overrides) {
    let baseUsed = false;
    let first: InputAdmission | undefined;
    for (let i = 0; i < group.quantities.length; i++)
      if (group.active & (1 << i)) {
        first ??= groupAdmission(group, i);
        if (group.overrides[i] === undefined) baseUsed = true;
      }
    if (!baseUsed && first) {
      group.admission = first;
      for (let i = 0; i < group.overrides.length; i++)
        if (group.overrides[i] === first) group.overrides[i] = undefined;
    }
    if (group.overrides.every((value) => value === undefined))
      group.overrides = undefined;
  }
  if (group.revisions?.every((value) => value === undefined))
    group.revisions = undefined;
}
interface NodeInputs {
  readonly groups: InputGroup[];
  nextOrder: number;
}

function mergeAdmission(
  previous: InputAdmission,
  next: InputAdmission,
): InputAdmission {
  if (previous.permit === null || next.permit === null) return UNOWNED_INPUT;
  if (previous.permits.includes(next.permits[0]!)) return previous;
  const combined = [...previous.permits, ...next.permits];
  return combined.length <= 16
    ? { permit: () => combined.every((check) => check()), permits: combined }
    : UNOWNED_INPUT;
}

interface InputRevision {
  readonly nodeId: string;
  readonly key: string;
  readonly quantity: GeometryQuantity;
  permit: (() => boolean) | null;
  completed?: Map<string, object | undefined>;
  readonly permits?: readonly (() => boolean)[];
}

const UNATTRIBUTED: InputRevision = {
  nodeId: '',
  key: 'unknown',
  quantity: 'final-transform',
  permit: null,
  completed: new Map(),
};
const MAX_CONTRIBUTORS = 256;

function hasFreshInput(
  causes: ReadonlySet<InputRevision>,
  key: string,
): boolean {
  for (const cause of causes)
    if (cause !== UNATTRIBUTED && !cause.completed?.has(key)) return true;
  return false;
}

const INTRINSIC: readonly GeometryQuantity[] = [
  'intrinsic-inline',
  'intrinsic-block',
  'baseline',
];
const ALL: readonly GeometryQuantity[] = [
  ...INTRINSIC,
  'allocated-inline',
  'allocated-block',
  'position-inline',
  'position-block',
  'reservation-inline',
  'reservation-block',
  'final-transform',
];
// Geometry-bearing marks and paragraph/list attributes consumed by flattenTextDoc.
// Paint/decorations and schema-only listSpacing do not change measured extents.
const TEXT_GEOMETRY_KEYS = new Set([
  'fontSize',
  'fontFamily',
  'fontWeight',
  'fontStyle',
  'lineHeight',
  'letterSpacing',
  'textCase',
  'paragraphIndent',
  'listStyle',
  'bulletStyle',
  'paragraphSpacing',
  'textAlign',
]);

const MEMBERSHIP_INPUTS = [
  'allocated-inline',
  'allocated-block',
  'position-inline',
  'position-block',
] as const;
const BASELINE_INPUTS = ['baseline'] as const;
const WIDTH_INPUTS = ['allocated-inline', 'reservation-inline'] as const;
const HEIGHT_INPUTS = ['allocated-block', 'reservation-block'] as const;
const X_INPUTS = ['position-inline'] as const;
const Y_INPUTS = ['position-block'] as const;
const BASIS_INPUTS = [
  'reservation-inline',
  'reservation-block',
  'position-inline',
  'position-block',
] as const;
const STROKE_INPUTS = ['reservation-inline', 'reservation-block'] as const;
const NO_INPUTS = [] as const;
function quantities(key: string): readonly GeometryQuantity[] {
  if (key === 'transform:width') return WIDTH_INPUTS;
  if (key === 'transform:height') return HEIGHT_INPUTS;
  if (key === 'transform:x') return X_INPUTS;
  if (key === 'transform:y') return Y_INPUTS;
  if (key === 'transform:basis') return BASIS_INPUTS;
  if (
    (key.startsWith('text:mark:') &&
      TEXT_GEOMETRY_KEYS.has(key.slice('text:mark:'.length))) ||
    [
      'text:content',
      'text:doc',
      'text:autoResize',
      'text:verticalAlign',
      'text:textTruncation',
      'text:maxLines',
      'text:leadingTrim',
      'text:hangingPunctuation',
      'text:hangingList',
    ].includes(key)
  )
    return INTRINSIC;
  if (
    key === 'appearance:visible' ||
    key === 'children:flexLayout' ||
    key === 'layoutChild' ||
    [
      'constraints:present',
      'constraints:horizontal',
      'constraints:vertical',
    ].includes(key) ||
    key === 'sys:parentId' ||
    key === 'sys:index' ||
    key === 'node'
  )
    return ALL;
  if (key === 'stroke' || key === 'strokes') return STROKE_INPUTS;
  return NO_INPUTS;
}

function normalizedKeys(fact: SceneGraphWriteFact): readonly string[] {
  if (fact.kind === 'node') return ['node'];
  if (fact.kind === 'sequence') {
    if (fact.path[0] === 'strokes') return ['stroke'];
    if (fact.path[0] !== 'text:doc') return [];
    if (fact.inserted || fact.deleted) return ['text:content'];
    return fact.formatKeys
      .filter((key) => TEXT_GEOMETRY_KEYS.has(key))
      .map((key) => `text:mark:${key}`);
  }
  if (fact.path[0] === 'text:doc') {
    return fact.keys
      .filter(({ key }) => TEXT_GEOMETRY_KEYS.has(key))
      .map(({ key }) => `text:mark:${key}`);
  }
  if (fact.path.length > 0) return fact.path[0] === 'strokes' ? ['stroke'] : [];
  return fact.keys
    .map(({ key }) => key)
    .filter((key) => quantities(key).length > 0);
}

function refKey(ref: GeometryQuantityRef): string {
  return `${ref.nodeId}\0${ref.quantity}`;
}
export function outputKey(nodeId: string, field: string): string {
  return `${nodeId}\0${field}`;
}
export function fieldQuantity(field: GeometryTransformField): GeometryQuantity {
  return field === 'width'
    ? 'allocated-inline'
    : field === 'height'
      ? 'allocated-block'
      : field === 'x'
        ? 'position-inline'
        : 'position-block';
}

/** Pending work, owned by one graph binding. Finite normalized keys/quantities per
 * live node; replacements supersede, removal/rebind/destroy release. No sources
 * or Yjs objects survive the synchronous observer. */
export class GeometryInputLedger {
  private readonly cacheScope = createCacheScope();
  // One pending group per normalized key. Create quantity identities only when
  // a consumer reads them; untouched geometry keeps no per-quantity objects.
  // Groups and any materialized revisions share this binding's cleanup scope.
  private readonly nodes = this.cacheScope.map<string, NodeInputs>();
  // Binding-owned current snapshots, at most one per live node. Bind seeds once;
  // causal changes refresh/prune only touched IDs; clear/dispose release all.
  // Never retain old Yjs content or transaction history.
  private readonly parents = this.cacheScope.map<string, string | null>();
  private readonly insets = this.cacheScope.map<string, string>();
  private readonly baselineResources = this.cacheScope.map<string, object>();
  bind(graph: Pick<SceneGraphLike, 'getAllNodes'>): void {
    this.clear();
    for (const [id, node] of graph.getAllNodes()) {
      this.parents.set(id, node.parentId);
      this.insets.set(
        id,
        JSON.stringify(resolveCurrentLayoutBox(node)?.layoutStroke ?? null),
      );
    }
  }
  baselineResource(nodeId: string, version: object): void {
    const previous = this.baselineResources.get(nodeId);
    this.baselineResources.set(nodeId, version);
    const inputs = this.causes({ nodeId, quantity: 'baseline' });
    // Only an actual pending text measurement may own the current answer.
    // Visibility, parenting and participation also carry baseline quantities,
    // but do not authorize first availability or a new resource generation.
    const pendingMeasurement = inputs.some(
      (input) =>
        (input.key === 'node' ||
          input.key.startsWith('text:mark:') ||
          [
            'text:content',
            'text:doc',
            'text:autoResize',
            'text:verticalAlign',
            'text:textTruncation',
            'text:maxLines',
          ].includes(input.key)) &&
        input.permit?.() === true &&
        (input.completed?.size ?? 0) === 0,
    );
    if (pendingMeasurement) {
      // A fresh semantic request may consume the current resource, including
      // one that previously only rendered privately. Retire only its synthetic
      // resource cause; real received semantic contributors remain unowned.
      const inputs = this.nodes.get(nodeId);
      const index =
        inputs?.groups.findIndex(
          (group) => group.key === 'baseline-resource',
        ) ?? -1;
      if (index >= 0) inputs!.groups.splice(index, 1);
      return;
    }
    if (previous === version) return;
    this.add(
      nodeId,
      'baseline-resource',
      BASELINE_INPUTS,
      UNOWNED_INPUT,
      false,
    );
  }
  private add(
    nodeId: string,
    key: string,
    kinds: readonly GeometryQuantity[],
    admission: InputAdmission,
    partial: boolean,
  ): void {
    let inputs = this.nodes.get(nodeId);
    if (!inputs) {
      inputs = { groups: [], nextOrder: 0 };
      this.nodes.set(nodeId, inputs);
    }
    if (kinds.length === 0) return;
    let group = inputs.groups.find((input) => input.key === key);
    if (!group) {
      group = {
        key,
        quantities: kinds,
        order: inputs.nextOrder,
        admission,
        active: (1 << kinds.length) - 1,
      };
      inputs.nextOrder += kinds.length;
      inputs.groups.push(group);
      return;
    }
    // Pending groups may change in place. Previously returned revisions never
    // do: replacing their slots preserves stale-collector identity checks.
    if (
      kinds === group.quantities &&
      group.active === (1 << kinds.length) - 1
    ) {
      if (!partial) {
        group.admission = admission;
        group.overrides = undefined;
        group.revisions = undefined;
        return;
      }
      if (!group.revisions && !group.overrides) {
        group.admission = mergeAdmission(group.admission, admission);
        return;
      }
    }
    for (const quantity of kinds) {
      let index = group.quantities.indexOf(quantity);
      if (index < 0) {
        index = group.quantities.length;
        group.quantities = [...group.quantities, quantity];
      }
      const bit = 1 << index;
      let next = admission;
      if (partial && group.active & bit) {
        const previous = group.revisions?.[index];
        const old = previous
          ? { permit: previous.permit, permits: previous.permits ?? [] }
          : groupAdmission(group, index);
        next = mergeAdmission(old, admission);
      }
      if (next !== group.admission) (group.overrides ??= [])[index] = next;
      else if (group.overrides) group.overrides[index] = undefined;
      if (!(group.active & bit)) {
        const firstOrder = group.order;
        const orders = (group.orders ??= group.quantities.map(
          (_, i) => firstOrder + i,
        ));
        orders[index] = inputs.nextOrder++;
      }
      group.active |= bit;
      if (group.revisions) group.revisions[index] = undefined;
    }
  }
  record(
    graph: Pick<SceneGraphLike, 'getNode'>,
    facts: readonly SceneGraphWriteFact[],
    permit: (() => boolean) | null,
  ): boolean {
    const admission = inputAdmission(permit);
    const changed = new Set<string>();
    let hasContainerExtentWrite = false;
    for (const fact of facts) {
      const node = graph.getNode(fact.nodeId);
      const keys = normalizedKeys(fact);
      if (
        keys.some((key) =>
          [
            'node',
            'sys:parentId',
            'sys:index',
            'appearance:visible',
            'layoutChild',
          ].includes(key),
        )
      ) {
        for (const parentId of new Set([
          this.parents.get(fact.nodeId),
          node?.parentId,
        ])) {
          if (parentId && graph.getNode(parentId))
            this.add(
              parentId,
              'membership',
              MEMBERSHIP_INPUTS,
              admission,
              true,
            );
        }
      }
      changed.add(fact.nodeId);
      if (!node || (fact.kind === 'node' && fact.action === 'delete')) {
        this.nodes.delete(fact.nodeId);
        this.baselineResources.delete(fact.nodeId);
        continue;
      }
      if (fact.kind === 'node') this.nodes.delete(fact.nodeId);
      for (const key of keys) {
        if (key === 'transform:width' || key === 'transform:height')
          hasContainerExtentWrite = true;
        if (
          (key === 'stroke' || key === 'strokes') &&
          this.insets.get(fact.nodeId) ===
            JSON.stringify(resolveCurrentLayoutBox(node)?.layoutStroke ?? null)
        )
          continue;
        this.add(
          fact.nodeId,
          key === 'strokes' ? 'stroke' : key,
          quantities(key),
          admission,
          fact.kind === 'sequence' ||
            (fact.kind === 'map' && fact.path.length > 0),
        );
      }
    }
    for (const id of changed) {
      const node = graph.getNode(id);
      if (node) {
        this.parents.set(id, node.parentId);
        this.insets.set(
          id,
          JSON.stringify(resolveCurrentLayoutBox(node)?.layoutStroke ?? null),
        );
      } else {
        this.parents.delete(id);
        this.insets.delete(id);
      }
    }
    return hasContainerExtentWrite;
  }

  causes(ref: GeometryQuantityRef): readonly InputRevision[] {
    const pending = this.nodes.get(ref.nodeId);
    if (!pending) return [];
    const inputs: InputRevision[] = [];
    let lastOrder = -1;
    let ordered = true;
    for (const group of pending.groups) {
      const index = group.quantities.indexOf(ref.quantity);
      if (index < 0 || !(group.active & (1 << index))) continue;
      const revisions = (group.revisions ??= []);
      const admission = groupAdmission(group, index);
      const input = (revisions[index] ??= {
        nodeId: ref.nodeId,
        key: group.key,
        quantity: ref.quantity,
        permit: admission.permit,
        permits: admission.permits,
      });
      const order = groupOrder(group, index);
      if (order < lastOrder) ordered = false;
      lastOrder = order;
      inputs.push(input);
    }
    if (!ordered) {
      const orderOf = (input: InputRevision) => {
        const group = pending.groups.find((group) => group.key === input.key)!;
        return groupOrder(group, group.quantities.indexOf(input.quantity));
      };
      inputs.sort((a, b) => orderOf(a) - orderOf(b));
    }
    return inputs;
  }
  settle(
    causes: ReadonlySet<InputRevision>,
    retained: ReadonlySet<InputRevision>,
  ): void {
    for (const input of causes) {
      if (retained.has(input)) continue;
      const inputs = this.nodes.get(input.nodeId);
      const groupIndex =
        inputs?.groups.findIndex((group) => group.key === input.key) ?? -1;
      if (groupIndex < 0) continue;
      const group = inputs!.groups[groupIndex]!;
      const index = group.quantities.indexOf(input.quantity);
      if (index < 0 || group.revisions?.[index] !== input) continue;
      removeGroupQuantity(group, index);
      if (group.active === 0) inputs!.groups.splice(groupIndex, 1);
      if (inputs!.groups.length === 0) this.nodes.delete(input.nodeId);
    }
  }
  acknowledge(nodeId: string, field: GeometryTransformField): void {
    const inputs = this.nodes.get(nodeId);
    if (!inputs) return;
    const relevant = quantities(`transform:${field}`);
    for (
      let groupIndex = inputs.groups.length - 1;
      groupIndex >= 0;
      groupIndex--
    ) {
      const group = inputs.groups[groupIndex]!;
      for (const quantity of relevant) {
        const index = group.quantities.indexOf(quantity);
        if (index < 0 || !(group.active & (1 << index))) continue;
        const revision = group.revisions?.[index];
        const permit = revision
          ? revision.permit
          : groupAdmission(group, index).permit;
        if (permit !== null) continue;
        removeGroupQuantity(group, index);
      }
      if (group.active === 0) inputs.groups.splice(groupIndex, 1);
    }
    if (inputs.groups.length === 0) this.nodes.delete(nodeId);
  }
  clear(): void {
    this.cacheScope.clear();
  }
  dispose(): void {
    this.cacheScope.dispose();
  }
}

/** Call-local provenance propagation follows actual stage reads and output fields,
 * never the scheduler's affected-node closure. */
export class GeometryOutputCollector implements GeometryOutputTracking {
  private readonly fields = new Map<string, ReadonlySet<InputRevision>>();
  private readonly produced = new Map<string, ReadonlySet<InputRevision>>();
  private readonly evaluated = new Set<InputRevision>();
  private readonly resources = new Map<string, object | undefined>();
  private readonly deferred = new Set<string>();
  defer(nodeId: string): void {
    this.deferred.add(nodeId);
  }
  private inputsCache = new WeakMap<
    GeometryOutputScope['inputs'],
    ReadonlySet<InputRevision>
  >();
  private readonly permissionCache = new WeakMap<
    ReadonlySet<InputRevision>,
    boolean
  >();
  beginStage(): void {
    this.inputsCache = new WeakMap();
  }
  private readonly ledger: GeometryInputLedger;
  baselineResource(nodeId: string, version: object): void {
    this.ledger.baselineResource(nodeId, version);
  }
  private readonly graph: Pick<SceneGraphLike, 'getNode'> | undefined;
  private readonly unprovedInput: ((nodeId: string) => boolean) | undefined;
  constructor(
    ledger: GeometryInputLedger,
    graph?: Pick<SceneGraphLike, 'getNode'>,
    unprovedInput?: (nodeId: string) => boolean,
  ) {
    this.ledger = ledger;
    this.graph = graph;
    this.unprovedInput = unprovedInput;
  }
  report(scope: GeometryOutputScope): void {
    let causes = this.inputsCache.get(scope.inputs);
    if (!causes) {
      const collected = new Set<InputRevision>();
      for (const input of scope.inputs) {
        if (
          this.deferred.has(input.nodeId) ||
          this.unprovedInput?.(input.nodeId)
        )
          collected.add(UNATTRIBUTED);
        for (const cause of this.ledger.causes(input)) collected.add(cause);
        for (const cause of this.produced.get(refKey(input)) ?? [])
          collected.add(cause);
        if (collected.size > MAX_CONTRIBUTORS) {
          collected.clear();
          collected.add(UNATTRIBUTED);
          break;
        }
      }
      causes = collected;
      this.inputsCache.set(scope.inputs, causes);
      for (const cause of causes) this.evaluated.add(cause);
    }
    const key = outputKey(scope.nodeId, scope.field);
    this.resources.set(key, scope.resourceVersion);
    const resourceChanged =
      scope.resourceVersion !== undefined &&
      [...causes].some(
        (cause) =>
          cause.completed?.has(key) &&
          cause.completed.get(key) !== scope.resourceVersion,
      );
    if (
      resourceChanged ||
      (scope.value !== undefined &&
        scope.value !==
          this.graph?.getNode(scope.nodeId)?.components.transform[
            scope.field
          ] &&
        !hasFreshInput(causes, key))
    ) {
      causes = new Set([...causes, UNATTRIBUTED]);
    }
    this.fields.set(key, causes);
    this.produced.set(
      refKey({ nodeId: scope.nodeId, quantity: fieldQuantity(scope.field) }),
      causes,
    );
  }
  unknown(nodeId: string, field: GeometryTransformField): void {
    this.fields.delete(outputKey(nodeId, field));
    this.produced.set(
      refKey({ nodeId, quantity: fieldQuantity(field) }),
      new Set([UNATTRIBUTED]),
    );
  }
  evaluatedFields(): Iterable<string> {
    return this.fields.keys();
  }
  canPublish(nodeId: string, field: GeometryTransformField): boolean {
    const causes = this.fields.get(outputKey(nodeId, field));
    // Completion belongs to this output's semantic contributor state. A fresh
    // owned input may request a new result alongside retained completed inputs;
    // the same completed set alone can never authorize a resource-only change.
    if (!causes || !hasFreshInput(causes, outputKey(nodeId, field)))
      return false;
    let permitted = this.permissionCache.get(causes);
    if (permitted === undefined) {
      permitted = [...causes].every((cause) => cause.permit?.() === true);
      this.permissionCache.set(causes, permitted);
    }
    return permitted;
  }
  settle(
    privateFields: ReadonlySet<string>,
    deferredIds: ReadonlySet<string>,
  ): void {
    const retained = new Set<InputRevision>();
    const groups = new Set<ReadonlySet<InputRevision>>();
    for (const key of privateFields) {
      const causes = this.fields.get(key);
      if (causes) groups.add(causes);
    }
    for (const causes of groups)
      for (const cause of causes) retained.add(cause);
    for (const cause of this.evaluated)
      if (deferredIds.has(cause.nodeId) || this.deferred.has(cause.nodeId))
        retained.add(cause);
    for (const [key, causes] of this.fields) {
      if (privateFields.has(key)) continue;
      for (const cause of causes) {
        if (
          cause !== UNATTRIBUTED &&
          !deferredIds.has(cause.nodeId) &&
          !this.deferred.has(cause.nodeId)
        ) {
          // Keep the generation consumed by this semantic revision. Repeated
          // zero-diff evaluation must not absorb a newer unowned resource and
          // let a retained parent acquire it on the following frame.
          const completed = (cause.completed ??= new Map());
          if (completed.has(key)) continue;
          // Fan-out completion is bounded per pending input. Overflow revokes
          // publication while private effective projection remains available.
          if (completed.size < 16) completed.set(key, this.resources.get(key));
          else {
            cause.permit = null;
            completed.clear();
          }
        }
      }
    }
    this.ledger.settle(this.evaluated, retained);
  }
}
