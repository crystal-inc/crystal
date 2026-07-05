import { type NodeId, type NodeSnapshot, type Operation, nodeId } from './operation';

export { nodeId };
export type { NodeId, NodeSnapshot, Operation };

const WRITABLE = ['x', 'y', 'width', 'height', 'name'] as const;
type Writable = (typeof WRITABLE)[number];

export class HydrationError extends Error {
  constructor(id: NodeId) {
    super(`Node "${String(id)}" was not hydrated into this edit; declare it in hydrate:[...] or use an async read`);
    this.name = 'HydrationError';
  }
}

export interface Staged {
  readonly ref: NodeId;
  x: number; y: number; width: number; height: number; name: string;
}

export interface Tx {
  createRectangle(): Staged;
  node(id: NodeId): Staged;
  readonly selection: readonly Staged[];
}

export function createRecorder(
  hydrated: ReadonlyMap<NodeId, NodeSnapshot>,
  selectionIds: readonly NodeId[],
  newId: () => NodeId,
): { tx: Tx; drain(): Operation[]; revoke(): void } {
  const ops: Operation[] = [];
  const buffers = new Map<NodeId, Record<Writable, number | string>>();
  const revocers: Array<() => void> = [];

  const baseOf = (id: NodeId): Record<Writable, number | string> => {
    const s = hydrated.get(id);
    if (!s) throw new HydrationError(id);
    return { x: s.x, y: s.y, width: s.width, height: s.height, name: s.name };
  };

  const stageHandle = (id: NodeId): Staged => {
    if (!buffers.has(id)) buffers.set(id, baseOf(id)); // one buffer per id (identity-stable)
    const buf = buffers.get(id)!;
    const { proxy, revoke } = Proxy.revocable<Staged>({} as Staged, {
      get(_t, prop) {
        if (prop === 'ref') return id;
        if ((WRITABLE as readonly string[]).includes(prop as string)) return buf[prop as Writable];
        return undefined;
      },
      set(_t, prop, value) {
        if (!(WRITABLE as readonly string[]).includes(prop as string)) return false;
        buf[prop as Writable] = value as number | string;
        ops.push({ kind: 'set', ref: id, prop: prop as string, value });
        return true;
      },
    });
    revocers.push(revoke);
    return proxy;
  };

  const tx: Tx = {
    createRectangle() {
      const id = newId();
      ops.push({ kind: 'create', ref: id, nodeKind: 'rect' });
      // CONTRACT: a host's create-apply MUST default a new rect to these same values (x:0,y:0,100x100,'Rectangle') — they are the in-closure read-your-writes baseline and are intentionally NOT emitted as set ops. A follow-on task may instead emit them as explicit set ops to make the stream self-contained.
      buffers.set(id, { x: 0, y: 0, width: 100, height: 100, name: 'Rectangle' });
      return stageHandle(id);
    },
    node(id) {
      if (!hydrated.has(id) && !buffers.has(id)) throw new HydrationError(id);
      return stageHandle(id);
    },
    get selection() {
      return selectionIds.map((id) => stageHandle(id));
    },
  };

  return {
    tx,
    drain: () => ops.slice(),
    revoke: () => revocers.forEach((r) => r()),
  };
}
