import type { CreatedSink, HostBackend } from './HostBackend';
import { type NodeId, type Operation } from '../ir/operation';
import { validateOps } from '../ir/validate';
import { routeSetOp } from '../ir/route';
import { Unavailable } from '../errors';
import type { DegradeDetail, DegradeWarning } from '../degrade';
import type { HostAdapter, HostCommitContext } from './HostAdapter';
import type { VariableRef, VariableSetRef } from '../variable';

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
export function createBackend<H, S, V>(adapter: HostAdapter<H, S, V>): HostBackend {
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
  const applyOne = (
    ctx: Map<NodeId, H>,
    variableSets: Map<VariableSetRef, S>,
    variables: Map<VariableRef, V>,
    op: Operation,
  ): DegradeWarning[] => {
    switch (op.kind) {
      case 'create': {
        const handle = adapter.createNode(op.nodeKind);
        ctx.set(op.ref, handle);
        const warnings: DegradeWarning[] = [];
        for (const [field, value] of Object.entries(op.config)) {
          if (value === undefined) continue;
          warnings.push(...applyOne(ctx, variableSets, variables, routeSetOp(field, op.ref, value)));
        }
        return warnings;
      }
      case 'place-node':
        adapter.placeNode(resolve(ctx, op.ref), op.parent === null ? null : resolve(ctx, op.parent), op.index);
        return [];
      case 'create-component': {
        const handle = adapter.createComponent();
        ctx.set(op.ref, handle);
        const warnings: DegradeWarning[] = [];
        for (const [field, value] of Object.entries(op.config)) {
          if (value === undefined) continue;
          warnings.push(...applyOne(ctx, variableSets, variables, routeSetOp(field, op.ref, value)));
        }
        return warnings;
      }
      case 'create-component-set': {
        const handle = adapter.createComponentSet(
          op.variants.map((ref) => resolve(ctx, ref)),
          op.parent === null ? null : resolve(ctx, op.parent),
          op.index,
        );
        ctx.set(op.ref, handle);
        return [];
      }
      case 'create-instance': {
        const handle = adapter.createInstance(resolve(ctx, op.component));
        ctx.set(op.ref, handle);
        const warnings: DegradeWarning[] = [];
        for (const [field, value] of Object.entries(op.config)) {
          if (value === undefined) continue;
          warnings.push(...applyOne(ctx, variableSets, variables, routeSetOp(field, op.ref, value)));
        }
        return warnings;
      }
      case 'group': {
        const handle = adapter.groupNodes(
          op.nodes.map((ref) => resolve(ctx, ref)),
          op.parent === null ? null : resolve(ctx, op.parent),
          op.index,
        );
        ctx.set(op.ref, handle);
        return [];
      }
      case 'ungroup':
        adapter.ungroup(resolve(ctx, op.ref));
        return [];
      case 'set-scalar':
        return enrich(adapter.setScalar(resolve(ctx, op.ref), op.prop, op.value), op.ref);
      case 'set-fills':
        return enrich(adapter.setFills(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-strokes':
        return enrich(adapter.setStrokes(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-effects':
        return enrich(adapter.setEffects(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-text':
        return enrich(adapter.setText(resolve(ctx, op.ref), op.characters), op.ref);
      case 'set-image-properties':
        return enrich(adapter.setImageProperties(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-flex-layout':
        return enrich(adapter.setFlexLayout(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-flex-child':
        return enrich(adapter.setFlexChild(resolve(ctx, op.ref), resolve(ctx, op.parent), op.value), op.ref);
      case 'create-variable-set':
        variableSets.set(op.ref, adapter.variables.createSet(op.name));
        return [];
      case 'create-variable': {
        const set = variableSets.get(op.set);
        if (set === undefined) {
          throw new Unavailable('variables.set', adapter.host, `variable set "${String(op.set)}" is not in this commit's context`);
        }
        variables.set(op.ref, adapter.variables.createVariable(set, op.name, op.value));
        return [];
      }
      case 'set-private-plugin-data':
        adapter.pluginData.setPrivate(resolve(ctx, op.ref), op.key, op.value);
        return [];
      case 'set-shared-plugin-data':
        adapter.pluginData.setShared(resolve(ctx, op.ref), op.namespace, op.key, op.value);
        return [];
      case 'set-corner':
        return enrich(adapter.setCorner(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-constraints':
        return enrich(adapter.setConstraints(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-layout-grids':
        return enrich(adapter.setLayoutGrids(resolve(ctx, op.ref), op.value), op.ref);
      case 'set-component-property':
        return enrich(adapter.setComponentProperty(resolve(ctx, op.ref), op.defId, op.value), op.ref);
      case 'remove':
        adapter.remove(resolve(ctx, op.ref));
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
      case 'place-node':
        adapter.assertPlacement(op.index);
        return;
      case 'create-component':
        adapter.assertComponent();
        for (const [field, value] of Object.entries(op.config)) {
          if (value === undefined) continue;
          assertOne(routeSetOp(field, op.ref, value));
        }
        return;
      case 'create-component-set':
        adapter.assertComponentSet(op.variants.length, op.index);
        return;
      case 'create-instance':
        adapter.assertInstance();
        for (const [field, value] of Object.entries(op.config)) {
          if (value === undefined) continue;
          assertOne(routeSetOp(field, op.ref, value));
        }
        return;
      case 'group':
        adapter.assertGroup(op.nodes.length, op.index);
        return;
      case 'ungroup':
        adapter.assertUngroup();
        return;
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
      case 'set-text':
        adapter.assertText(op.characters);
        return;
      case 'set-image-properties':
        adapter.assertImageProperties(op.value);
        return;
      case 'set-flex-layout':
        adapter.assertFlexLayout(op.value);
        return;
      case 'set-flex-child':
        adapter.assertFlexChild(op.value);
        return;
      case 'create-variable-set':
        adapter.variables.assertSet(op.name);
        return;
      case 'create-variable':
        adapter.variables.assertVariable(op.name, op.value);
        return;
      case 'set-private-plugin-data':
        adapter.pluginData.assertPrivate(op.key, op.value);
        return;
      case 'set-shared-plugin-data':
        adapter.pluginData.assertShared(op.namespace, op.key, op.value);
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
        return;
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
    ...(adapter.findAll ? { findAll: (filter?: Parameters<NonNullable<HostAdapter<H, S, V>['findAll']>>[0]) => adapter.findAll!(filter) } : {}),
    ...(adapter.getSelectionRich ? { getSelectionRich: () => adapter.getSelectionRich!() } : {}),
    ...(adapter.getPageRoot ? { getPageRoot: () => adapter.getPageRoot!() } : {}),
    ...(adapter.getPageSnapshot ? { getPageSnapshot: (pageId?: string) => adapter.getPageSnapshot!(pageId) } : {}),
    ...(adapter.getPageNodes ? { getPageNodes: (ids: readonly NodeId[]) => adapter.getPageNodes!(ids) } : {}),
  };

  return {
    capabilities: adapter.capabilities,
    hydrate: (ids) => adapter.hydrate(ids),
    selection: () => adapter.selection(),
    newId: () => adapter.newId(),
    ...richReadPort,

    commit: async (_label: string, ops: Operation[], onCreated?: CreatedSink) => {
      validateOps(ops);
      // Atomic pre-flight over the WHOLE stream BEFORE any mutation — a HANDLE-FREE
      // degrade (radial gradient, non-empty stroke, unmappable scalar) throws here,
      // so a rejected commit never materialized a node.
      for (const op of ops) assertOne(op);

      const ctx = new Map<NodeId, H>();
      const variableSets = new Map<VariableSetRef, S>();
      const variables = new Map<VariableRef, V>();
      // Pre-hydrate any ref an op targets that ISN'T created in this same stream
      // (an edit against an existing node), so the sync apply pass can resolve it.
      const created = new Set<NodeId>();
      const grouped = new Set<NodeId>();
      const createdVariableSets = new Set<VariableSetRef>();
      for (const op of ops) {
        // A component and an instance are BORN by this stream, so a failure has
        // to take them away again — same as an ordinary create. A component SET
        // is made by combining nodes that already existed, which is `group`'s
        // shape, so undoing it is undoing the combination and not a deletion.
        if (op.kind === 'create' || op.kind === 'create-component' || op.kind === 'create-instance') created.add(op.ref);
        if (op.kind === 'group' || op.kind === 'create-component-set') grouped.add(op.ref);
        if (op.kind === 'create-variable-set') createdVariableSets.add(op.ref);
      }
      const materialized = new Set<NodeId>([...created, ...grouped]);
      const external = new Set<NodeId>();
      const includeExternal = (ref: NodeId | null): void => {
        if (ref !== null && !materialized.has(ref)) external.add(ref);
      };
      for (const op of ops) {
        // Negated inline rather than through a predicate, because this is what
        // narrows `op.ref` to a node ref: the producing kinds are the ones whose
        // `ref` names a variable or a node THIS stream makes, never one to
        // resolve against the host.
        if (
          op.kind !== 'create' &&
          op.kind !== 'group' &&
          op.kind !== 'create-component' &&
          op.kind !== 'create-component-set' &&
          op.kind !== 'create-instance' &&
          op.kind !== 'create-variable-set' &&
          op.kind !== 'create-variable'
        ) {
          includeExternal(op.ref);
        }
        if (op.kind === 'place-node') includeExternal(op.parent);
        if (op.kind === 'set-flex-child') includeExternal(op.parent);
        if (op.kind === 'group') {
          for (const ref of op.nodes) includeExternal(ref);
          includeExternal(op.parent);
        }
        // The nodes a set is combined FROM, and the component an instance is
        // OF, may already exist — they are ordinary external targets and have
        // to be resolved before the first mutation, like a group's members.
        if (op.kind === 'create-component-set') {
          for (const ref of op.variants) includeExternal(ref);
          includeExternal(op.parent);
        }
        if (op.kind === 'create-instance') includeExternal(op.component);
      }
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
          if (op.kind === 'create-variable-set' || op.kind === 'create-variable') continue;
          if (!external.has(op.ref)) continue;
          adapter.assertTarget(resolve(ctx, op.ref), op);
        }
      }
      const checkpoints = new Map<NodeId, unknown>();
      if (adapter.checkpoint && adapter.restore) {
        for (const id of external) checkpoints.set(id, adapter.checkpoint(resolve(ctx, id)));
      }

      const pluginDataCheckpoints: Array<{ handle: H; checkpoint: unknown }> = [];
      if (adapter.pluginData.checkpoint && adapter.pluginData.restore) {
        for (const op of ops) {
          if ((op.kind !== 'set-private-plugin-data' && op.kind !== 'set-shared-plugin-data') || !external.has(op.ref))
            continue;
          const handle = resolve(ctx, op.ref);
          pluginDataCheckpoints.push({
            handle,
            checkpoint: adapter.pluginData.checkpoint(handle, op),
          });
        }
      }

      // Accumulate the soft degrade warnings across the apply pass. Returned ONLY
      // if the commit LANDS (below) — a rollback-throw discards them, since the
      // writes they described were reverted.
      const warnings: DegradeWarning[] = [];
      const commitContext: HostCommitContext<H, S, V> = { nodes: ctx, variableSets, variables };
      try {
        for (const op of ops) {
          if (op.kind !== 'remove' && op.kind !== 'ungroup') warnings.push(...applyOne(ctx, variableSets, variables, op));
        }
        for (const op of ops) {
          if (op.kind === 'remove' || op.kind === 'ungroup') warnings.push(...applyOne(ctx, variableSets, variables, op));
        }
        // Deferred adapters buffer during apply. Keep flush inside the same error
        // boundary so their rollback hook can compensate a partially failed drain.
        if (adapter.flush) await adapter.flush(commitContext);
      } catch (err) {
        // A host setter or deferred command can still fail after earlier writes.
        // Remove new nodes, compensate deferred writes, then restore checkpoints.
        // Cleanup is best-effort and never masks the original error.
        for (const ref of grouped) {
          const handle = ctx.get(ref);
          if (handle === undefined) continue;
          try {
            adapter.ungroup(handle);
          } catch {
            // Best effort: the group may already have been ungrouped in the
            // terminal pass, and a component set is not something every host
            // can take apart again. Either way the original error is what
            // matters and cleanup must not mask it.
          }
        }
        for (const ref of created) {
          const handle = ctx.get(ref);
          if (handle === undefined) continue; // never reached / already gone
          try {
            adapter.remove(handle);
          } catch {
            // swallow: cleanup is best-effort, the original `err` is what matters
          }
        }
        for (const ref of [...createdVariableSets].reverse()) {
          const handle = variableSets.get(ref);
          if (handle === undefined) continue;
          try {
            adapter.variables.removeSet(handle);
          } catch {
            // Best effort; preserve the original failure.
          }
        }
        if (adapter.rollback) {
          try {
            await adapter.rollback(commitContext);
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
        if (adapter.pluginData.restore) {
          for (const { handle, checkpoint } of pluginDataCheckpoints.reverse()) {
            try {
              await adapter.pluginData.restore(handle, checkpoint);
            } catch {
              // Best effort; preserve the original failure.
            }
          }
        }
        throw err;
      }

      // Only now — the commit landed, so every created ref names a node that
      // really exists. A host that cannot answer synchronously (a deferred one,
      // which has no id until flush) simply reports nothing rather than a
      // placeholder that would read like an id.
      if (onCreated !== undefined && adapter.identify !== undefined) {
        const identify = adapter.identify;
        const ids = new Map<NodeId, NodeId>();
        for (const ref of [...created, ...grouped]) {
          const handle = ctx.get(ref);
          if (handle !== undefined) ids.set(ref, identify(handle));
        }
        onCreated(ids);
      }

      return dedupeLanded(warnings);
    },
  };
}
