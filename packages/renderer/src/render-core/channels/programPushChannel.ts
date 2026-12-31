// packages/renderer/src/render-core/channels/programPushChannel.ts
//
// The PROGRAM-definition push channel for `RenderCoreGraphBinding`. A program
// usage on the scene wire names its definition by a wire id
// (`WireProgramIds`); the definition itself travels on this channel, as the
// registration payload `encodeProgramDefinition` writes, with the inputs that
// hold the program still, and is kept in step with the open document's
// registry: pushed when it arrives or changes, unregistered when it goes.
//
// Ordering: `install()` runs when the binding binds a graph, before that
// binding's first delta, and a registry change is pushed synchronously from
// its listener; the delta re-encoding its users runs on a later frame. A
// definition therefore always reaches render-core before (or in the same
// frame as) the first delta that names its wire id.
import { stillInputs, type ProgramDefinition } from '@repo/paint';
import type { ProgramDefinitionSource } from '../../types';
import type { WireProgramIds } from '../delta/wireProgramIds';
import type { RenderCoreHost } from '../RenderCoreHost';
import { encodeProgramDefinition } from './programDefinitionCodec';

/** The engine state the program push channel reads: all LIVE getters. */
export interface ProgramPushChannelDeps {
  /** The render-core handle (or `null` before init / after destroy). */
  getCore(): RenderCoreHost | null;
  /** The bound document's definitions (or `null` when it has none). */
  getSource(): ProgramDefinitionSource | null;
  /** The binding's program numbering, shared with every page's serializer. */
  readonly ids: WireProgramIds;
  /** Wake the loop after render-core's program table changed. */
  onPushed?(): void;
}

export interface ProgramPushChannel {
  /**
   * Bring render-core's table to the bound document's definitions (push what
   * it lacks or holds differently, unregister what the document does not have
   * (a previous document's)) then follow the document's changes. Returns a
   * disposer detaching that listener.
   */
  install(): () => void;
  /** Push every definition again: a restored context holds none. */
  pushAll(): void;
  /** Whether the current render-core holds at least one definition. */
  hasRegistered(): boolean;
  dispose(): void;
}

export function createProgramPushChannel(
  deps: ProgramPushChannelDeps,
): ProgramPushChannel {
  /**
   * The definition each render-core holds per wire id, encoded without what holds it still:
   * that follows from the definition, and is worked out only to register it. Owner: the channel, keyed
   * by the core it describes, so a replaced core starts with nothing resident
   * and its entry is released with it. Valid for that core's context: cleared
   * (`pushAll`) when the context is restored. Capacity: one entry per wire id
   * the bound documents define, bounded by their registries.
   */
  const resident = new WeakMap<RenderCoreHost, Map<number, Uint8Array>>();
  let detach: (() => void) | null = null;
  let disposed = false;

  const residentFor = (core: RenderCoreHost): Map<number, Uint8Array> => {
    let held = resident.get(core);
    if (!held) {
      held = new Map();
      resident.set(core, held);
    }
    return held;
  };

  /** Register `def` under `wireId` unless the core already holds exactly it. */
  const push = (
    core: RenderCoreHost,
    held: Map<number, Uint8Array>,
    wireId: number,
    def: ProgramDefinition,
  ): boolean => {
    if (!core.registerProgram) return false;
    const bytes = encodeProgramDefinition(def, wireId);
    const previous = held.get(wireId);
    if (previous && sameBytes(previous, bytes)) return false;
    const names = def.inputs.map(({ name }) => name);
    // A state pass steps on every frame, whatever the inputs are.
    const still = def.pass ? [] : stillInputs(def.source, names);
    core.registerProgram(encodeProgramDefinition(def, wireId, still));
    held.set(wireId, bytes);
    return true;
  };

  const unregister = (
    core: RenderCoreHost,
    held: Map<number, Uint8Array>,
    wireId: number,
  ): boolean => {
    if (!held.delete(wireId)) return false;
    core.unregisterProgram?.(wireId);
    return true;
  };

  /** Make the core hold exactly the source's definitions. */
  const sync = (): void => {
    const core = deps.getCore();
    if (!core || disposed) return;
    const held = residentFor(core);
    const present = new Set<number>();
    let changed = false;
    for (const def of deps.getSource()?.list() ?? []) {
      const wireId = deps.ids.programIdFor(def.id);
      present.add(wireId);
      changed = push(core, held, wireId, def) || changed;
    }
    for (const wireId of [...held.keys()])
      if (!present.has(wireId))
        changed = unregister(core, held, wireId) || changed;
    if (changed) deps.onPushed?.();
  };

  /** Push or unregister just the definitions one registry change touched. */
  const apply = (changedIds: readonly string[]): void => {
    const core = deps.getCore();
    if (!core || disposed) return;
    const held = residentFor(core);
    const touched = new Set(changedIds);
    const current = new Map(
      (deps.getSource()?.list() ?? [])
        .filter((def) => touched.has(def.id))
        .map((def) => [def.id, def] as const),
    );
    let changed = false;
    for (const id of touched) {
      const def = current.get(id);
      if (def) {
        const wireId = deps.ids.programIdFor(id);
        changed = push(core, held, wireId, def) || changed;
      } else {
        const wireId = deps.ids.existingIdFor(id);
        if (wireId !== undefined)
          changed = unregister(core, held, wireId) || changed;
      }
    }
    if (changed) deps.onPushed?.();
  };

  return {
    install(): () => void {
      detach?.();
      sync();
      const source = deps.getSource();
      const unsubscribe = source?.subscribe(apply) ?? (() => {});
      const disposer = (): void => {
        unsubscribe();
        if (detach === disposer) detach = null;
      };
      detach = disposer;
      return disposer;
    },
    pushAll(): void {
      const core = deps.getCore();
      if (!core) return;
      resident.delete(core);
      sync();
    },
    hasRegistered(): boolean {
      const core = deps.getCore();
      return core !== null && (resident.get(core)?.size ?? 0) > 0;
    },
    dispose(): void {
      disposed = true;
      detach?.();
    },
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}
