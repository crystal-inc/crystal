import { type CornerRadius, type NodeId, type NodeKind, type NodeSnapshot, nodeId } from '../../ir/operation';
import type { Constraints } from '../../constraints';
import type { LayoutGrid } from '../../layoutGrid';
import { hexToCrystalRGBA } from '../../convert/crystal/color';
import type { RichNodeSnapshot } from '../../ir/read';
import { assertNeutralBlendMode, type BlendMode } from '../../blendMode';
import type { Paint } from '../../paint';
import type { ImageNodePropertiesPatch } from '../../image';
import type { FlexChildLayoutConfig, FlexLayoutConfig } from '../../flexLayout';
import { Unavailable } from '../../errors';
import { assertScalarValue } from '../scalarValue';
import { crystalConverter } from '../../convert/crystal';
import type {
  CrystalCornerRadius,
  CrystalFill,
  CrystalRichNode,
  CrystalHandle,
  CrystalSurface,
  CrystalVariableHandle,
  CrystalVariableSetHandle,
} from './surface';
import { DEFAULTS } from '../../ir/createDefaults';
import { assertValidVariableValue } from '../../variable';
import { validatePrivatePluginDataEntry, validateSharedPluginDataEntry } from '@crystal/plugin-runtime';
import { assertValidPluginData } from '../../pluginData';
import type { HostAdapter } from '../HostAdapter';
import { createCrystalCapabilities } from './capabilities';

/**
 * crystal is a DEFERRED / async-command host: every write is an awaited
 * `surface.*` command, not a live-handle mutation. So — unlike the figma/penpot
 * adapters, which mutate immediately — this adapter's `createNode` / `set*` /
 * `remove` members BUFFER into a {@link CrystalHandle} during the engine's SYNC
 * apply pass, and `flush` translates the whole buffered stream into awaited
 * `surface.*` calls ONCE, after apply. Everything host-neutral (op dispatch,
 * atomic pre-flight, external-ref pre-hydration, commit) still lives in the
 * shared engine (`../engine.ts`); this adapter just buffers + flushes.
 */

// ---------------------------------------------------------------------------
// Single-source throwing checks.
//
// Each "what can this op NOT map?" decision lives in exactly ONE place below and
// is consumed by BOTH the engine's buffering apply path (via the `set*` members)
// and its pure read-only pre-flight (via the `assert*` members). The two passes
// therefore can never diverge.
// ---------------------------------------------------------------------------

/**
 * The five neutral `NodeKind`s are crystal's native node types 1:1 (identity map),
 * so every kind is creatable — `assertNodeKind` never throws. Kept as a
 * validator hook (not inlined away) so a future non-native neutral kind has an
 * obvious place to degrade.
 */
const assertKnownNodeKind = (_kind: NodeKind): void => {
  // identity map — all neutral kinds are native crystal kinds; nothing to reject.
};

type ScalarValue = number | string | boolean;

/** The crystal ECS components a scalar can route into. */
type ScalarComponent = 'transform' | 'appearance' | 'children';

/**
 * Mappable scalar prop → the crystal COMPONENT + key it writes. The Map's keys
 * are the SOLE source of truth for "which scalars have a faithful crystal
 * COMPONENT mapping": positional/size in `transform`, display flags + blend mode
 * in `appearance`, clip toggle in `children`. (`name` is NOT here — it's a
 * node-LEVEL field, not a component; see {@link applyScalar}.) `blendMode` is an
 * identity string (the neutral 16 ⊆ crystal's `AppearanceComponent.blendMode` set,
 * so no converter). `scalarRoute` resolves a component route or throws so the
 * validate pass and the apply pass share the exact same allowlist and error.
 *
 * A `Map` rather than the plain object it used to be, and this host had the
 * worst version of the defect. `op.prop` is type-checked by `validateOps` and
 * never checked for MEMBERSHIP, so `"toString"` indexed straight through to
 * `Object.prototype` and returned a `Function`. `if (route)` is truthy for a
 * function, so the `Unavailable` below never fired — and because a function has
 * neither `.component` nor `.key`, the value was written into a component named
 * by the STRING `"undefined"`, under a key of the same name. Not a dropped
 * write: real data, in a fabricated place. The atomic pre-flight resolves
 * through this same table, so both passes agreed on that answer, which is
 * precisely the guarantee two passes exist to provide.
 */
