import type { Blur, Penpot, Shadow, Shape } from '@penpot/plugin-types';
import { type CornerRadius, type NodeId, type NodeKind, type NodeSnapshot, nodeId } from '../../ir/operation';
import { type Capabilities, type Capability } from '../../capabilities';
import { assertNeutralBlendMode } from '../../blendMode';
import type { Constraints } from '../../constraints';
import type { Effect } from '../../effect';
import type { LayoutGrid as NeutralLayoutGrid } from '../../layoutGrid';
import { Unavailable } from '../../errors';
import type { DegradeDetail } from '../../degrade';
import { supportFor } from '../../capabilities/descriptor';
import { assertScalarValue } from '../scalarValue';
import { penpotConverter } from '../../convert/penpot';
import {
  neutralConstraintToPenpotHorizontal,
  neutralConstraintToPenpotVertical,
  neutralLayoutGridsToPenpotGuides,
} from '../../convert/penpot';
import type { HostAdapter } from '../HostAdapter';
import type {
  FlexChildLayoutConfig,
  FlexChildSizing,
  FlexLayoutConfig,
} from '../../flexLayout';
import { assertValidVariableValue } from '../../variable';
import { validatePrivatePluginDataEntry, validateSharedPluginDataEntry } from '@crystal/plugin-runtime';
import { assertValidPluginData } from '../../pluginData';

interface CurrentPenpotToken {
  readonly id: string;
}

interface CurrentPenpotTokenSet {
  readonly id: string;
  addToken(input: { type: 'number' | 'color'; name: string; value: string }): CurrentPenpotToken;
  remove(): void;
}

interface CurrentPenpotTokenCatalog {
  addSet(input: { name: string }): CurrentPenpotTokenSet;
}

const currentTokenCatalog = (penpot: Penpot): CurrentPenpotTokenCatalog => {
  const candidate = (penpot as unknown as { library?: { local?: { tokens?: unknown } } }).library?.local?.tokens;
  if (candidate === null || typeof candidate !== 'object' || typeof (candidate as { addSet?: unknown }).addSet !== 'function') {
    throw new Unavailable('variables.set', 'penpot', 'this Penpot runtime does not expose the current TokenCatalog API');
  }
  return candidate as CurrentPenpotTokenCatalog;
};

/**
 * Every prop this adapter writes (`x`/`y`/`resize`/`rotation`/`name`/`opacity`/
 * `hidden`/`blocked`/`borderRadius*`/`fills`/`remove`) lives on Penpot's
 * `ShapeBase`, which EVERY member of the `Shape` union extends — so unlike the
 * Figma `SceneNode` union (whose Slice/Section members lack `resize`/`fills`),
 * `Shape` needs no narrowing cast. The mutation sites stay honestly typed.
 */

// ---------------------------------------------------------------------------
// Single-source throwing checks.
//
// Each "what can this op NOT map?" decision lives in exactly ONE place below and
// is consumed by BOTH the engine's mutating apply path (via the `set*` members)
// and its pure read-only pre-flight (via the `assert*` members). The two passes
// therefore can never diverge: adding a new mappable scalar / node kind / paint
// case updates a single registry (or the single converter) and both pick it up.
// ---------------------------------------------------------------------------

/**
 * `NodeKind` → penpot factory. PARTIAL on purpose: `line` has NO faithful penpot
 * primitive (`createPath` yields a generic bezier, not a 2-point line, and the
 * op surface can't set path points), so it is absent here and `nodeFactory`
 * resolves it to a typed {@link Unavailable} — an honest per-host gap. `frame`
 * maps to penpot's board (its frame primitive).
 */
const NODE_FACTORIES: Partial<Record<NodeKind, (penpot: Penpot) => Shape | null>> = {
  rect: (p) => p.createRectangle(),
  ellipse: (p) => p.createEllipse(),
  frame: (p) => p.createBoard(),
  // createText requires a content string + can return null; the neutral create
  // op carries no text yet, so seed an empty text node.
  text: (p) => p.createText(''),
};

/** Resolve the factory for a node kind, or throw the honest degrade (line). */
const nodeFactory = (kind: NodeKind): ((penpot: Penpot) => Shape | null) => {
  const factory = NODE_FACTORIES[kind];
  if (!factory) {
    throw new Unavailable('node.create', 'penpot', `penpot has no primitive for node kind "${kind}"`);
  }
  return factory;
};

const assertKnownNodeKind = (kind: NodeKind): void => {
  nodeFactory(kind); // resolve-or-throw, discard the factory
};

type ScalarValue = number | string | boolean;
type ScalarSetter = (shape: Shape, value: ScalarValue) => void;

