import type { WorkspaceDoc } from '@repo/workspace';
import { hasComponent } from '@repo/engine/nodes';
import type {
  NodeAddedEvent,
  NodeChangedEvent,
  NodeRemovedEvent,
  NodeFilter,
  SubscriptionOptions,
  NodeView,
} from '@repo/ai/bridge';

function matchesFilter(node: NodeView, filter?: NodeFilter): boolean {
  if (!filter) return true;

  if (filter.type) {
    const types = Array.isArray(filter.type) ? filter.type : [filter.type];
    if (!types.includes(node.type)) return false;
  }

  if (filter.hasComponent) {
    const keys = Array.isArray(filter.hasComponent) ? filter.hasComponent : [filter.hasComponent];
    if (!keys.every((k) => hasComponent(node, k as keyof typeof node.components))) return false;
  }

  if (filter.custom) {
    if (!filter.custom(node)) return false;
  }

  return true;
}

export function createSceneEvents(doc: WorkspaceDoc) {
  return {
    nodeAdded(filter?: NodeFilter, opts: SubscriptionOptions = {}): AsyncIterable<NodeAddedEvent> {
      return makeStream<NodeAddedEvent>(opts.signal, (push) => {
        const page = doc.getPages()[0]!;
        return page.sceneGraph.subscribeStructure((event) => {
          for (const id of event.added) {
            const node = page.sceneGraph.getNode(id);
            if (!node) continue;

            let pass = matchesFilter(node, filter);
            if (pass && filter?.isFirstVariant && node.parentId) {
              const parent = page.sceneGraph.getNode(node.parentId);
              if (!parent || !hasComponent(parent, 'componentSet')) {
                pass = false;
              } else {
                const variants = page.sceneGraph.getChildIds(node.parentId);
                if (variants.length !== 1 || variants[0] !== id) pass = false;
              }
            }

            if (pass) push({ kind: 'nodeAdded', nodeId: id, node });
          }
        });
      });
    },

    nodeChanged(filter?: NodeFilter, opts: SubscriptionOptions = {}): AsyncIterable<NodeChangedEvent> {
      return makeStream<NodeChangedEvent>(opts.signal, (push) => {
        const page = doc.getPages()[0]!;
        // subscribeAll receives ReadonlySet<string> of dirty node ids
        return page.sceneGraph.subscribeAll((dirtyIds) => {
          for (const id of dirtyIds) {
            const node = page.sceneGraph.getNode(id);
            // Skip nodes that were removed (node is undefined) or don't match filter
            if (!node || !matchesFilter(node, filter)) continue;
            push({ kind: 'nodeChanged', nodeId: id, changedKeys: [] });
          }
        });
      });
    },

    nodeRemoved(_filter?: NodeFilter, opts: SubscriptionOptions = {}): AsyncIterable<NodeRemovedEvent> {
      return makeStream<NodeRemovedEvent>(opts.signal, (push) => {
        const page = doc.getPages()[0]!;
        return page.sceneGraph.subscribeStructure((event) => {
          for (const id of event.removed) {
            push({ kind: 'nodeRemoved', nodeId: id });
          }
        });
      });
    },
  };
}

// ── Shared AsyncIterable factory ───────────────────────────────
export function makeStream<T>(
  signal: AbortSignal | undefined,
  subscribe: (push: (event: T) => void) => () => void,
): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<T> {
      const queue: T[] = [];
      const waiters: Array<(result: IteratorResult<T>) => void> = [];
      let done = false;

      const push = (event: T) => {
        if (done) return;
        const w = waiters.shift();
        if (w) w({ value: event, done: false });
        else queue.push(event);
      };

      const finish = () => {
        done = true;
        while (waiters.length) waiters.shift()!({ value: undefined as never, done: true });
      };

      const unsubscribe = subscribe(push);
      signal?.addEventListener('abort', () => { unsubscribe(); finish(); }, { once: true });

      return {
        async next(): Promise<IteratorResult<T>> {
          if (queue.length) return { value: queue.shift()!, done: false };
          if (done) return { value: undefined as never, done: true };
          return new Promise<IteratorResult<T>>((resolve) => waiters.push(resolve));
        },
        async return(): Promise<IteratorResult<T>> {
          unsubscribe();
          finish();
          return { value: undefined as never, done: true };
        },
      };
    },
  };
}