const SCALAR_ROUTING: ReadonlyMap<string, { component: ScalarComponent; key: string }> = new Map(
  Object.entries({
    x: { component: 'transform', key: 'x' },
    y: { component: 'transform', key: 'y' },
    width: { component: 'transform', key: 'width' },
    height: { component: 'transform', key: 'height' },
    rotation: { component: 'transform', key: 'rotation' },
    opacity: { component: 'appearance', key: 'opacity' },
    visible: { component: 'appearance', key: 'visible' },
    locked: { component: 'appearance', key: 'locked' },
    blendMode: { component: 'appearance', key: 'blendMode' },
    clipContent: { component: 'children', key: 'clipContent' },
  } satisfies Record<string, { component: ScalarComponent; key: string }>),
);

/**
 * Resolve a component-backed scalar's crystal route, or throw the honest degrade
 * for a genuinely-unmapped scalar (`characters`). `name` never reaches here — it's
 * intercepted as a node-level field first.
 */
const scalarRoute = (prop: string): { component: ScalarComponent; key: string } => {
  const route = SCALAR_ROUTING.get(prop);
  if (route !== undefined) return route;
  throw new Unavailable('node.' + prop, 'crystal', `scalar "${prop}" has no faithful crystal mapping yet`);
};

const applyScalar = (handle: CrystalHandle, prop: string, value: ScalarValue): void => {
  // `name` is a node-LEVEL field (crystal's `InsertNodeInput.node` carries a
  // top-level `name`), NOT a component — buffer it onto the handle so flush can
  // carry it through `insertNode`. A real, faithful mapping; never dropped.
  if (prop === 'name') {
    handle.name = String(value);
    return;
  }
  // `clipContent` writes the `children` component. The SDK's crystal create-surface
  // models `frame` as its only container kind, so a clipContent write targets a
  // frame; native crystal would drop a `children` update on a non-frame node, so we
  // throw a typed Unavailable instead (never silent). Container-ness is a
  // live-handle fact, so this fires at apply — `assertScalar` passes pre-flight.
  if (prop === 'clipContent' && handle.nodeKind !== 'frame') {
    throw new Unavailable('node.clipContent', 'crystal', `clipContent requires a frame; got "${handle.nodeKind}"`);
  }
  // `blendMode` is an identity string (neutral 16 ⊆ crystal's set), but an out-of-16
  // value has no faithful target — validate before buffering (never a silent write).
  if (prop === 'blendMode') assertNeutralBlendMode('crystal', value);
  const route = scalarRoute(prop); // reject genuinely-unmapped scalars (characters)
  const bucket = (handle.components[route.component] ??= {});
  bucket[route.key] = value;
};

/** Build a crystal fill item from a neutral paint — carries the paint-level opacity onto the Fill wrapper. */
const toCrystalFill = (paint: Paint): CrystalFill => ({
  paint: crystalConverter.paintToHost(paint).value,
  opacity: paint.opacity ?? 1,
  visible: true,
});

/**
 * Build the crystal `layoutGrids` component bag from the neutral grids — the only
 * per-grid conversion is the color (neutral hex → `CrystalRGBA`); pattern /
 * alignment / count / size / gutter / margin are crystal's names 1:1. Throws
 * `InvalidPaintError` on a malformed hex (never a silent drop).
 */
const toCrystalLayoutGrids = (grids: readonly LayoutGrid[]): Record<string, unknown> => ({
  grids: grids.map((g) => ({ ...g, color: hexToCrystalRGBA(g.color) })),
});

const applyCorner = (handle: CrystalHandle, value: CornerRadius): void => {
  handle.components.cornerRadius =
    typeof value === 'number'
      ? { radius: value }
      : { topLeft: value[0], topRight: value[1], bottomRight: value[2], bottomLeft: value[3] };
};

const applyImageProperties = (handle: CrystalHandle, value: ImageNodePropertiesPatch): void => {
  const patch = (handle.components.image ??= {});
  if (value.fit !== undefined) patch.fit = value.fit;
  if (value.adjustments !== undefined) {
    patch.adjustments = value.adjustments === null ? undefined : { ...value.adjustments };
  }
  if (value.cropTransform !== undefined) {
    patch.cropTransform = value.cropTransform === null ? undefined : [...value.cropTransform];
  }
  if (value.tileScale !== undefined) patch.tileScale = value.tileScale === null ? undefined : value.tileScale;
};

