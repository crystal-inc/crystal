import {
  isAutoFittingContainer,
  isTextLayoutFormat,
  type BaseNode,
  type TransformComponent,
} from '@repo/engine/nodes';
import { createCacheScope } from '@repo/shared';
import { resolveCurrentLayoutBox } from '@repo/engine/layout';
import type { SceneChangeFact, SceneGraphLike } from '@repo/engine/scene';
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
export function canonicalTransformWriteFacts(
  before: TransformFactNode,
  after: TransformFactNode | undefined,
): readonly SceneChangeFact[] {
  if (!after) return [];
  const fields = new Set<string>();
  for (const [field, value] of Object.entries(after.components.transform)) {
    if (
      Object.is(
        value,
        before.components.transform[field as keyof TransformComponent],
      )
    )
      continue;
    // Rotation, skew and both flips are stored as one basis value.
    fields.add(
      ['rotation', 'skew', 'flipHorizontal', 'flipVertical'].includes(field)
        ? 'basis'
        : field,
    );
  }
  return [...fields].map((field) => ({
    kind: 'field' as const,
    nodeId: before.id,
    component: 'transform' as const,
    field,
    replaced: true,
  }));
}

interface InputRevision {
  readonly nodeId: string;
  readonly key: string;
  readonly quantity: GeometryQuantity;
  permit: (() => boolean) | null;
  /**
   * Output fields this revision has already produced, with the resource each
   * was produced from. Absent until the first one: nearly every input on a
   * page is never evaluated, and an empty map each was most of the ledger.
   */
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
const NO_PERMITS: readonly (() => boolean)[] = [];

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

/*
 * Ledger input labels. One label per named property a fact reports; a later
 * input under the same label supersedes (or, for in-place edits, joins) the
 * pending one. Labels are this ledger's own names for the engine's semantic
 * facts, never storage keys.
 */
const TEXT_BODY = 'text.body';
const TEXT_CONTENT = 'text.content';
const TEXT_FORMAT = 'text.format.';
const PLACEMENT_PARENT = 'placement.parent';
const PLACEMENT_ORDER = 'placement.order';
const STROKES = 'strokes';
const NODE = 'node';
/** Inputs whose change can move a container's flow membership. */
const MEMBERSHIP_INPUTS = new Set([
  NODE,
  PLACEMENT_PARENT,
  PLACEMENT_ORDER,
  'appearance.visible',
  'layoutChild',
]);
/** Inputs that request a text measurement (and so may own a baseline answer). */
const TEXT_MEASUREMENT_INPUTS = new Set([
  NODE,
  TEXT_CONTENT,
  TEXT_BODY,
  'text.autoResize',
  'text.verticalAlign',
  'text.textTruncation',
  'text.maxLines',
]);
const TEXT_INTRINSIC_INPUTS = new Set([
  TEXT_CONTENT,
  TEXT_BODY,
  'text.autoResize',
  'text.verticalAlign',
  'text.textTruncation',
  'text.maxLines',
  'text.leadingTrim',
  'text.hangingPunctuation',
  'text.hangingList',
]);
const ALL_QUANTITY_INPUTS = new Set([
  NODE,
  PLACEMENT_PARENT,
  PLACEMENT_ORDER,
  'appearance.visible',
  'children.flexLayout',
  'layoutChild',
  'constraints.present',
  'constraints.horizontal',
  'constraints.vertical',
]);

const WIDTH_QUANTITIES: readonly GeometryQuantity[] = [
  'allocated-inline',
  'reservation-inline',
];
const HEIGHT_QUANTITIES: readonly GeometryQuantity[] = [
  'allocated-block',
  'reservation-block',
];
const X_QUANTITIES: readonly GeometryQuantity[] = ['position-inline'];
const Y_QUANTITIES: readonly GeometryQuantity[] = ['position-block'];

function quantities(label: string): readonly GeometryQuantity[] {
  if (label === 'transform.width') return WIDTH_QUANTITIES;
  if (label === 'transform.height') return HEIGHT_QUANTITIES;
  if (label === 'transform.x') return X_QUANTITIES;
  if (label === 'transform.y') return Y_QUANTITIES;
  if (label === 'transform.basis')
    return [
      'reservation-inline',
      'reservation-block',
      'position-inline',
      'position-block',
    ];
  if (
    (label.startsWith(TEXT_FORMAT) &&
      isTextLayoutFormat(label.slice(TEXT_FORMAT.length))) ||
    TEXT_INTRINSIC_INPUTS.has(label)
  )
    return INTRINSIC;
  if (ALL_QUANTITY_INPUTS.has(label)) return ALL;
  if (label === STROKES) return ['reservation-inline', 'reservation-block'];
  return [];
}

/** The ledger label of one named component property. */
function fieldLabel(component: string, field: string | null): string {
  return field === null ? component : `${component}.${field}`;
}

/** What one change fact asks of the geometry ledger. */
export interface GeometryFactInputs {
  /** Ledger labels this fact revises, each with a non-empty quantity set. */
  readonly labels: readonly string[];
  /** In-place edit: joins a pending input's permits rather than replacing it. */
  readonly partial: boolean;
  /** The change can move a container's flow membership (its parent's inputs). */
  readonly membership: boolean;
}

/**
 * Map one semantic change fact to the geometry inputs it revises. Pure, and
 * the single place this ledger interprets the change vocabulary.
 */
export function geometryFactInputs(fact: SceneChangeFact): GeometryFactInputs {
  const { labels, partial } = factLabels(fact);
  return {
    labels,
    partial,
    membership: labels.some((label) => MEMBERSHIP_INPUTS.has(label)),
  };
}

function factLabels(
  fact: SceneChangeFact,
): Omit<GeometryFactInputs, 'membership'> {
  switch (fact.kind) {
    case 'node':
      return { labels: [NODE], partial: false };
    case 'placement':
      return {
        labels: [
          ...(fact.parent ? [PLACEMENT_PARENT] : []),
          ...(fact.order ? [PLACEMENT_ORDER] : []),
        ],
        partial: false,
      };
    case 'field': {
      // Only a whole stored value is a geometry input; in-place edits of a
      // component's nested value (bindings, path cells, …) are not.
      const label = fieldLabel(fact.component, fact.field);
      return {
        labels: fact.replaced && quantities(label).length > 0 ? [label] : [],
        partial: false,
      };
    }
    case 'collection':
      return {
        labels: fact.collection === 'strokes' ? [STROKES] : [],
        partial: !fact.replaced,
      };
    case 'textBody':
      if (fact.replaced) return { labels: [TEXT_BODY], partial: false };
      // Inserted or removed content dominates: its formats are re-measured.
      if (fact.content) return { labels: [TEXT_CONTENT], partial: true };
      return {
        labels: fact.formats
          .filter(isTextLayoutFormat)
          .map((key) => `${TEXT_FORMAT}${key}`),
        partial: true,
      };
    case 'meta':
      return { labels: [], partial: false };
  }
}

/**
 * Per node, the component properties whose stored value was replaced as a
 * whole in this batch: an explicit canonical write, as opposed to an edit
 * inside a nested value.
 */
export function replacedComponentFields(
  facts: readonly SceneChangeFact[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const touched = new Map<string, Set<string>>();
  for (const fact of facts) {
    if (fact.kind !== 'field' || !fact.replaced) continue;
    const fields = touched.get(fact.nodeId) ?? new Set<string>();
    fields.add(fieldLabel(fact.component, fact.field));
    touched.set(fact.nodeId, fields);
  }
  return touched;
}

/** Label of a replaced transform field, as `replacedComponentFields` reports it. */
export function transformFieldLabel(field: string): string {
  return fieldLabel('transform', field);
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

const NO_LAYOUT_STROKE = JSON.stringify(null);
const NO_CAUSES: readonly InputRevision[] = [];

function layoutDependsOnChildren(node: BaseNode | undefined): boolean {
  return (
    node === undefined ||
    node.components.children?.flexLayout !== undefined ||
    isAutoFittingContainer(node)
  );
}

/** The layout stroke a node reserves, as a comparable key. */
function layoutStrokeKey(node: BaseNode): string {
  const box = resolveCurrentLayoutBox(node);
  return box === null ? NO_LAYOUT_STROKE : JSON.stringify(box.layoutStroke);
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
  /** Only Flex containers carry a layout stroke; every other node's is `NO_LAYOUT_STROKE`. */
  private readonly insets = this.cacheScope.map<string, string>();
  private readonly baselineResources = this.cacheScope.map<string, object>();
  bind(graph: Pick<SceneGraphLike, 'getAllNodes'>): void {
    this.clear();
    for (const [id, node] of graph.getAllNodes()) {
      this.parents.set(id, node.parentId);
      const insets = layoutStrokeKey(node);
      if (insets !== NO_LAYOUT_STROKE) this.insets.set(id, insets);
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
        (TEXT_MEASUREMENT_INPUTS.has(input.key) ||
          input.key.startsWith(TEXT_FORMAT)) &&
        input.permit?.() === true &&
        (input.completed?.size ?? 0) === 0,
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
      // Only a partial edit joins the permits of the input it supersedes. A
      // whole replacement, every write of a committed gesture, carries its
      // own permit alone, and a commit of many nodes records one of these per
      // written field, so that case builds no intermediate collections.
      const previous = partial ? inputs.get(inputKey) : undefined;
      const inherited = previous?.permits ?? NO_PERMITS;
      const permits: readonly (() => boolean)[] =
        inherited.length === 0
          ? permit
            ? [permit]
            : NO_PERMITS
          : permit && !inherited.includes(permit)
            ? [...inherited, permit]
            : inherited;
      const mixed = previous !== undefined && previous.permit === null;
      const admitted = permit !== null && !mixed && permits.length <= 16;
      inputs.set(inputKey, {
        nodeId,
        key,
        quantity,
        permit: !admitted
          ? null
          : permits.length === 1
            ? permits[0]!
            : () => permits.every((check) => check()),
        permits: admitted ? permits : NO_PERMITS,
      });
    }
  }
  /**
   * The nodes `facts` create or place under another parent than the one they
   * last had here; a reorder is not an arrival. Read before {@link record}.
   */
  arrivals(
    graph: Pick<SceneGraphLike, 'getNode'>,
    facts: readonly SceneChangeFact[],
  ): ReadonlySet<string> {
    const arrived = new Set<string>();
    for (const fact of facts) {
      const created = fact.kind === 'node' && fact.change !== 'removed';
      if (!created && !(fact.kind === 'placement' && fact.parent)) continue;
      const node = graph.getNode(fact.nodeId);
      if (node && (created || this.parents.get(node.id) !== node.parentId))
        arrived.add(node.id);
    }
    return arrived;
  }
  record(
    graph: Pick<SceneGraphLike, 'getNode'>,
    facts: readonly SceneChangeFact[],
    permit: (() => boolean) | null,
  ): void {
    const changed = new Set<string>();
    for (const fact of facts) {
      const node = graph.getNode(fact.nodeId);
      const { labels, partial, membership } = geometryFactInputs(fact);
      if (membership) {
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
      if (!node || (fact.kind === 'node' && fact.change === 'removed')) {
        this.nodes.delete(fact.nodeId);
        this.baselineResources.delete(fact.nodeId);
        continue;
      }
      if (fact.kind === 'node') this.nodes.delete(fact.nodeId);
      for (const label of labels) {
        // A stroke edit is a geometry input only when it moves the layout
        // stroke the container reserves.
        if (
          label === STROKES &&
          (this.insets.get(fact.nodeId) ?? NO_LAYOUT_STROKE) ===
            layoutStrokeKey(node)
        )
          continue;
        this.add(fact.nodeId, label, quantities(label), permit, partial);
      }
    }
    for (const id of changed) {
      const node = graph.getNode(id);
      if (node) {
        this.parents.set(id, node.parentId);
        const insets = layoutStrokeKey(node);
        if (insets === NO_LAYOUT_STROKE) this.insets.delete(id);
        else this.insets.set(id, insets);
      } else {
        this.parents.delete(id);
        this.insets.delete(id);
      }
    }
  }

  causes(ref: GeometryQuantityRef): readonly InputRevision[] {
    const inputs = this.nodes.get(ref.nodeId);
    if (!inputs) return NO_CAUSES;
    let found: InputRevision[] | undefined;
    for (const input of inputs.values())
      if (input.quantity === ref.quantity) (found ??= []).push(input);
    return found ?? NO_CAUSES;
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
  /**
   * Whether every input still pending for these nodes holds a live permit:
   * then any output read from them alone is owned. With `requireInput`, a
   * node with no pending input proves nothing and answers false.
   */
  ownsPending(
    nodeIds: Iterable<string>,
    requireInput: boolean,
    graph: Pick<SceneGraphLike, 'getNode'>,
    answers = new Map<() => boolean, boolean>(),
  ): boolean {
    // Inputs of one source share one permit: ask each permit once.
    const permitted = (input: InputRevision): boolean => {
      const permit = input.permit;
      if (permit === null) return false;
      let answer = answers.get(permit);
      if (answer === undefined) answers.set(permit, (answer = permit()));
      return answer;
    };
    for (const id of nodeIds) {
      const inputs = this.nodes.get(id);
      if (inputs === undefined || inputs.size === 0) {
        if (requireInput) return false;
        continue;
      }
      let laysOut: boolean | undefined;
      for (const input of inputs.values()) {
        if (permitted(input)) continue;
        // Which children a container holds moves no output of a container
        // that neither lays them out nor fits them.
        if (input.key === 'membership') {
          laysOut ??= layoutDependsOnChildren(graph.getNode(id));
          if (!laysOut) continue;
        }
        return false;
      }
    }
    return true;
  }
  /** These nodes' outputs were all evaluated and settled: drop their inputs. */
  consume(nodeIds: Iterable<string>): void {
    for (const id of nodeIds) this.nodes.delete(id);
  }
  acknowledge(nodeId: string, field: GeometryTransformField): void {
    const inputs = this.nodes.get(nodeId);
    if (!inputs) return;
    const relevant = quantities(transformFieldLabel(field));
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
      // A container's inputs name each child several times over one produced
      // set; a union needs each set once.
      const merged = new Set<ReadonlySet<InputRevision>>();
      for (const input of scope.inputs) {
        if (
          this.deferred.has(input.nodeId) ||
          this.unprovedInput?.(input.nodeId)
        )
          collected.add(UNATTRIBUTED);
        for (const cause of this.ledger.causes(input)) collected.add(cause);
        const produced = this.produced.get(refKey(input));
        if (produced && !merged.has(produced)) {
          merged.add(produced);
          for (const cause of produced) collected.add(cause);
        }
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
          cause.completed?.has(key) === true &&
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
  /**
   * `isPrivate(key)` says whether an output field stays private after this
   * projection. Only fields this projection evaluated are asked, so the cost
   * follows the projection rather than every private field on the page.
   */
  settle(
    isPrivate: (key: string) => boolean,
    deferredIds: ReadonlySet<string>,
  ): void {
    const retained = new Set<InputRevision>();
    const groups = new Set<ReadonlySet<InputRevision>>();
    const privateKeys = new Set<string>();
    for (const [key, causes] of this.fields) {
      if (!isPrivate(key)) continue;
      privateKeys.add(key);
      groups.add(causes);
    }
    for (const causes of groups)
      for (const cause of causes) retained.add(cause);
    for (const cause of this.evaluated)
      if (deferredIds.has(cause.nodeId) || this.deferred.has(cause.nodeId))
        retained.add(cause);
    for (const [key, causes] of this.fields) {
      if (privateKeys.has(key)) continue;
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
