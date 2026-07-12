import type { HostBackend } from './HostBackend';
import { type NodeId, type Operation } from '../ir/operation';
import { validateOps } from '../ir/validate';
import { routeSetOp } from '../ir/route';
import { Unavailable } from '../errors';
import type { DegradeDetail, DegradeWarning } from '../degrade';
import type { HostAdapter } from './HostAdapter';

/**
 * Build a {@link HostBackend} from a per-host {@link HostAdapter}. This is the
 * host-AGNOSTIC apply / pre-flight / commit engine — lifted out of the figma
 * backend so every host shares ONE copy. Adding a host = writing ONE adapter.
 *
 * `commit` reproduces the original figma flow generically:
 *   1. `validateOps` — structural verify (well-formed IR).
 *   2. `assertOne` over the WHOLE stream — read-only atomic pre-flight; a stream
 *      that degrades on a HANDLE-FREE decision (radial gradient, non-empty stroke,
 *      unmappable scalar) throws BEFORE the first mutation.
 *   3. pre-hydrate ALL external refs, run handle-dependent target assertions,
 *      and checkpoint immediate-host handles before the first mutation.
 *   4. apply every reversible write; defer removes until that pass succeeds.
 *   5. flush deferred hosts inside the same failure boundary.
 *   6. on failure: remove new nodes, invoke deferred compensation, and restore
 *      immediate-host checkpoints without masking the original error.
 */