const applyFlexLayout = (handle: CrystalHandle, value: FlexLayoutConfig | null): void => {
  const children = (handle.components.children ??= {});
  // crystal's `ChildrenComponent.layout` is `LayoutConfig | null`, so removing a
  // layout is a real value rather than a component that has to be deleted.
  children.layout = value === null ? null : { ...value };
};

const applyFlexChild = (handle: CrystalHandle, value: FlexChildLayoutConfig): void => {
  handle.components.layoutChild = { ...value };
};

// ---------------------------------------------------------------------------
// Reads + capability profile.
// ---------------------------------------------------------------------------

/** A raw crystal snapshot (from {@link CrystalSurface.getNodeSnapshot}) → the neutral {@link NodeSnapshot}. */
const toSnapshot = (id: NodeId, s: NonNullable<ReturnType<CrystalSurface['getNodeSnapshot']>>): NodeSnapshot => ({
  id,
  kind: s.type,
  x: s.x,
  y: s.y,
  width: s.width,
  height: s.height,
  rotation: s.rotation,
  name: s.name,
  opacity: s.opacity,
  visible: s.visible,
  locked: s.locked,
});

/** A crystal corner bag → the neutral {@link CornerRadius} (uniform number OR `[tl,tr,br,bl]`). */
const toNeutralCorner = (c: CrystalCornerRadius | undefined): CornerRadius => {
  if (c === undefined) return 0;
  if ('radius' in c) return c.radius;
  return [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft];
};

/**
 * A crystal fill wrapper → a neutral {@link Paint}. `crystalConverter.paintToNeutral`
 * reads the paint (throwing a typed {@link Unavailable} for an unreadable type —
 * the never-silent read degrade); the fill-level opacity folds onto the neutral
 * paint's optional `opacity`.
 */
const toNeutralFill = (f: CrystalFill): Paint => {
  const paint = crystalConverter.paintToNeutral(f.paint);
  return f.opacity === undefined ? paint : { ...paint, opacity: f.opacity };
};

/**
 * A raw {@link CrystalRichNode} → the neutral {@link RichNodeSnapshot}. Fills /
 * strokes / effects route through the host→neutral converters, so an unmappable
 * host paint / gradient stroke / effect throws a typed {@link Unavailable} at the
 * READ boundary — never a silent drop.
 */
export const crystalRichNodeToNeutral = (g: CrystalRichNode): RichNodeSnapshot => ({
  id: nodeId(g.id),
  kind: g.type,
  x: g.x,
  y: g.y,
  width: g.width,
  height: g.height,
  rotation: g.rotation,
  name: g.name,
  opacity: g.opacity,
  visible: g.visible,
  locked: g.locked,
  fills: g.fills.map(toNeutralFill),
  strokes: g.strokes.map((s) => crystalConverter.strokeToNeutral(s)),
  cornerRadius: toNeutralCorner(g.cornerRadius),
  effects: g.effects.map((e) => crystalConverter.effectToNeutral(e)),
  blendMode: g.blendMode as BlendMode,
  parentId: g.parentId === null ? null : nodeId(g.parentId),
  childrenIds: g.childrenIds.map((id) => nodeId(id)),
  ...(g.characters !== undefined ? { characters: g.characters } : {}),
  ...(g.renderedBounds !== undefined ? { renderedBounds: g.renderedBounds } : {}),
  // Component/variant properties pass straight through — `CrystalRichNode` already
  // carries the neutral `{ type, value }` shape (the host resolved def types +
  // active-variant axes before crossing), so no per-property conversion here.
  ...(g.variantProperties !== undefined ? { variantProperties: g.variantProperties } : {}),
  ...(g.componentProperties !== undefined ? { componentProperties: g.componentProperties } : {}),
});

/**
 * The ONLY crystal-specific backend code. Buffers every mutation into a
 * {@link CrystalHandle} during the engine's sync apply pass; `flush` drains the
 * buffered handles into awaited `surface.*` commands. A degrade we lack a
 * mapping for surfaces a typed {@link Unavailable} — never a silent no-op.
 */
