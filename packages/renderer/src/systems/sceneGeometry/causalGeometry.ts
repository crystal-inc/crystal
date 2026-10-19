import type { TransformComponent } from '@repo/engine/nodes';
import { createCacheScope } from '@repo/shared';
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

interface InputRevision {
  readonly nodeId: string;
  readonly key: string;
  readonly quantity: GeometryQuantity;
  permit: (() => boolean) | null;
  readonly completed: Map<string, object | undefined>;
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
    if (cause !== UNATTRIBUTED && !cause.completed.has(key)) return true;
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

function quantities(key: string): readonly GeometryQuantity[] {
  if (key === 'transform:width')
    return ['allocated-inline', 'reservation-inline'];
  if (key === 'transform:height')
    return ['allocated-block', 'reservation-block'];
  if (key === 'transform:x') return ['position-inline'];
  if (key === 'transform:y') return ['position-block'];
  if (key === 'transform:basis')
    return [
      'reservation-inline',
      'reservation-block',
      'position-inline',
      'position-block',
    ];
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
  if (key === 'stroke' || key === 'strokes')
    return ['reservation-inline', 'reservation-block'];
  return [];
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
  private readonly nodes = this.cacheScope.map<
    string,
    Map<string, InputRevision>
  >();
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
        input.completed.size === 0,
    );
    if (pendingMeasurement) {
      // A fresh semantic request may consume the current resource, including
      // one that previously only rendered privately. Retire only its synthetic
      // resource cause; real received semantic contributors remain unowned.
      this.nodes.get(nodeId)?.delete('baseline-resource\0baseline');
      return;
    }
    if (previous === version) return;
    this.add(nodeId, 'baseline-resource', ['baseline'], null, false);
  }
  private add(
    nodeId: string,
    key: string,
    kinds: readonly GeometryQuantity[],
    permit: (() => boolean) | null,
    partial: boolean,
  ): void {
    let inputs = this.nodes.get(nodeId);
    if (!inputs) {
      inputs = new Map();
      this.nodes.set(nodeId, inputs);
    }
    for (const quantity of kinds) {
      const inputKey = `${key}\0${quantity}`;
      const previous = inputs.get(inputKey);
      const permits = [
        ...new Set([
          ...(partial && previous ? (previous.permits ?? []) : []),
          ...(permit ? [permit] : []),
        ]),
      ];
      const mixed = partial && previous?.permit === null;
      const admitted = permit !== null && !mixed && permits.length <= 16;
      inputs.set(inputKey, {
        nodeId,
        key,
        quantity,
        permit: admitted ? () => permits.every((check) => check()) : null,
        permits: admitted ? permits : [],
        completed: new Map(),
      });
    }
  }
  record(
    graph: Pick<SceneGraphLike, 'getNode'>,
    facts: readonly SceneGraphWriteFact[],
    permit: (() => boolean) | null,
  ): void {
    const changed = new Set<string>();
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
              [
                'allocated-inline',
                'allocated-block',
                'position-inline',
                'position-block',
              ],
              permit,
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
          permit,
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
  }

  causes(ref: GeometryQuantityRef): readonly InputRevision[] {
    return [...(this.nodes.get(ref.nodeId)?.values() ?? [])].filter(
      (input) => input.quantity === ref.quantity,
    );
  }
  settle(
    causes: ReadonlySet<InputRevision>,
    retained: ReadonlySet<InputRevision>,
  ): void {
    for (const input of causes) {
      if (retained.has(input)) continue;
      const inputs = this.nodes.get(input.nodeId);
      const key = `${input.key}\0${input.quantity}`;
      if (inputs?.get(key) === input) inputs.delete(key);
      if (inputs?.size === 0) this.nodes.delete(input.nodeId);
    }
  }
  acknowledge(nodeId: string, field: GeometryTransformField): void {
    const inputs = this.nodes.get(nodeId);
    if (!inputs) return;
    const relevant = quantities(`transform:${field}`);
    for (const [key, input] of inputs)
      if (input.permit === null && relevant.includes(input.quantity))
        inputs.delete(key);
    if (inputs.size === 0) this.nodes.delete(nodeId);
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
          cause.completed.has(key) &&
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
          if (cause.completed.has(key)) continue;
          // Fan-out completion is bounded per pending input. Overflow revokes
          // publication while private effective projection remains available.
          if (cause.completed.size < 16)
            cause.completed.set(key, this.resources.get(key));
          else {
            cause.permit = null;
            cause.completed.clear();
          }
        }
      }
    }
    this.ledger.settle(this.evaluated, retained);
  }
}