/**
 * Mappable scalar prop → its writer. The Map's keys are the SOLE source of
 * truth for "which scalars have a faithful penpot mapping". `scalarSetter`
 * resolves a writer or throws, so the validate pass and the apply pass share the
 * exact same allowlist and error.
 *
 * A `Map` rather than the plain object it used to be, and for the reason its
 * figma sibling states: `op.prop` is type-checked by `validateOps` and never
 * checked for MEMBERSHIP, so an arbitrary string indexed a plain object, walked
 * `Object.prototype`, and resolved `"toString"` to a `Function` that passed the
 * `if (!setter)` guard and was then called as the setter — dropping the write
 * silently, which is the one outcome the throw below exists to prevent.
 *
 * Penpot stores visibility as `hidden` (INVERSE polarity of the neutral
 * `visible`) and lock as `blocked` — the setter inverts, and {@link toSnapshot}
 * inverts back, so the neutral `visible`/`locked` round-trips. (`ShapeBase` also
 * carries a `visible` prop, but `hidden` is the canonical stored property.)
 */
const SCALAR_SETTERS: ReadonlyMap<string, ScalarSetter> = new Map(Object.entries({
  x: (n, v) => {
    n.x = v as number;
  },
  y: (n, v) => {
    n.y = v as number;
  },
  rotation: (n, v) => {
    n.rotation = v as number;
  },
  width: (n, v) => {
    n.resize(v as number, n.height);
  },
  height: (n, v) => {
    n.resize(n.width, v as number);
  },
  name: (n, v) => {
    n.name = v as string;
  },
  opacity: (n, v) => {
    n.opacity = v as number;
  },
  visible: (n, v) => {
    n.hidden = !(v as boolean);
  },
  locked: (n, v) => {
    n.blocked = v as boolean;
  },
  // Penpot's `ShapeBase.blendMode` IS the neutral 16 lowercase CSS modes 1:1 (on
  // every shape) — a straight identity assignment after the value is validated
  // against the neutral vocabulary (an out-of-16 value throws, never a silent write).
  blendMode: (n, v) => {
    assertNeutralBlendMode('penpot', v);
    n.blendMode = v;
  },
} satisfies Record<string, ScalarSetter>));

/**
 * Resolve the writer for a scalar prop, or throw the honest degrade.
 *
 * `clipContent` is NOT in this registry — it is a board-only, handle-dependent
 * write, routed by `setScalar` through {@link setClipContent} so its container
 * guard fires at APPLY (not pre-flight).
 */
const scalarSetter = (prop: string): ScalarSetter => {
  const setter = SCALAR_SETTERS.get(prop);
  if (setter === undefined) {
    // characters (async setter) — no faithful converter yet, so degrade honestly
    // instead of writing garbage.
    throw new Unavailable('node.' + prop, 'penpot', `scalar "${prop}" has no faithful penpot mapping yet`);
  }
  return setter;
};

/**
 * Board-only `clipContent` write. `clipContent` lives on penpot's `Board` (its
 * frame primitive), so `handle.type === 'board'` narrows the `Shape` union to
 * `Board` (no cast) AND rejects a non-board target with a typed {@link Unavailable}
 * — mirroring the `setLayoutGrids` board guard. Native Penpot silently ignores the
 * assignment on a non-board shape (the prop isn't there); we throw instead (never
 * silent). Container-ness is a live-handle fact, so this fires at apply —
 * `assertScalar('clipContent')` passes pre-flight.
 */
const setClipContent = (handle: Shape, value: boolean): void => {
  if (handle.type !== 'board') {
    throw new Unavailable('node.clipContent', 'penpot', `clipContent requires a board; got shape type "${handle.type}"`);
  }
  handle.clipContent = value;
};

const applyCorner = (shape: Shape, value: CornerRadius): void => {
  if (typeof value === 'number') {
    shape.borderRadius = value;
    return;
  }
  const [tl, tr, br, bl] = value; // [topLeft, topRight, bottomRight, bottomLeft]
  shape.borderRadiusTopLeft = tl;
  shape.borderRadiusTopRight = tr;
  shape.borderRadiusBottomRight = br;
  shape.borderRadiusBottomLeft = bl;
};

/**
 * Current documented Penpot runtime surface. The installed 1.4.2 declaration
 * still spells fixed container sizing as `fit-content`; current plugin docs use
 * `fix`, matching LayoutChildProperties. Keep that version skew at this single
 * runtime boundary instead of leaking it into the canonical model.
 */
