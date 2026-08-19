import {
  type CornerRadius,
  type NodeId,
  type NodeKind,
  type NodeSnapshot,
  type Operation,
  type ReadableNodeKind,
  nodeId,
} from '../../ir/operation';
import type { Constraints } from '../../constraints';
import type { LayoutGrid } from '../../layoutGrid';
import {
  componentPropertyOp,
  createComponentOp,
  createComponentSetOp,
  createInstanceOp,
  groupNodesOp,
  placeNodeOp,
  removeNodeOp,
  routeSetOp,
  ungroupNodeOp,
  privatePluginDataOp,
  sharedPluginDataOp,
} from '../../ir/route';
import type { Paint } from '../../paint';
import type { Stroke } from '../../stroke';
import type { Effect } from '../../effect';
import type { ImageNodePropertiesPatch } from '../../image';
import type { FlexChildLayoutConfig, FlexLayoutConfig } from '../../flexLayout';
import {
  type NeutralVariableValue,
  type VariableRef,
  type VariableSetRef,
  variableRef,
  variableSetRef,
} from '../../variable';
import {
  type CreateConfigFor,
  type EllipseConfig,
  type FrameConfig,
  type LineConfig,
  type RectConfig,
  type TextConfig,
  configToOps,
  resolveCreateConfig,
} from './create/config';
import { configFields } from '../../capabilities/descriptor';

export { nodeId };
export type { CornerRadius, NodeId, NodeKind, NodeSnapshot, Operation };

export class HydrationError extends Error {
  constructor(id: NodeId) {
    super(`Node "${String(id)}" was not hydrated into this edit; declare it in hydrate:[...] or use an async read`);
    this.name = 'HydrationError';
  }
}

/** The always-present scalar + identity fields on any staged handle. */
interface StagedBase {
  readonly ref: NodeId;
  readonly kind: ReadableNodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  name: string;
  opacity: number;
  visible: boolean;
  locked: boolean;
  /**
   * Per-axis pin/scale behaviour. Present on every kind (constraints are a
   * child-of-frame property on all scene nodes in both hosts). Seeded to the
   * neutral default `{ horizontal: 'min', vertical: 'min' }`; the façade reads /
   * writes it through its host-shaped get/set.
   */
  constraints: Constraints;
  /**
   * The frame's layout-grid overlay array. Present on every kind's buffer (like
   * `constraints`), seeded to `[]`; the façade reads / writes it through its
   * host-shaped get/set (figma `frame.layoutGrids`, penpot `board.guides`). A
   * non-frame host node rejects the write at apply (never a silent drop).
   */
  layoutGrids: LayoutGrid[];
  /**
   * Stage a `set-component-property` op for one component/variant property on this
   * node (`defId` = the property's stable host key). NOT a settable field (it has
   * no create-config route) — a dedicated emit method, so it lives on the handle
   * for the façade's `setProperties`/`setVariantProperty` to call. The op is ALWAYS
   * staged here; whether the TARGET is a valid carrier is a HOST-adapter decision at
   * commit — only an instance carries these properties, so figma / glaze reject a
   * non-instance target with a typed `Unavailable`, and penpot rejects typed props
   * outright (penpot#7518). It is NEVER a silent no-op at the host.
   */
  setComponentProperty(defId: string, value: string | boolean): void;
  setPrivatePluginData(key: string, value: string): void;
  setSharedPluginData(namespace: string, key: string, value: string): void;
  /** Component/variant property values written in the current recorder action. */
  componentPropertyWrites(): ReadonlyMap<string, string | boolean>;
  /** Whether this field has been written in the current recorder action. */
  isStaged(field: string): boolean;
  remove(): void;
  appendChild(child: Pick<StagedAll, 'ref'>): void;
  insertChild(index: number, child: Pick<StagedAll, 'ref'>): void;
}