export function crystalAdapter(
  surface: CrystalSurface,
): HostAdapter<CrystalHandle, CrystalVariableSetHandle, CrystalVariableHandle> {
  let counter = 0;

  /**
   * Drain a handle's buffered DESIGN component-property writes through the
   * dedicated `surface.setInstanceProperty` (one call per `defId → value`). Shared
   * by the new- and existing-node flush paths so an instance created + configured
   * in one stream, or an existing instance re-configured, both land the same way.
   */
  const drainComponentProperties = async (id: string, handle: CrystalHandle): Promise<void> => {
    if (!handle.componentProperties) return;
    for (const [defId, value] of Object.entries(handle.componentProperties)) {
      const r = await surface.setInstanceProperty({ nodeId: id, defId, value });
      if (!r.ok) throw new Unavailable('flush', 'crystal', r.error?.message ?? 'setInstanceProperty failed');
    }
  };

  return {
    host: 'crystal',
    capabilities: createCrystalCapabilities(),
    pluginData: {
      setPrivate: (handle, key, value) => {
        (handle.privatePluginData ??= new Map()).set(key, value);
      },
      setShared: (handle, namespace, key, value) => {
        (handle.sharedPluginData ??= new Map()).set(`${namespace}\0${key}`, {
          namespace,
          key,
          value,
        });
      },
      assertPrivate: (key, value) => {
        if (!surface.pluginId)
          throw new Unavailable('pluginData.set', 'crystal', 'private plugin data requires an installed plugin identity');
        assertValidPluginData(
          validatePrivatePluginDataEntry({
            pluginId: surface.pluginId,
            key,
            value,
          }),
        );
      },
      assertShared: (namespace, key, value) => {
        assertValidPluginData(validateSharedPluginDataEntry({ namespace, key, value }));
      },
    },
    variables: {
      createSet: (name) => ({ name }),
      createVariable: (set, name, value) => ({ set, name, value }),
      removeSet: (set) => {
        set.removed = true;
      },
      assertSet: (_name) => {},
      assertVariable: (_name, value) => assertValidVariableValue(value),
    },

    // --- buffer only (no surface call until flush) ---
    createNode: (kind) => ({
      refKind: 'new',
      nodeKind: kind,
      components: {
        transform: {
          x: DEFAULTS[kind].x,
          y: DEFAULTS[kind].y,
          width: DEFAULTS[kind].width,
          height: DEFAULTS[kind].height,
          rotation: DEFAULTS[kind].rotation,
        },
      },
    }),
    placeNode: (handle, parent, index) => {
      handle.placement = { parent, ...(index === undefined ? {} : { index }) };
    },
    createComponent: () => ({
      // A frame, until a set adopts it. crystal has no component outside a set —
      // see `CrystalHandle.componentElect`, and the flush refusal that stops one
      // being left behind as a plain frame.
      refKind: 'new',
      nodeKind: 'component',
      components: {},
      componentElect: true,
    }),
    createComponentSet: (variants, parent, index) => {
      const wrong = variants.find((variant) => variant.nodeKind !== 'component');
      if (wrong !== undefined) {
        throw new Unavailable(
          'node.create.componentSet',
          'crystal',
          `a component set combines components; got "${wrong.nodeKind}"`,
        );
      }
      const set: CrystalHandle = {
        refKind: 'new',
        nodeKind: 'componentSet',
        components: {},
        componentVariants: [...variants],
        placement: { parent, ...(index === undefined ? {} : { index }) },
      };
      for (const variant of variants) variant.adoptedBy = set;
      return set;
    },
    createInstance: (component) => {
      if (component.nodeKind !== 'component') {
        throw new Unavailable(
          'node.create.instance',
          'crystal',
          `an instance is made from a component; got "${component.nodeKind}"`,
        );
      }
      return { refKind: 'new', nodeKind: 'instance', components: {}, instanceOf: component };
    },
    groupNodes: (handles, parent, index) => ({
      refKind: 'new',
      nodeKind: 'group',
      components: {},
      groupMembers: [...handles],
      placement: { parent, ...(index === undefined ? {} : { index }) },
    }),
    ungroup: (handle) => {
      if (handle.nodeKind !== 'group') {
        throw new Unavailable('node.ungroup', 'crystal', `ungroup requires a group; got "${handle.nodeKind}"`);
      }
      handle.ungrouped = true;
    },
    setScalar: (handle, prop, value) => {
      applyScalar(handle, prop, value);
      return [];
    },
    setFills: (handle, paints) => {
      // toCrystalFill runs crystalConverter.paintToHost — total for every neutral
      // paint kind, so no throw here and no soft degrades; buffers to `h.fills`.
      handle.fills = paints.map(toCrystalFill);
      return [];
    },
    setStrokes: (handle, strokes) => {
      // crystal is the one host with a real stroke conversion — never throws, never degrades.
      handle.strokes = strokes.map((s) => crystalConverter.strokeToHost(s).value);
      return [];
    },
    setEffects: (handle, effects) => {
      // crystal mirrors @repo/paint's Effect 1:1 (effectToHost is total) — never
      // throws, never degrades; buffered to `handle.effects` and flushed on the
      // insertNode component bag or through exact collection replacement.
      handle.effects = effects.map((e) => crystalConverter.effectToHost(e).value);
      return [];
    },
    setText: (handle, characters) => {
      if (handle.nodeKind !== 'text') {
        throw new Unavailable(
          'text.setCharacters',
          'crystal',
          `characters require a text node; got "${handle.nodeKind}"`,
        );
      }
      handle.characters = characters;
      return [
        {
          field: 'textStructure',
          from: 'structured text',
          to: 'plain text replacement',
          reason: 'setTextContent intentionally replaces the structured document with one plain-text paragraph',
        },
      ];
    },
    setImageProperties: (handle, value) => {
      if (handle.nodeKind !== 'image') {
        throw new Unavailable(
          'node.imageAdjust',
          'crystal',
          `image properties require an image node; got "${handle.nodeKind}"`,
        );
      }
      applyImageProperties(handle, value);
      return [];
    },
    setFlexLayout: (handle, value) => {
      if (handle.nodeKind !== 'frame') {
        throw new Unavailable('node.autoLayoutFlex', 'crystal', `flex layout requires a frame; got "${handle.nodeKind}"`);
      }
      applyFlexLayout(handle, value);
      return [];
    },
    setFlexChild: (handle, _parent, value) => {
      applyFlexChild(handle, value);
      return [];
    },
    setCorner: (handle, value) => {
      applyCorner(handle, value);
      return [];
    },
    setConstraints: (handle, value) => {
      // Route through the generic component path: buffer the `constraints`
      // component bag; flush lands it via `insertNode` (new) / `updateComponent`
      // (existing). crystal has the native per-axis component — no degrade.
      handle.components.constraints = { horizontal: value.horizontal, vertical: value.vertical };
      return [];
    },
    setLayoutGrids: (handle, value) => {
      // Buffer the `layoutGrids` component (whole-array replace); flush lands it
      // via `insertNode` (new) / `updateComponent` (existing). crystal has the
      // native layout-grid overlay component — no degrade.
      handle.components.layoutGrids = toCrystalLayoutGrids(value);
      return [];
    },
    setComponentProperty: (handle, defId, value) => {
      // Buffer the DESIGN component-property write — flush drains it through
      // `surface.setInstanceProperty` (NOT `updateComponent`; see the ECS-bag
      // naming-collision note on CrystalHandle.componentProperties). crystal has the
      // native typed model, so this never degrades.
      (handle.componentProperties ??= {})[defId] = value;
      return [];
    },
    remove: (handle) => {
      handle.removed = true;
    },

    // --- pure validators (mirror the mutators exactly) ---
    assertNodeKind: assertKnownNodeKind,
    // crystal can make all three. Whether the handles given to a set are actually
    // components, and whether the one an instance is made from is one, are
    // handle facts — refused at apply with a typed Unavailable naming what
    // arrived, the same way `ungroup` refuses a non-group.
    assertComponent: () => {},
    assertComponentSet: (_count, _index) => {},
    assertInstance: () => {},
    assertPlacement: (_index) => {},
    assertGroup: (_count, _index) => {},
    assertUngroup: () => {},
    assertScalar: (prop, value) => {
      // Prop-NAME allowlist: `name` is a node-level write, so it bypasses the ECS
      // component routing table. Everything else resolves-or-throws its route.
      if (prop !== 'name') scalarRoute(prop);
      // Prop-VALUE domain (mirrors applyScalar's value throw — blendMode's neutral 16).
      assertScalarValue('crystal', prop, value);
    },
    assertFills: (paints) => {
      // Run the converter and DISCARD — throws the same typed error the write
      // path throws (InvalidPaintError on bad hex), no handle touched.
      for (const paint of paints) toCrystalFill(paint);
    },
    assertStrokes: (strokes) => {
      // Mirror setStrokes: run the (total) converter and discard.
      for (const s of strokes) crystalConverter.strokeToHost(s);
    },
    assertEffects: (effects) => {
      // Mirror setEffects: run the (total) converter and discard. crystal maps every
      // neutral effect kind natively, so nothing to reject in pre-flight.
      for (const e of effects) crystalConverter.effectToHost(e);
    },
    assertText: (_characters) => {},
    assertImageProperties: (_value) => {},
    assertFlexLayout: (_value) => {},
    assertFlexChild: (_value) => {},
    assertCorner: (_value) => {
      // corner is always mappable on crystal (uniform radius + per-corner) — no degrade.
    },
    assertConstraints: (_value: Constraints) => {
      // crystal has the native per-axis constraint component — always mappable.
    },
    assertLayoutGrids: (value: LayoutGrid[]) => {
      // Mirror setLayoutGrids: run the converter and DISCARD — throws the same
      // InvalidPaintError on a malformed grid color, no handle touched. crystal has
      // the native layout-grid overlay component, so nothing else degrades.
      toCrystalLayoutGrids(value);
    },
    assertComponentProperty: (_defId, _value) => {
      // crystal has the native typed component-property model (setInstanceProperty) —
      // always mappable, nothing to reject in pre-flight.
    },
    assertTarget: (handle, op) => {
      if (op.kind === 'set-scalar' && op.prop === 'clipContent' && handle.nodeKind !== 'frame') {
        throw new Unavailable('node.clipContent', 'crystal', `clipContent requires a frame; got "${handle.nodeKind}"`);
      }
      if (op.kind === 'set-text' && handle.nodeKind !== 'text') {
        throw new Unavailable(
          'text.setCharacters',
          'crystal',
          `characters require a text node; got "${handle.nodeKind}"`,
        );
      }
      if (op.kind === 'set-image-properties' && handle.nodeKind !== 'image') {
        throw new Unavailable(
          'node.imageAdjust',
          'crystal',
          `image properties require an image node; got "${handle.nodeKind}"`,
        );
      }
      if (op.kind === 'set-flex-layout' && handle.nodeKind !== 'frame') {
        throw new Unavailable('node.autoLayoutFlex', 'crystal', `flex layout requires a frame; got "${handle.nodeKind}"`);
      }
      if (op.kind === 'ungroup' && handle.nodeKind !== 'group') {
        throw new Unavailable('node.ungroup', 'crystal', `ungroup requires a group; got "${handle.nodeKind}"`);
      }
    },

    // --- reads + identity ---
    resolveExisting: async (id) => {
      const s = surface.getNodeSnapshot(String(id));
      if (s === null) return null;
      // A pre-hydrated external ref: real id known from the start, components buffer empty.
      return { refKind: 'existing', realId: String(id), nodeKind: s.type, components: {} };
    },
    hydrate: async (ids) => {
      const out = new Map<NodeId, NodeSnapshot>();
      for (const id of ids) {
        const s = surface.getNodeSnapshot(String(id));
        if (s) out.set(id, toSnapshot(id, s));
      }
      return out;
    },
    selection: async () => surface.getSelection().map((id) => nodeId(id)),
    newId: () => nodeId(`crystal-tmp-${++counter}`),

    // --- rich read port (R1): map CrystalRichNode → RichNodeSnapshot via the converters ---
    getNodeRich: async (id) => {
      const g = await surface.getNodeRich(String(id));
      return g === null ? null : crystalRichNodeToNeutral(g);
    },
    findAll: async (filter) => {
      const all = await surface.findAll();
      const rich = all.map(crystalRichNodeToNeutral);
      return filter ? rich.filter(filter) : rich;
    },
    getSelectionRich: async () => (await surface.getSelectionRich()).map(crystalRichNodeToNeutral),
    getPageRoot: async () => {
      const g = await surface.getPageRoot();
      return g === null ? null : crystalRichNodeToNeutral(g);
    },

    // --- deferred host: drain the buffered handles into awaited surface calls ---
    flush: async (ctx) => {
      const fail = (message: string): never => {
        throw new Unavailable('flush', 'crystal', message);
      };
      const requireId = (value: string | undefined, message: string): string => {
        if (value === undefined) throw new Unavailable('flush', 'crystal', message);
        return value;
      };
      /**
       * The component set a variant belongs to.
       *
       * Known by construction when this same commit made the set; read from the
       * host when the component was already there, because a variant's set is
       * its parent and nothing in the buffered handle says so.
       */
      const componentSetOf = async (component: CrystalHandle, variantId: string): Promise<string> => {
        if (component.adoptedBy !== undefined) return materialize(component.adoptedBy);
        const rich = await surface.getNodeRich(variantId);
        const parentId = rich?.parentId;
        if (parentId === null || parentId === undefined) {
          return fail(`component "${variantId}" is not inside a component set, so it has nothing to instance`);
        }
        return parentId;
      };

      /**
       * Put a node where it was asked to go, AFTER the command that made it.
       *
       * A component set and an instance are each made by a dedicated command
       * that takes no parent: a set is made where its variants already were, and
       * an instance where its position said. So a placement is a move
       * afterwards rather than an argument — one command, not two shapes for
       * every creating call.
       */
      const placeAfterCreation = async (
        handle: CrystalHandle,
        nodeId: string,
        parentId: string | null,
      ): Promise<void> => {
        if (handle.placement === undefined) return;
        const moved = await surface.moveNode({
          nodeId,
          newParentId: parentId,
          ...(handle.placement.index === undefined ? {} : { index: handle.placement.index }),
        });
        if (!moved.ok) fail(moved.error?.message ?? 'moveNode failed');
      };

      const materializing = new Set<CrystalHandle>();
      const materialize = async (handle: CrystalHandle): Promise<string> => {
        if (handle.realId !== undefined) return handle.realId;
        if (materializing.has(handle)) fail('cyclic node placement');
        materializing.add(handle);
        try {
          const parentId = handle.placement?.parent ? await materialize(handle.placement.parent) : null;
          if (handle.componentVariants) {
            const nodeIds = await Promise.all(handle.componentVariants.map(materialize));
            const result = await surface.createComponentSet({ nodeIds });
            if (!result.ok) fail(result.error?.message ?? 'createComponentSet failed');
            const setId = requireId(result.data?.setId, 'createComponentSet returned no set id');
            handle.realId = setId;
            await placeAfterCreation(handle, setId, parentId);
            return setId;
          }
          if (handle.instanceOf) {
            const variantId = await materialize(handle.instanceOf);
            const setId = await componentSetOf(handle.instanceOf, variantId);
            const transform = handle.components.transform as { x?: number; y?: number } | undefined;
            const result = await surface.createInstance({
              componentSetId: setId,
              variantId,
              position: { x: transform?.x ?? 0, y: transform?.y ?? 0 },
            });
            if (!result.ok) fail(result.error?.message ?? 'createInstance failed');
            const instanceId = requireId(result.data?.instanceId, 'createInstance returned no instance id');
            handle.realId = instanceId;
            await placeAfterCreation(handle, instanceId, parentId);
            return instanceId;
          }
          if (handle.componentElect && handle.adoptedBy === undefined) {
            // Never silent: crystal has no component that lives outside a set, so
            // a component nothing combined would land as a plain frame that
            // merely looks like one. Refusing names what the stream is missing.
            fail('a component exists only inside a component set on this host, and nothing combined this one');
          }
          if (handle.groupMembers) {
            const nodeIds = await Promise.all(handle.groupMembers.map(materialize));
            const result = await surface.groupNodes({
              nodeIds,
              parentId,
              ...(handle.placement?.index === undefined ? {} : { index: handle.placement.index }),
            });
            if (!result.ok) fail(result.error?.message ?? 'groupNodes failed');
            const nodeId = requireId(result.data?.nodeId, 'groupNodes returned no node id');
            handle.realId = nodeId;
            return nodeId;
          }
          const components = {
            ...handle.components,
            ...(handle.fills ? { fills: handle.fills } : {}),
            ...(handle.strokes ? { strokes: handle.strokes } : {}),
            ...(handle.effects ? { effects: handle.effects } : {}),
          };
          const result = await surface.insertNode({
            parentId,
            node: {
              // A component-elect is inserted as the FRAME it will be: crystal
              // has no standalone component node, and the set that adopts it
              // is what turns it into a variant.
              type: handle.componentElect ? 'frame' : handle.nodeKind,
              ...(handle.name === undefined ? {} : { name: handle.name }),
              components,
            },
            ...(handle.placement?.index === undefined ? {} : { index: handle.placement.index }),
          });
          if (!result.ok) fail(result.error?.message ?? 'insertNode failed');
          const nodeId = requireId(result.data?.nodeId, 'insertNode returned no node id');
          handle.realId = nodeId;
          return nodeId;
        } finally {
          materializing.delete(handle);
        }
      };

      for (const handle of ctx.nodes.values()) {
        if (!handle.removed || handle.groupMembers || handle.componentVariants) await materialize(handle);
      }

      for (const handle of ctx.nodes.values()) {
        if (handle.removed) {
          if (handle.realId !== undefined) {
            const result = await surface.removeNode({ nodeIds: [handle.realId] });
            if (!result.ok) fail(result.error?.message ?? 'removeNode failed');
          }
          continue;
        }
        const id = await materialize(handle);
        if (handle.refKind === 'existing' && handle.placement) {
          const parentId = handle.placement.parent ? await materialize(handle.placement.parent) : null;
          const result = await surface.moveNode({
            nodeId: id,
            newParentId: parentId,
            ...(handle.placement.index === undefined ? {} : { index: handle.placement.index }),
          });
          if (!result.ok) fail(result.error?.message ?? 'moveNode failed');
        }
        const needsPostCreateWrites =
          handle.refKind === 'existing' ||
          handle.groupMembers !== undefined ||
          handle.componentVariants !== undefined ||
          handle.instanceOf !== undefined;
        if (needsPostCreateWrites && handle.name !== undefined) {
          const result = await surface.updateNode({ nodeId: id, patch: { name: handle.name } });
          if (!result.ok) fail(result.error?.message ?? 'updateNode failed');
        }
        if (needsPostCreateWrites) {
          for (const [component, patch] of Object.entries(handle.components)) {
            const result = await surface.updateComponent({ nodeId: id, key: component, patch });
            if (!result.ok) fail(result.error?.message ?? 'updateComponent failed');
          }
          const replacements = [
            handle.fills ? { collection: 'fills' as const, items: handle.fills } : null,
            handle.strokes ? { collection: 'strokes' as const, items: handle.strokes } : null,
            handle.effects ? { collection: 'effects' as const, items: handle.effects } : null,
          ].filter((entry): entry is NonNullable<typeof entry> => entry !== null);
          for (const replacement of replacements) {
            const result = await surface.replaceCollectionItems({ nodeId: id, ...replacement });
            if (!result.ok) fail(result.error?.message ?? `replace ${replacement.collection} failed`);
          }
        }
        if (handle.characters !== undefined) {
          const result = await surface.setTextContent({ nodeId: id, text: handle.characters });
          if (!result.ok) fail(result.error?.message ?? 'setTextContent failed');
        }
        await drainComponentProperties(id, handle);
        for (const [key, value] of handle.privatePluginData ?? []) {
          const result = await surface.setPrivatePluginData({
            targetId: id,
            key,
            value,
          });
          if (!result.ok) fail(result.error?.message ?? 'setPrivatePluginData failed');
        }
        for (const { namespace, key, value } of handle.sharedPluginData?.values() ?? []) {
          const result = await surface.setSharedPluginData({
            targetId: id,
            namespace,
            key,
            value,
          });
          if (!result.ok) fail(result.error?.message ?? 'setSharedPluginData failed');
        }
        if (handle.ungrouped) {
          const result = await surface.ungroupNodes({ nodeIds: [id] });
          if (!result.ok) fail(result.error?.message ?? 'ungroupNodes failed');
        }
      }

      for (const set of ctx.variableSets.values()) {
        if (set.removed || set.realId !== undefined) continue;
        const result = await surface.createVariableSet({ name: set.name });
        if (!result.ok) fail(result.error?.message ?? 'createVariableSet failed');
        set.realId = requireId(result.data?.setId, 'createVariableSet returned no set id');
      }
      for (const variable of ctx.variables.values()) {
        if (variable.realId !== undefined || variable.set.removed) continue;
        const setId = requireId(variable.set.realId, 'variable set was not materialized');
        const result = await surface.createVariable({ setId, name: variable.name, value: variable.value });
        if (!result.ok) fail(result.error?.message ?? 'createVariable failed');
        variable.realId = requireId(result.data?.variableId, 'createVariable returned no variable id');
      }
    },
    rollback: async (ctx) => {
      // A deferred flush can fail after earlier creates have materialized. Remove
      // every new handle that acquired a real id. Existing-node writes are hosted
      // by apps/web inside WorkspaceDoc.atomic, which restores them as one unit.
      for (const handle of ctx.nodes.values()) {
        if (!handle.groupMembers || handle.realId === undefined) continue;
        await surface.ungroupNodes({ nodeIds: [handle.realId] });
      }
      const inserted = [...ctx.nodes.values()]
        .filter(
          (handle) => handle.refKind === 'new' && handle.groupMembers === undefined && handle.realId !== undefined,
        )
        .map((handle) => handle.realId!);
      if (inserted.length === 0) return;
      const r = await surface.removeNode({ nodeIds: inserted });
      if (!r.ok) throw new Unavailable('rollback', 'crystal', r.error?.message ?? 'removeNode rollback failed');
    },
  };
}
