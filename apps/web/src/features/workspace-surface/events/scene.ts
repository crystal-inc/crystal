import type { WorkspaceDoc } from '@repo/workspace';
import { hasComponent } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import type {
  NodeAddedEvent,
  NodeChangedEvent,
  NodeRemovedEvent,
  NodeFilter,
  SubscriptionOptions,
} from '@repo/workspace/surface';
import { makeStream } from '../internal/asyncStream';

function matchesFilter(node: BaseNode, filter?: NodeFilter): boolean {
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
        // Snapshot existing ids — anything not in here is "new". subscribeAll
        // + diff against knownIds gives correct "added" semantics anywhere in
        // the tree (subscribeStructure only catches root-level adds).
        const knownIds = new Set<string>(page.sceneGraph.getAllNodes().keys());
        // Track which IDs we've already pushed for. Operations like
        // createComponent may attach components in a follow-up batch — so a
        // node can be "new" at batch N (filter fails) and then "qualifying"
        // at batch N+1 once its components show up. We re-check on every
        // batch until the filter passes, then push exactly once.
        const pushedIds = new Set<string>();

        // eslint-disable-next-line no-console
        console.info('[ai-bridge/scene] nodeAdded subscribed', { filter, knownSize: knownIds.size });

        return page.sceneGraph.subscribeAll((dirtyIds) => {
          // eslint-disable-next-line no-console
          console.info('[ai-bridge/scene] batch', { dirtyCount: dirtyIds.size });
          for (const id of dirtyIds) {
            const node = page.sceneGraph.getNode(id);
            if (!node) continue;

            const isNew = !knownIds.has(id);
            if (isNew) knownIds.add(id);

            if (pushedIds.has(id)) continue;
            const matches = matchesFilter(node, filter);
            // eslint-disable-next-line no-console
            console.info('[ai-bridge/scene] node touched', {
              id,
              isNew,
              type: node.type,
              components: Object.keys(node.components),
              matches,
            });
            if (matches) {
              pushedIds.add(id);
              push({ kind: 'nodeAdded', nodeId: id, node });
            }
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