interface CurrentPenpotFlex {
  dir: 'row' | 'column';
  wrap: 'nowrap';
  alignItems: 'start' | 'center' | 'end';
  justifyContent: 'start' | 'center' | 'end' | 'space-between' | 'space-around' | 'space-evenly';
  rowGap: number;
  columnGap: number;
  topPadding: number;
  rightPadding: number;
  bottomPadding: number;
  leftPadding: number;
  horizontalSizing: 'fix' | 'auto' | 'fill';
  verticalSizing: 'fix' | 'auto' | 'fill';
  remove(): void;
}

interface CurrentPenpotLayoutChild {
  absolute: boolean;
  horizontalSizing: 'fix' | 'auto' | 'fill';
  verticalSizing: 'fix' | 'auto' | 'fill';
  minWidth: number | null;
  maxWidth: number | null;
  minHeight: number | null;
  maxHeight: number | null;
}

type CurrentPenpotBoard = Shape & {
  readonly flex?: CurrentPenpotFlex;
  addFlexLayout(): CurrentPenpotFlex;
};

const currentPenpotBoard = (handle: Shape): CurrentPenpotBoard => {
  if (handle.type !== 'board') {
    throw new Unavailable('node.autoLayoutFlex', 'penpot', `flex layout requires a board; got "${handle.type}"`);
  }
  return handle as CurrentPenpotBoard;
};

const penpotChildSizing = (value: FlexChildSizing): 'fix' | 'auto' | 'fill' => {
  switch (value) {
    case 'fixed': return 'fix';
    case 'hug': return 'auto';
    case 'fill': return 'fill';
  }
};

function assertPenpotFlexLayout(value: FlexLayoutConfig | null): asserts value is FlexLayoutConfig {
  // Penpot is not a target for this SDK's canvas-sync work (CRY-157), so
  // REMOVING a layout is declared unavailable rather than implemented. Penpot's
  // board does expose `removeFlexLayout`, so this is a scope decision and not a
  // platform one; it is stated here so a reader can see which.
  if (value === null) {
    throw new Unavailable('node.autoLayoutFlex', 'penpot', 'removing a flex layout is not implemented for penpot');
  }
  if (value.crossAxisAlign === 'baseline') {
    throw new Unavailable('node.autoLayoutFlex', 'penpot', 'Penpot flex layout has no baseline cross-axis alignment');
  }
  if (value.itemReverseZIndex) {
    throw new Unavailable('node.autoLayoutFlex', 'penpot', 'Penpot flex layout has no item reverse-z setting');
  }
}

const penpotCrossAlign = (value: FlexLayoutConfig['crossAxisAlign']): CurrentPenpotFlex['alignItems'] => {
  switch (value) {
    case 'min': return 'start';
    case 'center': return 'center';
    case 'max': return 'end';
    case 'baseline':
      throw new Unavailable('node.autoLayoutFlex', 'penpot', 'Penpot flex layout has no baseline cross-axis alignment');
  }
};

const assertPenpotFlexChild = (value: FlexChildLayoutConfig): void => {
  if (value.primaryGrow !== undefined && value.primaryGrow !== 1) {
    throw new Unavailable('node.autoLayoutFlexChild', 'penpot', 'Penpot supports only equal fill growth (grow = 1)');
  }
};

const setPenpotFlexLayout = (handle: Shape, value: FlexLayoutConfig | null): void => {
  // An ASSERTION signature, so the `null` refusal is written once and the
  // narrowing carries into the body — a second throw restating it here would be
  // a second answer to the same question.
  assertPenpotFlexLayout(value);
  const board = currentPenpotBoard(handle);
  const flex = board.flex ?? board.addFlexLayout();
  flex.dir = value.mode === 'horizontal' ? 'row' : 'column';
  flex.wrap = 'nowrap';
  flex.justifyContent = value.primaryAxisAlign === 'min'
    ? 'start'
    : value.primaryAxisAlign === 'max'
      ? 'end'
      : value.primaryAxisAlign;
  flex.alignItems = penpotCrossAlign(value.crossAxisAlign);
  flex.rowGap = value.gap;
  flex.columnGap = value.gap;
  flex.topPadding = value.paddingTop;
  flex.rightPadding = value.paddingRight;
  flex.bottomPadding = value.paddingBottom;
  flex.leftPadding = value.paddingLeft;
  flex.horizontalSizing = value.widthSizing === 'fixed' ? 'fix' : 'auto';
  flex.verticalSizing = value.heightSizing === 'fixed' ? 'fix' : 'auto';
};