/** Per-kind staged shape — only the fields that kind can carry. */
interface StagedByKind {
  rect: StagedBase & { fills: Paint[]; strokes: Stroke[]; effects: Effect[]; cornerRadius: CornerRadius;
  };
  ellipse: StagedBase & { fills: Paint[]; strokes: Stroke[]; effects: Effect[];
  };
  frame: StagedBase & { fills: Paint[]; strokes: Stroke[]; effects: Effect[]; cornerRadius: CornerRadius;
  };
  text: StagedBase & { fills: Paint[]; characters: string };
  line: StagedBase & { strokes: Stroke[]; effects: Effect[] };
}

/** The wide handle `node(id)` / `selection` hand back — every writable property. */
export interface StagedAll extends StagedBase {
  fills: Paint[];
  strokes: Stroke[];
  effects: Effect[];
  cornerRadius: CornerRadius;
  characters?: string;
}

export interface StagedVariableSet { readonly ref: VariableSetRef;
}
export interface StagedVariable { readonly ref: VariableRef;
}

/**
 * A staged handle. `Staged<'line'>` narrows to that kind's writable surface (no
 * `fills`); the default `Staged` (any kind) is the wide `StagedAll`. Runtime
 * reads/writes are guarded by the descriptor's `configFields()` allowlist
 * regardless of the static type.
 */
export type Staged<K extends NodeKind = NodeKind> = [NodeKind] extends [K] ? StagedAll : StagedByKind[K];

export interface Tx {
  createRectangle(cfg?: RectConfig): Staged<'rect'>;
  createEllipse(cfg?: EllipseConfig): Staged<'ellipse'>;
  createFrame(cfg?: FrameConfig): Staged<'frame'>;
  createText(cfg?: TextConfig): Staged<'text'>;
  createLine(cfg?: LineConfig): Staged<'line'>;
  /**
   * A main COMPONENT — the thing instances are made from.
   *
   * Takes a frame's config because a component IS a container: everything a
   * frame can be given at birth, a component can. What it does not take is the
   * one thing that would make it a shape — a kind.
   */
  createComponent(cfg?: FrameConfig): Staged;
  /**
   * Combine components that already exist into one component SET.
   *
   * Shaped like {@link Tx.group} because that is what a set is: made FROM
   * nodes, never created empty and filled. Every member has to be a component,
   * which is a fact about the live node and is therefore refused by the host.
   */
  createComponentSet(
    variants: readonly Pick<StagedAll, 'ref'>[],
    parent?: Pick<StagedAll, 'ref'> | null,
    index?: number,
  ): StagedAll;
  /** An INSTANCE of `component`. */
  createInstance(component: Pick<StagedAll, 'ref'>, cfg?: FrameConfig): Staged;
  node(id: NodeId): Staged;
  readonly selection: readonly Staged[];
  placeNode(node: StagedAll, parent: StagedAll | null, index?: number): void;
  group(nodes: readonly Pick<StagedAll, 'ref'>[], parent?: Pick<StagedAll, 'ref'> | null, index?: number): StagedAll;
  ungroup(group: Pick<StagedAll, 'ref'>): void;
  setImageProperties(node: Pick<StagedAll, 'ref'>, value: ImageNodePropertiesPatch): void;
  setFlexLayout(node: Pick<StagedAll, 'ref'>, value: FlexLayoutConfig): void;
  setFlexChild(node: Pick<StagedAll, 'ref'>, parent: Pick<StagedAll, 'ref'>, value: FlexChildLayoutConfig): void;
  createVariableSet(name: string): StagedVariableSet;
  createVariable(set: StagedVariableSet, name: string, value: NeutralVariableValue): StagedVariable;
}

type Buffer = Record<string, unknown>;

const seedFromResolved = (resolved: Record<string, unknown>): Buffer => ({
  fills: [],
  strokes: [],
  effects: [],
  cornerRadius: 0,
  constraints: { horizontal: 'min', vertical: 'min' },
  layoutGrids: [],
  ...resolved,
});

