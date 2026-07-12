import { type CornerRadius, type NodeId, type NodeKind, type NodeSnapshot, nodeId } from '../../ir/operation';
import type { Constraints } from '../../constraints';
import type { LayoutGrid } from '../../layoutGrid';
import { hexToGlazeRGBA } from '../../convert/glaze/color';
import type { RichNodeSnapshot } from '../../ir/read';
import { assertNeutralBlendMode, type BlendMode } from '../../blendMode';
import { type Capabilities, type Capability } from '../../capabilities';
import type { Paint } from '../../paint';
import { Unavailable } from '../../errors';
import { supportFor } from '../../capabilities/descriptor';
import { assertScalarValue } from '../scalarValue';
import { glazeConverter } from '../../convert/glaze';
import type { GlazeCornerRadius, GlazeFill, GlazeRichNode, GlazeHandle, GlazeSurface } from './surface';
import type { HostAdapter } from '../HostAdapter';

/**
 * glaze is a DEFERRED / async-command host: every write is an awaited
 * `surface.*` command, not a live-handle mutation. So — unlike the figma/penpot
 * adapters, which mutate immediately — this adapter's `createNode` / `set*` /
 * `remove` members BUFFER into a {@link GlazeHandle} during the engine's SYNC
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
 * The five neutral `NodeKind`s are glaze's native node types 1:1 (identity map),
 * so every kind is creatable — `assertNodeKind` never throws. Kept as a
 * validator hook (not inlined away) so a future non-native neutral kind has an
 * obvious place to degrade.
 */
const assertKnownNodeKind = (_kind: NodeKind): void => {
  // identity map — all neutral kinds are native glaze kinds; nothing to reject.
};

type ScalarValue = number | string | boolean;

/** The glaze ECS components a scalar can route into. */
type ScalarComponent = 'transform' | 'appearance' | 'children';

/**
 * Mappable scalar prop → the glaze COMPONENT + key it writes. The Record's keys
 * are the SOLE source of truth for "which scalars have a faithful glaze
 * COMPONENT mapping": positional/size in `transform`, display flags + blend mode
 * in `appearance`, clip toggle in `children`. (`name` is NOT here — it's a
 * node-LEVEL field, not a component; see {@link applyScalar}.) `blendMode` is an
 * identity string (the neutral 16 ⊆ glaze's `AppearanceComponent.blendMode` set,
 * so no converter). `scalarRoute` resolves a component route or throws so the
 * validate pass and the apply pass share the exact same allowlist and error.
 */
const SCALAR_ROUTING: Record<string, { component: ScalarComponent; key: string }> = {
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
};

/**
 * Resolve a component-backed scalar's glaze route, or throw the honest degrade
 * for a genuinely-unmapped scalar (`characters`). `name` never reaches here — it's
 * intercepted as a node-level field first.
 */
const scalarRoute = (prop: string): { component: ScalarComponent; key: string } => {
  const route = SCALAR_ROUTING[prop];
  if (route) return route;
  throw new Unavailable('node.' + prop, 'glaze', `scalar "${prop}" has no faithful glaze mapping yet`);
};

const applyScalar = (handle: GlazeHandle, prop: string, value: ScalarValue): void => {
  // `name` is a node-LEVEL field (glaze's `InsertNodeInput.node` carries a
  // top-level `name`), NOT a component — buffer it onto the handle so flush can
  // carry it through `insertNode`. A real, faithful mapping; never dropped.
  if (prop === 'name') {
    handle.name = String(value);
    return;
  }
  // `clipContent` writes the `children` component. The SDK's glaze create-surface
  // models `frame` as its only container kind, so a clipContent write targets a
  // frame; native glaze would drop a `children` update on a non-frame node, so we
  // throw a typed Unavailable instead (never silent). Container-ness is a
  // live-handle fact, so this fires at apply — `assertScalar` passes pre-flight.
  if (prop === 'clipContent' && handle.nodeKind !== 'frame') {
    throw new Unavailable('node.clipContent', 'glaze', `clipContent requires a frame; got "${handle.nodeKind}"`);
  }
  // `blendMode` is an identity string (neutral 16 ⊆ glaze's set), but an out-of-16
  // value has no faithful target — validate before buffering (never a silent write).
  if (prop === 'blendMode') assertNeutralBlendMode('glaze', value);
  const route = scalarRoute(prop); // reject genuinely-unmapped scalars (characters)
  const bucket = (handle.components[route.component] ??= {});
  bucket[route.key] = value;
};