const setPenpotFlexChild = (handle: Shape, parent: Shape, value: FlexChildLayoutConfig): void => {
  assertPenpotFlexChild(value);
  const board = currentPenpotBoard(parent);
  if (handle.parent !== parent) {
    throw new Unavailable('node.autoLayoutFlexChild', 'penpot', `shape "${handle.id}" is not a direct child of "${parent.id}"`);
  }
  if (!board.flex || !handle.layoutChild) {
    throw new Unavailable('node.autoLayoutFlexChild', 'penpot', `parent "${parent.id}" has no flex layout`);
  }
  const child = handle.layoutChild;
  const primary = penpotChildSizing(value.sizingAlongPrimary);
  const cross = penpotChildSizing(value.sizingAlongCross);
  if (board.flex.dir === 'row') {
    child.horizontalSizing = primary;
    child.verticalSizing = cross;
  } else {
    child.horizontalSizing = cross;
    child.verticalSizing = primary;
  }
  child.absolute = value.isAbsolute;
  child.minWidth = value.minWidth ?? null;
  child.maxWidth = value.maxWidth ?? null;
  child.minHeight = value.minHeight ?? null;
  child.maxHeight = value.maxHeight ?? null;
};

interface ImmediateCheckpoint {
  width: number;
  height: number;
  values: Map<string, unknown>;
  parent: Shape | null;
  index: number;
  flex?: Omit<CurrentPenpotFlex, 'remove'> | null;
  layoutChild: CurrentPenpotLayoutChild | null;
}

const PENPOT_MUTABLE_KEYS = [
  'x', 'y', 'rotation', 'name', 'opacity', 'hidden', 'blocked', 'blendMode',
  'fills', 'strokes', 'shadows', 'blur', 'borderRadius', 'borderRadiusTopLeft',
  'borderRadiusTopRight', 'borderRadiusBottomRight', 'borderRadiusBottomLeft',
  'constraintsHorizontal', 'constraintsVertical', 'guides', 'clipContent', 'characters',
] as const;

const checkpointPenpotShape = (handle: Shape): ImmediateCheckpoint => {
  const values = new Map<string, unknown>();
  const record = handle as Shape & Record<string, unknown>;
  for (const key of PENPOT_MUTABLE_KEYS) {
    // `in` deliberately, for the reason its figma sibling states: `record` is a
    // live host shape whose properties live on its prototype, so `Object.hasOwn`
    // would answer `false` for all of them. The key comes from
    // `PENPOT_MUTABLE_KEYS`, a hand-written const array.
    // eslint-disable-next-line prototype-chain/restricted-syntax -- prototype lookup on a host shape is the intent; see above
    if (key in record) {
      const value = record[key];
      values.set(key, Array.isArray(value) ? [...value] : value && typeof value === 'object' ? { ...value } : value);
    }
  }
  const flex = handle.type === 'board' ? currentPenpotBoard(handle).flex : undefined;
  return {
    width: handle.width,
    height: handle.height,
    values,
    parent: handle.parent,
    index: handle.parentIndex,
    layoutChild: handle.layoutChild ? {
      absolute: handle.layoutChild.absolute,
      horizontalSizing: handle.layoutChild.horizontalSizing,
      verticalSizing: handle.layoutChild.verticalSizing,
      minWidth: handle.layoutChild.minWidth,
      maxWidth: handle.layoutChild.maxWidth,
      minHeight: handle.layoutChild.minHeight,
      maxHeight: handle.layoutChild.maxHeight,
    } : null,
    ...(handle.type === 'board' ? { flex: flex ? {
      dir: flex.dir,
      wrap: flex.wrap,
      alignItems: flex.alignItems,
      justifyContent: flex.justifyContent,
      rowGap: flex.rowGap,
      columnGap: flex.columnGap,
      topPadding: flex.topPadding,
      rightPadding: flex.rightPadding,
      bottomPadding: flex.bottomPadding,
      leftPadding: flex.leftPadding,
      horizontalSizing: flex.horizontalSizing,
      verticalSizing: flex.verticalSizing,
    } : null } : {}),
  };
};

const restorePenpotShape = (handle: Shape, raw: unknown): void => {
  const checkpoint = raw as ImmediateCheckpoint;
  handle.resize(checkpoint.width, checkpoint.height);
  const record = handle as Shape & Record<string, unknown>;
  for (const [key, value] of checkpoint.values) Reflect.set(record, key, value);
  if (checkpoint.flex !== undefined) {
    const board = currentPenpotBoard(handle);
    if (checkpoint.flex === null) board.flex?.remove();
    else Object.assign(board.flex ?? board.addFlexLayout(), checkpoint.flex);
  }
  if (checkpoint.layoutChild && handle.layoutChild) Object.assign(handle.layoutChild, checkpoint.layoutChild);
  if (checkpoint.parent) placeInPenpotContainer(handle, checkpoint.parent, checkpoint.index);
};

