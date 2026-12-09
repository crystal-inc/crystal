import { createRecorder, type Tx } from './recorder';
import type { NodeId } from '../../ir/operation';
import {
  type DegradeSink,
  type DegradeWarning,
  emitDegrades,
} from '../../degrade';

export type { Tx };
export type EditReturn =
  | void
  | NodeId
  | readonly NodeId[]
  | number
  | string
  | boolean
  | null;
export interface EditOpts {
  hydrate?: readonly NodeId[];
}

interface MinimalBackend {
  hydrate(
    ids: readonly NodeId[],
  ): Promise<ReadonlyMap<NodeId, import('../../ir/operation').NodeSnapshot>>;
  selection(): Promise<readonly NodeId[]>;
  commit(
    label: string,
    ops: import('../../ir/operation').Operation[],
  ): Promise<DegradeWarning[]>;
  newId(): NodeId;
}

const isThenable = (v: unknown): v is Promise<unknown> =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as { then?: unknown }).then === 'function';

export async function runEdit<R extends EditReturn>(
  backend: MinimalBackend,
  label: string,
  optsOrFn: EditOpts | ((tx: Tx) => R),
  maybeFn?: (tx: Tx) => R,
  onDegrade?: DegradeSink,
): Promise<R> {
  const opts: EditOpts = typeof optsOrFn === 'function' ? {} : optsOrFn;
  const closure = (typeof optsOrFn === 'function' ? optsOrFn : maybeFn)!;

  const selectionIds = await backend.selection();
  const wanted = [...new Set([...(opts.hydrate ?? []), ...selectionIds])];
  const hydrated = await backend.hydrate(wanted);

  const rec = createRecorder(hydrated, selectionIds, backend.newId);
  let result: R;
  try {
    result = closure(rec.tx);
    if (isThenable(result)) {
      throw new Error(
        'edit() closures must be synchronous — no `await` inside; do async work outside edit()',
      );
    }
  } finally {
    rec.revoke();
  }
  emitDegrades(await backend.commit(label, rec.drain()), onDegrade);
  return result;
}