/** Build a glaze fill item from a neutral paint — carries the paint-level opacity onto the Fill wrapper. */
const toGlazeFill = (paint: Paint): Record<string, unknown> => ({
  paint: glazeConverter.paintToHost(paint).value,
  opacity: paint.opacity ?? 1,
  visible: true,
});

/**
 * Build the glaze `layoutGrids` component bag from the neutral grids — the only
 * per-grid conversion is the color (neutral hex → `GlazeRGBA`); pattern /
 * alignment / count / size / gutter / margin are glaze's names 1:1. Throws
 * `InvalidPaintError` on a malformed hex (never a silent drop).
 */
const toGlazeLayoutGrids = (grids: readonly LayoutGrid[]): Record<string, unknown> => ({
  grids: grids.map((g) => ({ ...g, color: hexToGlazeRGBA(g.color) })),
});

const applyCorner = (handle: GlazeHandle, value: CornerRadius): void => {
  handle.components.cornerRadius =
    typeof value === 'number'
      ? { radius: value }
      : { topLeft: value[0], topRight: value[1], bottomRight: value[2], bottomLeft: value[3] };
};

// ---------------------------------------------------------------------------
// Reads + capability profile.
// ---------------------------------------------------------------------------

/** A raw glaze snapshot (from {@link GlazeSurface.getNodeSnapshot}) → the neutral {@link NodeSnapshot}. */
const toSnapshot = (
  id: NodeId,
  s: NonNullable<ReturnType<GlazeSurface['getNodeSnapshot']>>,
): NodeSnapshot => ({
  id,
  // glaze node types ARE the neutral kinds 1:1; a localized cast keeps the read
  // path honestly typed without a per-type map (a non-neutral glaze type would
  // surface downstream, not here).
  kind: s.type as NodeKind,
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

/** A glaze corner bag → the neutral {@link CornerRadius} (uniform number OR `[tl,tr,br,bl]`). */
const toNeutralCorner = (c: GlazeCornerRadius | undefined): CornerRadius => {
  if (c === undefined) return 0;
  if ('radius' in c) return c.radius;
  return [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft];
};

/**
 * A glaze fill wrapper → a neutral {@link Paint}. `glazeConverter.paintToNeutral`
 * reads the paint (throwing a typed {@link Unavailable} for an unreadable type —
 * the never-silent read degrade); the fill-level opacity folds onto the neutral
 * paint's optional `opacity`.
 */
const toNeutralFill = (f: GlazeFill): Paint => {
  const paint = glazeConverter.paintToNeutral(f.paint);
  return f.opacity === undefined ? paint : { ...paint, opacity: f.opacity };
};

/**
 * A raw {@link GlazeRichNode} → the neutral {@link RichNodeSnapshot}. Fills /
 * strokes / effects route through the host→neutral converters, so an unmappable
 * host paint / gradient stroke / effect throws a typed {@link Unavailable} at the
 * READ boundary — never a silent drop.
 */
const toRich = (g: GlazeRichNode): RichNodeSnapshot => ({
  id: nodeId(g.id),
  kind: g.type as NodeKind,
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
  strokes: g.strokes.map((s) => glazeConverter.strokeToNeutral(s)),
  cornerRadius: toNeutralCorner(g.cornerRadius),
  effects: g.effects.map((e) => glazeConverter.effectToNeutral(e)),
  blendMode: g.blendMode as BlendMode,
  parentId: g.parentId === null ? null : nodeId(g.parentId),
  childrenIds: g.childrenIds.map((id) => nodeId(id)),
  ...(g.characters !== undefined ? { characters: g.characters } : {}),
  ...(g.renderedBounds !== undefined ? { renderedBounds: g.renderedBounds } : {}),
  // Component/variant properties pass straight through — `GlazeRichNode` already
  // carries the neutral `{ type, value }` shape (the host resolved def types +
  // active-variant axes before crossing), so no per-property conversion here.
  ...(g.variantProperties !== undefined ? { variantProperties: g.variantProperties } : {}),
  ...(g.componentProperties !== undefined ? { componentProperties: g.componentProperties } : {}),
});

/**
 * glaze's capability profile, derived from the ONE per-host support table in the
 * descriptor (never a parallel list). `map` → native, `emulate`/`degrade` →
 * emulated, `unavailable`/unknown → none (and `has === false`).
 */
const glazeCapabilities = (): Capabilities => {
  const support = (c: Capability) => supportFor(String(c), 'glaze');
  return {
    host: 'glaze',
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
 * The ONLY glaze-specific backend code. Buffers every mutation into a
 * {@link GlazeHandle} during the engine's sync apply pass; `flush` drains the
 * buffered handles into awaited `surface.*` commands. A degrade we lack a
 * mapping for surfaces a typed {@link Unavailable} — never a silent no-op.
 */
export function glazeAdapter(surface: GlazeSurface): HostAdapter<GlazeHandle> {
  let counter = 0;

  /**
   * Drain a handle's buffered DESIGN component-property writes through the
   * dedicated `surface.setInstanceProperty` (one call per `defId → value`). Shared
   * by the new- and existing-node flush paths so an instance created + configured
   * in one stream, or an existing instance re-configured, both land the same way.
   */
  const drainComponentProperties = async (id: string, handle: GlazeHandle): Promise<void> => {
    if (!handle.componentProperties) return;
    for (const [defId, value] of Object.entries(handle.componentProperties)) {
      const r = await surface.setInstanceProperty({ nodeId: id, defId, value });
      if (!r.ok) throw new Unavailable('flush', 'glaze', r.error?.message ?? 'setInstanceProperty failed');
    }
  };

  return {
    host: 'glaze',
    capabilities: glazeCapabilities(),

    // --- buffer only (no surface call until flush) ---
    createNode: (kind) => ({ refKind: 'new', nodeKind: kind, components: {} }),
    setScalar: (handle, prop, value) => {
      applyScalar(handle, prop, value);
      return [];
    },
    setFills: (handle, paints) => {
      // toGlazeFill runs glazeConverter.paintToHost — total for glaze (solid +
      // linear + native radial), so no throw here and no soft degrades; discards to `h.fills`.
      handle.fills = paints.map(toGlazeFill);
      return [];
    },
    setStrokes: (handle, strokes) => {
      // glaze is the one host with a real stroke conversion — never throws, never degrades.
      handle.strokes = strokes.map((s): Record<string, unknown> => ({ ...glazeConverter.strokeToHost(s).value }));
      return [];
    },
    setEffects: (handle, effects) => {
      // glaze mirrors @repo/paint's Effect 1:1 (effectToHost is total) — never
      // throws, never degrades; buffered to `handle.effects` and flushed on the
      // insertNode component bag (NEW node) or refused as a replace (existing node).
      handle.effects = effects.map((e): Record<string, unknown> => ({ ...glazeConverter.effectToHost(e).value }));
      return [];
    },
    setCorner: (handle, value) => {
      applyCorner(handle, value);
      return [];
    },
    setConstraints: (handle, value) => {
      // Route through the generic component path: buffer the `constraints`
      // component bag; flush lands it via `insertNode` (new) / `updateComponent`
      // (existing). glaze has the native per-axis component — no degrade.
      handle.components.constraints = { horizontal: value.horizontal, vertical: value.vertical };
      return [];
    },
    setLayoutGrids: (handle, value) => {
      // Buffer the `layoutGrids` component (whole-array replace); flush lands it
      // via `insertNode` (new) / `updateComponent` (existing). glaze has the
      // native layout-grid overlay component — no degrade.
      handle.components.layoutGrids = toGlazeLayoutGrids(value);
      return [];
    },
    setComponentProperty: (handle, defId, value) => {
      // Buffer the DESIGN component-property write — flush drains it through
      // `surface.setInstanceProperty` (NOT `updateComponent`; see the ECS-bag
      // naming-collision note on GlazeHandle.componentProperties). glaze has the
      // native typed model, so this never degrades.
      (handle.componentProperties ??= {})[defId] = value;
      return [];
    },
    remove: (handle) => {
      handle.removed = true;
    },

    // --- pure validators (mirror the mutators exactly) ---
    assertNodeKind: assertKnownNodeKind,
    assertScalar: (prop, value) => {
      // Prop-NAME allowlist: `name` is mappable (carried through `insertNode`'s
      // top-level name on a NEW node), so it must PASS the route check here (an
      // existing-node rename degrades honestly at flush). Everything else
      // resolves-or-throws its component route.
      if (prop !== 'name') scalarRoute(prop);
      // Prop-VALUE domain (mirrors applyScalar's value throw — blendMode's neutral 16).
      assertScalarValue('glaze', prop, value);
    },
    assertFills: (paints) => {
      // Run the converter and DISCARD — throws the same typed error the write
      // path throws (InvalidPaintError on bad hex), no handle touched.
      for (const paint of paints) toGlazeFill(paint);
    },
    assertStrokes: (strokes) => {
      // Mirror setStrokes: run the (total) converter and discard.
      for (const s of strokes) glazeConverter.strokeToHost(s);
    },
    assertEffects: (effects) => {
      // Mirror setEffects: run the (total) converter and discard. glaze maps every
      // neutral effect kind natively, so nothing to reject in pre-flight.
      for (const e of effects) glazeConverter.effectToHost(e);
    },
    assertCorner: (_value) => {
      // corner is always mappable on glaze (uniform radius + per-corner) — no degrade.
    },
    assertConstraints: (_value: Constraints) => {
      // glaze has the native per-axis constraint component — always mappable.
    },
    assertLayoutGrids: (value: LayoutGrid[]) => {
      // Mirror setLayoutGrids: run the converter and DISCARD — throws the same
      // InvalidPaintError on a malformed grid color, no handle touched. glaze has
      // the native layout-grid overlay component, so nothing else degrades.
      toGlazeLayoutGrids(value);
    },
    assertComponentProperty: (_defId, _value) => {
      // glaze has the native typed component-property model (setInstanceProperty) —
      // always mappable, nothing to reject in pre-flight.
    },
    assertTarget: (handle, op) => {
      if (op.kind === 'set-scalar' && op.prop === 'clipContent' && handle.nodeKind !== 'frame') {
        throw new Unavailable('node.clipContent', 'glaze', `clipContent requires a frame; got "${handle.nodeKind}"`);
      }
      if (handle.refKind !== 'existing') return;
      if (op.kind === 'set-scalar' && op.prop === 'name') {
        throw new Unavailable('rename', 'glaze', 'renaming an existing node is not yet wired');
      }
      if (op.kind === 'set-fills' || op.kind === 'set-strokes' || op.kind === 'set-effects') {
        throw new Unavailable(op.kind, 'glaze', `replacing ${op.kind.slice(4)} on an existing node is not yet wired`);
      }
    },

    // --- reads + identity ---
    resolveExisting: async (id) => {
      const s = surface.getNodeSnapshot(String(id));
      if (s === null) return null;
      // A pre-hydrated external ref: real id known from the start, components buffer empty.
      return { refKind: 'existing', realId: String(id), nodeKind: s.type as NodeKind, components: {} };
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
    newId: () => nodeId(`glaze-tmp-${++counter}`),

    // --- rich read port (R1): map GlazeRichNode → RichNodeSnapshot via the converters ---
    getNodeRich: async (id) => {
      const g = await surface.getNodeRich(String(id));
      return g === null ? null : toRich(g);
    },
    findAll: async (filter) => {
      const all = await surface.findAll();
      const rich = all.map(toRich);
      return filter ? rich.filter(filter) : rich;
    },
    getSelectionRich: async () => (await surface.getSelectionRich()).map(toRich),
    getPageRoot: async () => {
      const g = await surface.getPageRoot();
      return g === null ? null : toRich(g);
    },

    // --- deferred host: drain the buffered handles into awaited surface calls ---
    flush: async (ctx) => {
      for (const handle of ctx.values()) {
        if (handle.removed) {
          // The shared engine preserves removal tombstones through the deferred
          // flush. Existing nodes need an explicit remove command; a buffered new
          // node removed in the same commit is simply never inserted.
          const id = handle.realId;
          if (handle.refKind === 'existing' && id !== undefined) {
            const r = await surface.removeNode({ nodeIds: [id] });
            if (!r.ok) throw new Unavailable('flush', 'glaze', r.error?.message ?? 'removeNode failed');
          }
          continue;
        }

        if (handle.refKind === 'new') {
          // ONE insertNode carrying the node-level name plus the full component bag
          // (transform / appearance / cornerRadius) plus fills + strokes — glaze
          // materializes the node in a single command.
          const components: Record<string, unknown> = { ...handle.components };
          if (handle.fills) components.fills = handle.fills;
          if (handle.strokes) components.strokes = handle.strokes;
          if (handle.effects) components.effects = handle.effects;
          const r = await surface.insertNode({
            parentId: null,
            node: { type: handle.nodeKind, ...(handle.name !== undefined ? { name: handle.name } : {}), components },
          });
          if (!r.ok) throw new Unavailable('flush', 'glaze', r.error?.message ?? 'insertNode failed');
          handle.realId = r.data?.nodeId;
          if (handle.realId !== undefined) await drainComponentProperties(handle.realId, handle);
          continue;
        }

        // Existing node, not removed → apply buffered edits granularly:
        // one updateComponent per touched component, one insertCollectionItem per fill/stroke.
        const id = handle.realId;
        if (id === undefined) continue; // an 'existing' handle always carries realId; defensive
        if (handle.name !== undefined) {
          // No clean single-node rename exists in the injected surface
          // (`WorkspaceActions` has no `updateNode({ name })`; `renameSelection` is
          // pattern-based/multi). Degrade HONESTLY rather than silently drop — the
          // common NEW-node rename path IS wired (via `insertNode`'s top-level name).
          throw new Unavailable('rename', 'glaze', 'renaming an existing node is not yet wired');
        }
        for (const [component, patch] of Object.entries(handle.components)) {
          const r = await surface.updateComponent({ nodeId: id, key: component, patch });
          if (!r.ok) throw new Unavailable('flush', 'glaze', r.error?.message ?? 'updateComponent failed');
        }
        // `set-fills` / `set-strokes` mean REPLACE the whole collection — that's the
        // semantic everywhere else in the SDK. The injected surface exposes only
        // `insertCollectionItem` (APPEND) — no clear / replace / remove primitive —
        // so looping it on an EXISTING node would silently yield `existing + new`
        // (the wrong result). Degrade HONESTLY (mirrors the existing-node rename
        // just above) rather than appending silently. A NEW node is unaffected:
        // its fills/strokes ride the `insertNode` component bag, which IS a replace
        // onto a freshly-created empty node.
        if (handle.fills) {
          throw new Unavailable(
            'set-fills',
            'glaze',
            'replacing fills on an existing node is not yet wired (the surface exposes append only, which cannot express replace)',
          );
        }
        if (handle.strokes) {
          throw new Unavailable(
            'set-strokes',
            'glaze',
            'replacing strokes on an existing node is not yet wired (the surface exposes append only, which cannot express replace)',
          );
        }
        if (handle.effects) {
          throw new Unavailable(
            'set-effects',
            'glaze',
            'replacing effects on an existing node is not yet wired (the surface exposes append only, which cannot express replace)',
          );
        }
        await drainComponentProperties(id, handle);
      }
    },
    rollback: async (ctx) => {
      // A deferred flush can fail after earlier creates have materialized. Remove
      // every new handle that acquired a real id. Existing-node writes are hosted
      // by apps/web inside WorkspaceDoc.atomic, which restores them as one unit.
      const inserted = [...ctx.values()]
        .filter((handle) => handle.refKind === 'new' && handle.realId !== undefined)
        .map((handle) => handle.realId!);
      if (inserted.length === 0) return;
      const r = await surface.removeNode({ nodeIds: inserted });
      if (!r.ok) throw new Unavailable('rollback', 'glaze', r.error?.message ?? 'removeNode rollback failed');
    },
  };
}