interface PenpotContainer {
  appendChild(child: Shape): void;
  insertChild(index: number, child: Shape): void;
}

const asPenpotContainer = (shape: Shape): Shape & PenpotContainer => {
  if (!('appendChild' in shape) || !('insertChild' in shape)) {
    throw new Unavailable('node.reparent', 'penpot', `shape "${shape.id}" cannot contain children`);
  }
  return shape;
};

const placeInPenpotContainer = (handle: Shape, parent: Shape, index?: number): void => {
  const container = asPenpotContainer(parent);
  if (index === undefined || index < 0) container.appendChild(handle);
  else container.insertChild(index, handle);
};

const setPenpotText = (handle: Shape, characters: string): void => {
  if (handle.type !== 'text') {
    throw new Unavailable('text.setCharacters', 'penpot', `characters require a text shape; got "${handle.type}"`);
  }
  handle.characters = characters;
};

/**
 * Partition a neutral effect array onto penpot's TWO disjoint effect surfaces —
 * `shadows: Shadow[]` and a SINGLE `blur: Blur`. Each effect crosses through the
 * (lossless) `penpotConverter.effectToHost`, which throws a typed {@link Unavailable}
 * for a `backgroundBlur` (penpot has no background blur). Because penpot holds only
 * ONE blur slot, a set carrying MORE THAN ONE blur can't map faithfully — a typed
 * `Unavailable`, never a silent last-wins collapse (there is no per-effect degrade
 * channel to report the drop through). Shared by BOTH `setEffects` (apply) and
 * `assertEffects` (handle-free pre-flight) so the two passes can never diverge.
 */
function partitionPenpotEffects(effects: Effect[]): { shadows: Shadow[]; blur?: Blur; degrades: DegradeDetail[];
} {
  const shadows: Shadow[] = [];
  const degrades: DegradeDetail[] = [];
  let blur: Blur | undefined;
  let blurCount = 0;
  for (const e of effects) {
    const converted = penpotConverter.effectToHost(e); // throws Unavailable for backgroundBlur
    degrades.push(...converted.degrades);
    const pe = converted.value;
    if (pe.kind === 'shadow') {
      shadows.push(pe.shadow);
    } else {
      if (++blurCount > 1) {
        throw new Unavailable('effect', 'penpot', 'penpot has a single blur slot; cannot hold more than one blur effect on a shape');
      }
      blur = pe.blur;
    }
  }
  return { shadows, blur, degrades };
}

// ---------------------------------------------------------------------------
// Reads + capability profile.
// ---------------------------------------------------------------------------

// A `Map`: `type` is read off a live host shape, so it is wider than this
// table's keys and a plain-object read would resolve a prototype member past
// the `=== undefined` guard below.
const PENPOT_TYPE_TO_KIND: ReadonlyMap<string, NodeKind> = new Map(Object.entries({
  rectangle: 'rect',
  ellipse: 'ellipse',
  board: 'frame',
  text: 'text',
}));

const penpotTypeToKind = (type: string): NodeKind => {
  const kind = PENPOT_TYPE_TO_KIND.get(type);
  if (kind === undefined) {
    throw new Unavailable('node.hydrate', 'penpot', `penpot shape type "${type}" is not a mappable neutral kind`);
  }
  return kind;
};

const toSnapshot = (id: NodeId, shape: Shape): NodeSnapshot => ({
  id,
  kind: penpotTypeToKind(shape.type),
  x: shape.x,
  y: shape.y,
  width: shape.width,
  height: shape.height,
  rotation: shape.rotation,
  name: shape.name,
  opacity: shape.opacity,
  visible: !shape.hidden, // inverse of the `hidden` write in SCALAR_SETTERS
  locked: shape.blocked,
});

/**
 * Penpot's capability profile, derived from the ONE per-host support table in the
 * descriptor (never a parallel list). `map` → native, `emulate`/`degrade` →
 * emulated, `unavailable`/unknown → none (and `has === false`).
 */
const penpotCapabilities = (): Capabilities => {
  const support = (c: Capability) => supportFor(String(c), 'penpot');
  return {
    host: 'penpot',
    has: (c) => {
      const s = support(c);
      return s !== undefined && s !== 'unavailable';
    },
    fidelity: (c) => {
      const s = support(c);
      if (s === undefined || s === 'unavailable') return 'none';
      return s === 'map' ? 'native' : 'emulated';
    },
  };
};