export function createRecorder(
  hydrated: ReadonlyMap<NodeId, NodeSnapshot>,
  selectionIds: readonly NodeId[],
  newId: () => NodeId,
): { tx: Tx; drain(): Operation[]; take(): Operation[]; revoke(): void } {
  const ops: Operation[] = [];
  const buffers = new Map<NodeId, Buffer>();
  const written = new Map<NodeId, Set<string>>();
  const componentWrites = new Map<NodeId, Map<string, string | boolean>>();
  const revocers: Array<() => void> = [];
  const valid = configFields();

  const baseOf = (id: NodeId): Buffer => {
    const s = hydrated.get(id);
    if (!s) throw new HydrationError(id);
    return {
      __kind: s.kind,
      fills: [],
      strokes: [],
      effects: [],
      cornerRadius: 0,
      constraints: { horizontal: 'min', vertical: 'min' },
      layoutGrids: [],
      x: s.x,
      y: s.y,
      width: s.width,
      height: s.height,
      rotation: s.rotation,
      name: s.name,
      opacity: s.opacity,
      visible: s.visible,
      locked: s.locked,
      ...(s.kind === 'text' ? { characters: '' } : {}),
    };
  };

  const stageHandle = <K extends NodeKind = NodeKind>(id: NodeId): Staged<K> => {
    if (!buffers.has(id)) buffers.set(id, baseOf(id)); // one buffer per id (identity-stable)
    const buf = buffers.get(id)!;
    const { proxy, revoke } = Proxy.revocable({} as Staged<K>, {
      get(_t, prop) {
        if (prop === 'ref') return id;
        if (prop === 'kind') return buf.__kind;
        // A dedicated op emitter (like `ref`, not a `valid` config field): the
        // façade's setProperties/setVariantProperty push a set-component-property
        // op through the ONE `componentPropertyOp` factory.
        if (prop === 'setComponentProperty') {
          return (defId: string, value: string | boolean): void => {
            ops.push(componentPropertyOp(id, defId, value));
            let values = componentWrites.get(id);
            if (!values) componentWrites.set(id, (values = new Map()));
            values.set(defId, value);
          };
        }
        if (prop === 'setPrivatePluginData') {
          return (key: string, value: string): void => {
            ops.push(privatePluginDataOp(id, key, value));
          };
        }
        if (prop === 'setSharedPluginData') {
          return (namespace: string, key: string, value: string): void => {
            ops.push(sharedPluginDataOp(id, namespace, key, value));
          };
        }
        if (prop === 'componentPropertyWrites') {
          return (): ReadonlyMap<string, string | boolean> => componentWrites.get(id) ?? new Map();
        }
        if (prop === 'isStaged') {
          return (field: string): boolean => written.get(id)?.has(field) ?? false;
        }
        if (prop === 'remove') return (): void => { ops.push(removeNodeOp(id)); };
        if (prop === 'appendChild') {
          return (child: Pick<StagedAll, 'ref'>): void => { ops.push(placeNodeOp(child.ref, id)); };
        }
        if (prop === 'insertChild') {
          return (index: number, child: Pick<StagedAll, 'ref'>): void => {
            ops.push(placeNodeOp(child.ref, id, index));
          };
        }
        if (typeof prop === 'string' && valid.has(prop)) return buf[prop];
        return undefined;
      },
      set(_t, prop, value) {
        if (typeof prop !== 'string' || !valid.has(prop)) return false;
        ops.push(routeSetOp(prop, id, value)); // route BEFORE mutating the buffer (throws → no partial write)
        buf[prop] = value;
        let fields = written.get(id);
        if (!fields) written.set(id, (fields = new Set()));
        fields.add(prop);
        return true;
      },
    });
    revocers.push(revoke);
    return proxy;
  };

  const createNode = <K extends NodeKind>(kind: K, cfg: CreateConfigFor<K> | undefined): Staged<K> => {
    const id = newId();
    const created = configToOps(kind, id, cfg ?? ({} as CreateConfigFor<K>));
    for (const op of created) ops.push(op);
    const head = created[0];
    const resolved = head && head.kind === 'create' ? head.config : {};
    buffers.set(id, {
      ...seedFromResolved(resolved),
      __kind: kind,
      ...(kind === 'text' && resolved.characters === undefined ? { characters: '' } : {}),
    });
    return stageHandle<K>(id);
  };

  /**
   * The scalars a container is born with when its own operation carries no
   * config for them — the same seed `group` uses, so a component, a set and a
   * group all read back as the containers they are rather than as `undefined`.
   */
  const CONTAINER_DEFAULTS = (name: string): Record<string, unknown> => ({
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rotation: 0,
    name,
    opacity: 1,
    visible: true,
    locked: false,
  });

  /**
   * A component or an instance: one operation carrying its resolved config,
   * then a staged handle over the same buffer an ordinary create would have.
   *
   * Shared by both because they differ only in which operation is emitted —
   * splitting them would put the same seeding and buffering in two places for
   * the sake of one argument.
   */
  const createContainer = (
    kind: 'component' | 'instance',
    toOp: (ref: NodeId, config: Record<string, unknown>) => Operation,
    cfg: FrameConfig | undefined,
  ): Staged => {
    const ref = newId();
    const config = resolveCreateConfig('frame', cfg ?? {});
    ops.push(toOp(ref, config));
    buffers.set(ref, {
      ...seedFromResolved({ ...CONTAINER_DEFAULTS(kind === 'component' ? 'Component' : 'Instance'), ...config }),
      __kind: kind,
    });
    return stageHandle(ref);
  };

  const tx: Tx = {
    createRectangle: (cfg) => createNode('rect', cfg),
    createEllipse: (cfg) => createNode('ellipse', cfg),
    createFrame: (cfg) => createNode('frame', cfg),
    createText: (cfg) => createNode('text', cfg),
    createLine: (cfg) => createNode('line', cfg),
    node(id) {
      if (!hydrated.has(id) && !buffers.has(id)) throw new HydrationError(id);
      return stageHandle(id);
    },
    get selection() {
      return selectionIds.map((id) => stageHandle(id));
    },
    placeNode(node, parent, index) {
      ops.push(placeNodeOp(node.ref, parent?.ref ?? null, index));
    },
    group(nodes, parent = null, index) {
      const ref = newId();
      ops.push(groupNodesOp(ref, nodes.map((node) => node.ref), parent?.ref ?? null, index));
      buffers.set(ref, {
        ...seedFromResolved({
          x: 0,
          y: 0,
          width: 0,
          height: 0,
          rotation: 0,
          name: 'Group',
          opacity: 1,
          visible: true,
          locked: false,
        }),
        __kind: 'group',
      });
      return stageHandle(ref);
    },
    createComponent: (cfg) => createContainer('component', createComponentOp, cfg),
    createComponentSet(variants, parent = null, index) {
      const ref = newId();
      ops.push(
        createComponentSetOp(ref, variants.map((variant) => variant.ref), parent?.ref ?? null, index),
      );
      buffers.set(ref, { ...seedFromResolved(CONTAINER_DEFAULTS('Component Set')), __kind: 'componentSet' });
      return stageHandle(ref);
    },
    createInstance: (component, cfg) =>
      createContainer('instance', (ref, config) => createInstanceOp(ref, component.ref, config), cfg),
    ungroup(group) {
      ops.push(ungroupNodeOp(group.ref));
    },
    setImageProperties(node, value) {
      ops.push({ kind: 'set-image-properties', ref: node.ref, value });
    },
    setFlexLayout(node, value) {
      ops.push({ kind: 'set-flex-layout', ref: node.ref, value });
    },
    setFlexChild(node, parent, value) {
      ops.push({ kind: 'set-flex-child', ref: node.ref, parent: parent.ref, value });
    },
    createVariableSet(name) {
      const ref = variableSetRef(String(newId()));
      ops.push({ kind: 'create-variable-set', ref, name });
      return { ref };
    },
    createVariable(set, name, value) {
      const ref = variableRef(String(newId()));
      ops.push({ kind: 'create-variable', ref, set: set.ref, name, value });
      return { ref };
    },
  };

  return {
    tx,
    drain: () => ops.slice(),
    take: () => ops.splice(0, ops.length),
    revoke: () => revocers.forEach((r) => r()),
  };
}
