import { type CornerRadius, type NodeId, type NodeKind, type NodeSnapshot, nodeId } from '../../ir/operation';
import { type Capabilities, type Capability } from '../../capabilities';
import type { Paint } from '../../paint';
import { Unavailable } from '../../errors';
import { supportFor } from '../../capabilities/descriptor';
import { glazeConverter } from '../../convert/glaze';
import type { GlazeHandle, GlazeSurface } from './surface';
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

/**
 * Mappable scalar prop → the glaze COMPONENT + key it writes. The Record's keys
 * are the SOLE source of truth for "which scalars have a faithful glaze
 * component mapping": positional/size in `transform`, display flags in
 * `appearance`. `scalarRoute` resolves a route (or `null` for an
 * accepted-but-dropped scalar, or throws) so the validate pass and the apply
 * pass share the exact same allowlist and error.
 */
const SCALAR_ROUTING: Record<string, { component: 'transform' | 'appearance'; key: string }> = {
  x: { component: 'transform', key: 'x' },
  y: { component: 'transform', key: 'y' },
  width: { component: 'transform', key: 'width' },
  height: { component: 'transform', key: 'height' },
  rotation: { component: 'transform', key: 'rotation' },
  opacity: { component: 'appearance', key: 'opacity' },
  visible: { component: 'appearance', key: 'visible' },
  locked: { component: 'appearance', key: 'locked' },
};

/**
 * Scalars glaze ACCEPTS but cannot deliver through the injected operations
 * surface. `name` is a node-level field on a glaze node, but the surface exposes
 * no rename and `insertNode`'s node bag (as modeled here) carries no name — so
 * there is no faithful write path. Every created node carries a DEFAULT name, so
 * rejecting it would break every `create`; instead we accept it (never reject a
 * plain create) and drop it at flush rather than fabricate a write. A documented
 * gap, not a silent degrade of an arbitrary field.
 */
const DROPPED_SCALARS = new Set<string>(['name']);

/**
 * Resolve a scalar's glaze route: a component route, `null` for an
 * accepted-but-dropped scalar (name), or throw the honest degrade for an
 * unmapped scalar (blendMode / clipContent / characters).
 */
const scalarRoute = (prop: string): { component: 'transform' | 'appearance'; key: string } | null => {
  const route = SCALAR_ROUTING[prop];
  if (route) return route;
  if (DROPPED_SCALARS.has(prop)) return null;
  throw new Unavailable('node.' + prop, 'glaze', `scalar "${prop}" has no faithful glaze mapping yet`);
};

const applyScalar = (handle: GlazeHandle, prop: string, value: ScalarValue): void => {
  const route = scalarRoute(prop); // reject unmapped, drop accepted-but-undeliverable (name)
  if (route === null) return;
  const bucket = (handle.components[route.component] ??= {});
  bucket[route.key] = value;
};

/** Build a glaze fill item from a neutral paint — carries the paint-level opacity onto the Fill wrapper. */
const toGlazeFill = (paint: Paint): Record<string, unknown> => ({
  paint: glazeConverter.paintToHost(paint),
  opacity: paint.opacity ?? 1,
  visible: true,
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
  return {
    host: 'glaze',
    capabilities: glazeCapabilities(),

    // --- buffer only (no surface call until flush) ---
    createNode: (kind) => ({ refKind: 'new', nodeKind: kind, components: {} }),
    setScalar: (handle, prop, value) => {
      applyScalar(handle, prop, value);
    },
    setFills: (handle, paints) => {
      // toGlazeFill runs glazeConverter.paintToHost — total for glaze (solid +
      // linear + native radial), so no throw here; discards to `h.fills`.
      handle.fills = paints.map(toGlazeFill);
    },
    setStrokes: (handle, strokes) => {
      // glaze is the one host with a real stroke conversion — never throws.
      handle.strokes = strokes.map((s): Record<string, unknown> => ({ ...glazeConverter.strokeToHost(s) }));
    },
    setCorner: (handle, value) => {
      applyCorner(handle, value);
    },
    remove: (handle) => {
      handle.removed = true;
    },

    // --- pure validators (mirror the mutators exactly) ---
    assertNodeKind: assertKnownNodeKind,
    assertScalar: (prop) => {
      scalarRoute(prop); // resolve-or-throw, discard the route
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
    assertCorner: (_value) => {
      // corner is always mappable on glaze (uniform radius + per-corner) — no degrade.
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

    // --- deferred host: drain the buffered handles into awaited surface calls ---
    flush: async (ctx) => {
      for (const handle of ctx.values()) {
        if (handle.removed) {
          // NOTE: the shared engine's `applyOne` deletes a removed ref from `ctx`
          // (`ctx.delete(op.ref)`), so a removed handle never actually reaches
          // flush today — this branch is defensive/forward-looking. When it does
          // apply, only an EXISTING node needs an explicit remove (a buffered NEW
          // node that was also removed simply never gets inserted).
          const id = handle.realId;
          if (handle.refKind === 'existing' && id !== undefined) {
            const r = await surface.removeNode({ nodeIds: [id] });
            if (!r.ok) throw new Unavailable('flush', 'glaze', r.error?.message ?? 'removeNode failed');
          }
          continue;
        }

        if (handle.refKind === 'new') {
          // ONE insertNode carrying the full component bag (transform / appearance
          // / cornerRadius) plus fills + strokes — glaze materializes the node in a
          // single command.
          const components: Record<string, unknown> = { ...handle.components };
          if (handle.fills) components.fills = handle.fills;
          if (handle.strokes) components.strokes = handle.strokes;
          const r = await surface.insertNode({ parentId: null, node: { type: handle.nodeKind, components } });
          if (!r.ok) throw new Unavailable('flush', 'glaze', r.error?.message ?? 'insertNode failed');
          handle.realId = r.data?.nodeId;
          continue;
        }

        // Existing node, not removed → apply buffered edits granularly:
        // one updateComponent per touched component, one insertCollectionItem per fill/stroke.
        const id = handle.realId;
        if (id === undefined) continue; // an 'existing' handle always carries realId; defensive
        for (const [component, patch] of Object.entries(handle.components)) {
          const r = await surface.updateComponent({ nodeId: id, key: component, patch });
          if (!r.ok) throw new Unavailable('flush', 'glaze', r.error?.message ?? 'updateComponent failed');
        }
        if (handle.fills) {
          for (const item of handle.fills) {
            const r = await surface.insertCollectionItem({ nodeId: id, collection: 'fills', item });
            if (!r.ok) throw new Unavailable('flush', 'glaze', r.error?.message ?? 'insertCollectionItem failed');
          }
        }
        if (handle.strokes) {
          for (const item of handle.strokes) {
            const r = await surface.insertCollectionItem({ nodeId: id, collection: 'strokes', item });
            if (!r.ok) throw new Unavailable('flush', 'glaze', r.error?.message ?? 'insertCollectionItem failed');
          }
        }
      }
    },
  };
}