export function createBackend<H>(adapter: HostAdapter<H>): HostBackend {
  const resolve = (ctx: Map<NodeId, H>, ref: NodeId): H => {
    const handle = ctx.get(ref);
    if (handle === undefined) {
      throw new Unavailable('node.resolve', adapter.host, `node "${String(ref)}" is not in this commit's context`);
    }
    return handle;
  };

  /** Stamp WHERE each soft loss happened (host + the node it landed against). */
  const enrich = (details: DegradeDetail[], ref: NodeId): DegradeWarning[] =>
    details.map((d) => ({ ...d, host: adapter.host, ref }));

  /**
   * Collapse warnings that describe the SAME landed loss (identical host + ref +
   * field + from + to). The standard recorder emits each write once, but custom IR
   * producers may still submit distinguishable ops that land the same conversion
   * loss. Structural key via JSON; a non-serializable payload (no producer emits one
   * today) falls back to keeping the warning rather than dropping it.
   */
  const dedupeLanded = (warnings: DegradeWarning[]): DegradeWarning[] => {
    const seen = new Set<string>();
    const out: DegradeWarning[] = [];
    for (const w of warnings) {
      let key: string;
      try {
        key = JSON.stringify([w.host, w.ref, w.field, w.from, w.to]);
      } catch {
        out.push(w); // unserializable → can't dedupe, keep it (never silently drop)
        continue;
      }
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(w);
    }
    return out;
  };

  /**
   * Apply ONE neutral {@link Operation} through the adapter, mutating `ctx`
   * (refs → live handles created earlier in this same commit, or pre-hydrated),
   * and RETURN the soft degrade warnings the op landed (enriched with host + ref;
   * empty when lossless). A `create` materializes + records the node, then applies
   * its resolved config's fields by routing each through the SAME `routeSetOp` SSOT
   * the set handlers use, accumulating their warnings. Exhaustive over the
   * `Operation` union — the `never` default fails compilation if a variant is added.
   */
  const applyOne = (ctx: Map<NodeId, H>, op: Operation): DegradeWarning[] => {
    switch (op.kind) {
      case 'create': {
        const handle = adapter.createNode(op.nodeKind);
        ctx.set(op.ref, handle);
        const warnings: DegradeWarning[] = [];
        for (const [field, value] of Object.entries(op.config)) {
          if (value === undefined) continue;
          warnings.push(...applyOne(ctx, routeSetOp(field, op.ref, value)));
        }
        return warnings;
      }
      case 'set-scalar':
        return enrich(adapter.setScalar(resolve(ctx, op.ref), op.prop, op.value), op.ref);
      case 'set-fills':
        return enrich(adapter.setFills(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-strokes':
        return enrich(adapter.setStrokes(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-effects':
        return enrich(adapter.setEffects(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-corner':
        return enrich(adapter.setCorner(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-constraints':
        return enrich(adapter.setConstraints(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-layout-grids':
        return enrich(adapter.setLayoutGrids(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-component-property':
        return enrich(adapter.setComponentProperty(resolve(ctx, op.ref), op.defId, op.value), op.ref);
      case 'remove':
        // Irreversible removals are applied in a final phase after every other
        // fallible mutation succeeds. Validation rejects later uses of the ref,
        // so deferring does not change observable stream semantics.
        return [];
      default: {
        const _never: never = op;
        throw new Unavailable('node.apply', adapter.host, `unhandled operation: ${JSON.stringify(_never)}`);
      }
    }
  };

  /**
   * PURE, READ-ONLY pre-flight: throw EXACTLY what {@link applyOne} would throw
   * for this op WITHOUT touching the host or `ctx`. Mirrors the apply dispatch
   * 1:1 and shares its throwing decisions (the adapter's `assert*` + `routeSetOp`)
   * so validate and apply can never diverge. Exhaustive over the union.
   */
  const assertOne = (op: Operation): void => {
    switch (op.kind) {
      case 'create': {
        adapter.assertNodeKind(op.nodeKind);
        for (const [field, value] of Object.entries(op.config)) {
          if (value === undefined) continue;
          assertOne(routeSetOp(field, op.ref, value));
        }
        return;
      }
      case 'set-scalar':
        adapter.assertScalar(op.prop, op.value);
        return;
      case 'set-fills':
        adapter.assertFills(op.value);
        return;
      case 'set-strokes':
        adapter.assertStrokes(op.value);
        return;
      case 'set-effects':
        adapter.assertEffects(op.value);
        return;
      case 'set-corner':
        adapter.assertCorner(op.value);
        return;
      case 'set-constraints':
        adapter.assertConstraints(op.value);
        return;
      case 'set-layout-grids':
        adapter.assertLayoutGrids(op.value);
        return;
      case 'set-component-property':
        adapter.assertComponentProperty(op.defId, op.value);
        return;
      case 'remove':
        return; // ref resolution is a runtime ctx concern, not a degrade
      default: {
        const _never: never = op;
        throw new Unavailable('node.validate', adapter.host, `unhandled operation: ${JSON.stringify(_never)}`);
      }
    }
  };

  // Forward the adapter's OPTIONAL rich read port (R1) onto the backend when the
  // adapter implements it (glaze). A one-shot recorder adapter (figma/penpot)
  // omits these, so the spread contributes nothing and the backend stays narrow.
  const richReadPort = {
    ...(adapter.getNodeRich ? { getNodeRich: (id: NodeId) => adapter.getNodeRich!(id) } : {}),
    ...(adapter.findAll ? { findAll: (filter?: Parameters<NonNullable<HostAdapter<H>['findAll']>>[0]) => adapter.findAll!(filter) } : {}),
    ...(adapter.getSelectionRich ? { getSelectionRich: () => adapter.getSelectionRich!() } : {}),
    ...(adapter.getPageRoot ? { getPageRoot: () => adapter.getPageRoot!() } : {}),
  };

  return {
    capabilities: adapter.capabilities,
    hydrate: (ids) => adapter.hydrate(ids),
    selection: () => adapter.selection(),
    newId: () => adapter.newId(),
    ...richReadPort,

    commit: async (_label: string, ops: Operation[]) => {
      validateOps(ops);
      // Atomic pre-flight over the WHOLE stream BEFORE any mutation — a HANDLE-FREE
      // degrade (radial gradient, non-empty stroke, unmappable scalar) throws here,
      // so a rejected commit never materialized a node.
      for (const op of ops) assertOne(op);

      const ctx = new Map<NodeId, H>();
      // Pre-hydrate any ref an op targets that ISN'T created in this same stream
      // (an edit against an existing node), so the sync apply pass can resolve it.
      const created = new Set<NodeId>();
      for (const op of ops) if (op.kind === 'create') created.add(op.ref);
      const external = new Set<NodeId>();
      for (const op of ops) if (!created.has(op.ref)) external.add(op.ref);
      for (const id of external) {
        const handle = await adapter.resolveExisting(id);
        if (handle === null) {
          // Resolve the complete target set before the first mutation. Missing
          // external refs are handle-dependent, but discovery itself is read-only.
          throw new Unavailable('node.resolve', adapter.host, `node "${String(id)}" does not exist`);
        }
        ctx.set(id, handle);
      }
      // Validate every fact that requires a live external handle before applying
      // any op. This closes the gap left by the handle-free assert pass while
      // preserving immediate-host atomicity without mutating then compensating.
      if (adapter.assertTarget) {
        for (const op of ops) {
          if (created.has(op.ref)) continue;
          adapter.assertTarget(resolve(ctx, op.ref), op);
        }
      }
      const checkpoints = new Map<NodeId, unknown>();
      if (adapter.checkpoint && adapter.restore) {
        for (const id of external) checkpoints.set(id, adapter.checkpoint(resolve(ctx, id)));
      }

      // Accumulate the soft degrade warnings across the apply pass. Returned ONLY
      // if the commit LANDS (below) — a rollback-throw discards them, since the
      // writes they described were reverted.
      const warnings: DegradeWarning[] = [];
      try {
        for (const op of ops) if (op.kind !== 'remove') warnings.push(...applyOne(ctx, op));
        for (const op of ops) if (op.kind === 'remove') adapter.remove(resolve(ctx, op.ref));
        // Deferred adapters buffer during apply. Keep flush inside the same error
        // boundary so their rollback hook can compensate a partially failed drain.
        if (adapter.flush) await adapter.flush(ctx);
      } catch (err) {
        // A host setter or deferred command can still fail after earlier writes.
        // Remove new nodes, compensate deferred writes, then restore checkpoints.
        // Cleanup is best-effort and never masks the original error.
        for (const ref of created) {
          const handle = ctx.get(ref);
          if (handle === undefined) continue; // never reached / already gone
          try {
            adapter.remove(handle);
          } catch {
            // swallow: cleanup is best-effort, the original `err` is what matters
          }
        }
        if (adapter.rollback) {
          try {
            await adapter.rollback(ctx);
          } catch {
            // Best effort; preserve the original failure.
          }
        }
        if (adapter.restore) {
          for (const [id, checkpoint] of checkpoints) {
            const handle = ctx.get(id);
            if (handle === undefined) continue;
            try {
              await adapter.restore(handle, checkpoint);
            } catch {
              // Best effort; preserve the original failure.
            }
          }
        }
        throw err;
      }

      return dedupeLanded(warnings);
    },
  };
}