/**
 * The ONLY penpot-specific backend code. Everything host-neutral (op dispatch,
 * atomic pre-flight, external-ref pre-hydration, commit) lives in the shared
 * engine (`../engine.ts`); this adapter just answers each host primitive. A
 * degrade we lack a converter for surfaces a typed {@link Unavailable} — never a
 * silent no-op. Penpot auto-places a freshly created shape on the current page,
 * so `createNode` never needs an explicit append (a board child would use
 * `board.appendChild`).
 */
export function penpotAdapter(penpot: Penpot,
  pluginId?: string,
): HostAdapter<Shape, CurrentPenpotTokenSet, CurrentPenpotToken> {
  let tmp = 0;
  return {
    host: 'penpot',
    capabilities: penpotCapabilities(),
    pluginData: {
      setPrivate: (handle, key, value) => handle.setPluginData(key, value),
      setShared: (handle, namespace, key, value) => handle.setSharedPluginData(namespace, key, value),
      assertPrivate: (key, value) => {
        if (!pluginId)
          throw new Unavailable(
            'pluginData.set',
            'penpot',
            'private plugin data requires an installed plugin identity',
          );
        assertValidPluginData(validatePrivatePluginDataEntry({ pluginId, key, value }));
      },
      assertShared: (namespace, key, value) => {
        assertValidPluginData(validateSharedPluginDataEntry({ namespace, key, value }));
      },
      checkpoint: (handle, op) =>
        op.kind === 'set-private-plugin-data'
          ? { kind: op.kind, key: op.key, value: handle.getPluginData(op.key) }
          : {
              kind: op.kind,
              namespace: op.namespace,
              key: op.key,
              value: handle.getSharedPluginData(op.namespace, op.key),
            },
      restore: (handle, checkpoint) => {
        const saved = checkpoint as
          | { kind: 'set-private-plugin-data'; key: string; value: string }
          | {
              kind: 'set-shared-plugin-data';
              namespace: string;
              key: string;
              value: string;
            };
        if (saved.kind === 'set-private-plugin-data') handle.setPluginData(saved.key, saved.value);
        else handle.setSharedPluginData(saved.namespace, saved.key, saved.value);
      },
    },
    variables: {
      createSet: (name) => currentTokenCatalog(penpot).addSet({ name }),
      createVariable: (set, name, value) => set.addToken({ type: value.type, name, value: String(value.value) }),
      removeSet: (set) => set.remove(),
      assertSet: (_name) => {
        currentTokenCatalog(penpot);
      },
      assertVariable: (_name, value) => {
        currentTokenCatalog(penpot);
        assertValidVariableValue(value);
      },
    },

    createNode: (kind) => {
      const shape = nodeFactory(kind)(penpot);
      if (shape === null) {
        throw new Unavailable('node.create', 'penpot', `penpot failed to create node kind "${kind}"`);
      }
      return shape;
    },
    placeNode: (handle, parent, index) => {
      const target = parent ?? penpot.currentPage?.root ?? null;
      if (target === null) throw new Unavailable('node.reparent', 'penpot', 'the current page has no root shape');
      placeInPenpotContainer(handle, target, index);
    },
    // Penpot's plugin API exposes no component/variant model, so all three
    // refuse — loudly, and with the capability the registry names, rather than
    // making a board that would look like a component and behave like nothing.
    createComponent: () => {
      throw new Unavailable('node.create.component', 'penpot', 'penpot exposes no component model to a plugin');
    },
    createComponentSet: () => {
      throw new Unavailable('node.create.componentSet', 'penpot', 'penpot exposes no variant model to a plugin');
    },
    createInstance: () => {
      throw new Unavailable('node.create.instance', 'penpot', 'penpot exposes no component model to a plugin');
    },
    groupNodes: (handles, parent, index) => {
      const group = penpot.group([...handles]);
      if (group === null) throw new Unavailable('node.group', 'penpot', 'penpot failed to create the group');
      const target = parent ?? penpot.currentPage?.root ?? null;
      if (target === null) throw new Unavailable('node.group', 'penpot', 'the current page has no root shape');
      placeInPenpotContainer(group, target, index);
      return group;
    },
    ungroup: (handle) => {
      if (handle.type !== 'group') {
        throw new Unavailable('node.ungroup', 'penpot', `ungroup requires a group; got "${handle.type}"`);
      }
      penpot.ungroup(handle);
    },
    setScalar: (handle, prop, value) => {
      if (prop === 'clipContent') {
        setClipContent(handle, value as boolean);
        return [];
      }
      scalarSetter(prop)(handle, value);
      return [];
    },
    setFills: (handle, paints) => {
      // penpotConverter.paintToHost handles solid + linear + radial (penpot is
      // native radial) — let any typed Unavailable / InvalidPaintError propagate.
      // A sheared linear gradient still renders axis-aligned but reports a soft
      // `gradientShear` degrade — collected here and returned to the engine.
      const degrades: DegradeDetail[] = [];
      handle.fills = paints.map((p) => {
        const converted = penpotConverter.paintToHost(p);
        degrades.push(...converted.degrades);
        return converted.value;
      });
      return degrades;
    },
    setStrokes: (handle, strokes) => {
      // Penpot's `Shape.strokes` holds per-stroke width/alignment → a clean N:N map,
      // no node-level scalar conflict. convertStrokeToPenpot reports a dash-preset
      // collapse (arbitrary interval → strokeStyle enum) as a soft `strokeDash`
      // degrade — collected here and returned to the engine (never a silent reshape).
      const degrades: DegradeDetail[] = [];
      handle.strokes = strokes.map((s) => {
        const converted = penpotConverter.strokeToHost(s);
        degrades.push(...converted.degrades);
        return converted.value;
      });
      return degrades;
    },
    setEffects: (handle, effects) => {
      // Penpot splits effects across TWO surfaces: `shadows[]` + a single `blur`.
      // partitionPenpotEffects routes each converted effect (throws Unavailable for
      // backgroundBlur / a >1-blur set). `shadows` is a whole-array replace; `blur`
      // is assigned only when a blur is present (a create starts blur-less).
      const { shadows, blur, degrades } = partitionPenpotEffects(effects);
      handle.shadows = shadows;
      // Shape.blur is optional in @penpot/plugin-types. Whole-array replacement
      // must clear the previous slot when the new neutral set contains no blur.
      handle.blur = blur;
      return degrades;
    },
    setText: (handle, characters) => {
      setPenpotText(handle, characters);
      return [{
        field: 'textStructure',
        from: 'styled text ranges',
        to: 'plain text replacement',
        reason: 'the neutral operation replaces plain text and cannot preserve structured ranges',
      }];
    },
    setImageProperties: () => {
      throw new Unavailable(
        'node.imageAdjust',
        'penpot',
        'Penpot exposes no image adjustment/crop/tile surface through stable media identity',
      );
    },
    setFlexLayout: (handle, value) => {
      setPenpotFlexLayout(handle, value);
      return [];
    },
    setFlexChild: (handle, parent, value) => {
      setPenpotFlexChild(handle, parent, value);
      return [];
    },
    setCorner: (handle, value) => {
      applyCorner(handle, value);
      return [];
    },
    setConstraints: (handle, value) => {
      // `constraintsHorizontal`/`constraintsVertical` live on penpot's `ShapeBase`.
      handle.constraintsHorizontal = neutralConstraintToPenpotHorizontal(value.horizontal);
      handle.constraintsVertical = neutralConstraintToPenpotVertical(value.vertical);
      return [];
    },
    setLayoutGrids: (handle, value) => {
      // Penpot's layout-grid overlay is a `Board`'s `guides` array. Only a board
      // carries them — a non-board shape has no faithful surface, so degrade
      // honestly (mirrors the `line`-create gap) rather than dropping silently.
      if (handle.type !== 'board') {
        throw new Unavailable('node.autoLayoutGrid', 'penpot', `layout grids require a board; got shape type "${handle.type}"`);
      }
      handle.guides = neutralLayoutGridsToPenpotGuides(value);
      return [];
    },
    setComponentProperty: (_handle, defId, _value) => {
      // Honest degrade: penpot's plugin API has NO per-instance component/variant
      // property setter — its variant surface is library-granularity + position-keyed
      // (`LibraryVariantComponent.setVariantProperty(pos, value)`), not a per-Shape
      // `setProperties`. So a neutral per-instance write can't map faithfully. The
      // penpot FAÇADE already throws Unavailable for typed props before emitting an
      // op; a variant op reaching the penpot BACKEND degrades honestly here.
      throw new Unavailable(
        'node.componentProperties',
        'penpot',
        `no per-instance component-property setter for "${defId}" (penpot variant API is library-granularity, penpot#7518)`,
      );
    },
    remove: (handle) => {
      handle.remove();
    },

    assertNodeKind: assertKnownNodeKind,
    // Handle-free, so the whole stream is refused before the first node is
    // made — which is what the atomic pre-flight is for.
    assertComponent: () => {
      throw new Unavailable('node.create.component', 'penpot', 'penpot exposes no component model to a plugin');
    },
    assertComponentSet: () => {
      throw new Unavailable('node.create.componentSet', 'penpot', 'penpot exposes no variant model to a plugin');
    },
    assertInstance: () => {
      throw new Unavailable('node.create.instance', 'penpot', 'penpot exposes no component model to a plugin');
    },
    assertPlacement: (_index) => {},
    assertGroup: (_count, _index) => {},
    assertUngroup: () => {},
    assertScalar: (prop, value) => {
      // Prop-NAME allowlist: `clipContent` is board-only; whether the TARGET is a
      // board is a live-handle fact, so that guard fires at apply (see
      // setClipContent), not here — everything else resolves-or-throws its writer.
      if (prop !== 'clipContent') scalarSetter(prop);
      // Prop-VALUE domain (mirrors the mutator's value throw — blendMode's neutral 16).
      assertScalarValue('penpot', prop, value);
    },
    assertFills: (paints) => {
      // Run the converter and DISCARD — throws the same typed error the write
      // path throws (bad hex → InvalidPaintError), no node touched.
      for (const paint of paints) penpotConverter.paintToHost(paint);
    },
    assertStrokes: (strokes) => {
      // Mirror setStrokes: run the converter per stroke and DISCARD — throws the same
      // typed error the write path would (an unreadable construct); a dash-preset
      // collapse is a SOFT degrade reported at apply, NOT a pre-flight throw.
      for (const s of strokes) penpotConverter.strokeToHost(s);
    },
    assertEffects: (effects) => {
      // Mirror setEffects: run the partition and DISCARD — throws the SAME typed
      // Unavailable the write path would (a backgroundBlur, or a >1-blur set), so a
      // stream with an unmappable effect is rejected before any node materializes.
      partitionPenpotEffects(effects);
    },
    assertText: (_characters) => {},
    assertImageProperties: () => {
      throw new Unavailable(
        'node.imageAdjust',
        'penpot',
        'Penpot exposes no image adjustment/crop/tile surface through stable media identity',
      );
    },
    assertFlexLayout: assertPenpotFlexLayout,
    assertFlexChild: assertPenpotFlexChild,
    assertCorner: (_value) => {
      // corner is always mappable on penpot (uniform borderRadius + per-corner) — no degrade.
    },
    assertConstraints: (_value: Constraints) => {
      // penpot's per-axis constraints are the neutral 5-value model 1:1 — always mappable.
    },
    assertLayoutGrids: (value: NeutralLayoutGrid[]) => {
      // Run the (outbound-total) converter and DISCARD — throws the same
      // InvalidPaintError on a malformed grid color the write path would. The
      // board-only handle check surfaces at apply (no handle in pre-flight),
      // matching the setComponentProperty non-instance pattern.
      neutralLayoutGridsToPenpotGuides(value);
    },
    assertComponentProperty: (defId, _value) => {
      // Mirror setComponentProperty: penpot has no per-instance setter → the whole
      // stream degrades in pre-flight, before any node is touched (never a partial).
      throw new Unavailable(
        'node.componentProperties',
        'penpot',
        `no per-instance component-property setter for "${defId}" (penpot variant API is library-granularity, penpot#7518)`,
      );
    },
    assertTarget: (handle, op) => {
      if (op.kind === 'set-scalar' && op.prop === 'clipContent' && handle.type !== 'board') {
        throw new Unavailable('node.clipContent', 'penpot', `clipContent requires a board; got shape type "${handle.type}"`);
      }
      if (op.kind === 'set-layout-grids' && handle.type !== 'board') {
        throw new Unavailable('node.autoLayoutGrid', 'penpot', `layout grids require a board; got shape type "${handle.type}"`);
      }
      if (op.kind === 'set-text' && handle.type !== 'text') {
        throw new Unavailable('text.setCharacters', 'penpot', `characters require a text shape; got "${handle.type}"`);
      }
      if (op.kind === 'set-flex-layout') currentPenpotBoard(handle);
      if (op.kind === 'ungroup' && handle.type !== 'group') {
        throw new Unavailable('node.ungroup', 'penpot', `ungroup requires a group; got "${handle.type}"`);
      }
    },
    checkpoint: checkpointPenpotShape,
    restore: restorePenpotShape,

    resolveExisting: async (id) => {
      const page = penpot.currentPage;
      if (page === null) return null;
      return page.getShapeById(String(id));
    },
    hydrate: async (ids) => {
      const out = new Map<NodeId, NodeSnapshot>();
      const page = penpot.currentPage;
      if (page === null) return out;
      for (const id of ids) {
        const shape = page.getShapeById(String(id));
        if (shape) out.set(id, toSnapshot(id, shape));
      }
      return out;
    },
    selection: async () => penpot.selection.map((s) => nodeId(s.id)),
    newId: () => nodeId(`penpot-tmp-${++tmp}`),
  };
}
