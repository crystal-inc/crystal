import type {
  AgentNodeStatus,
  AgentRunEvent,
  AgentTranscriptItem,
} from '@repo/api-contracts';
import type {
  AgentRunNodeProjection,
  AgentRunProjection,
} from './agentRunState';

type NodeEvent = Extract<
  AgentRunEvent,
  | { readonly kind: 'node.status.changed' }
  | { readonly kind: 'transcript.upserted' }
  | { readonly kind: 'turn.terminal' }
>;

const TERMINAL_STATUSES: ReadonlySet<AgentNodeStatus> = new Set([
  'completed',
  'failed',
  'interrupted',
  'closed',
]);

export function isAgentNodeTerminal(status: AgentNodeStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

function upsertItem(
  transcript: readonly AgentTranscriptItem[],
  item: AgentTranscriptItem,
): readonly AgentTranscriptItem[] {
  const index = transcript.findIndex((current) => current.id === item.id);
  if (index === -1) return [...transcript, item];
  if (transcript[index] === item) return transcript;
  return transcript.map((current, currentIndex) =>
    currentIndex === index ? item : current,
  );
}

function statusFromTurn(
  outcome: Extract<AgentRunEvent, { kind: 'turn.terminal' }>['outcome'],
): AgentNodeStatus {
  return outcome === 'completed' ? 'completed' : outcome;
}

function delegationStatus(
  item: Extract<AgentTranscriptItem, { kind: 'delegation' }>,
  nodes: AgentRunProjection['nodes'],
): Extract<AgentTranscriptItem, { kind: 'delegation' }>['status'] {
  const statuses = item.childNodeIds.map((id) => nodes[id]?.status);
  if (statuses.some((status) => status === 'failed' || status === 'interrupted')) {
    return 'failed';
  }
  if (
    statuses.length > 0 &&
    statuses.every(
      (status) => status !== undefined && isAgentNodeTerminal(status),
    )
  ) {
    return 'completed';
  }
  return 'in-progress';
}

function reconcileDelegations(
  nodes: AgentRunProjection['nodes'],
): AgentRunProjection['nodes'] {
  let changed = false;
  const nextNodes: Record<string, AgentRunNodeProjection> = { ...nodes };
  for (const node of Object.values(nodes)) {
    let nextTranscript = node.transcript;
    for (const item of node.transcript) {
      if (item.kind !== 'delegation') continue;
      const status = delegationStatus(item, nodes);
      if (status === item.status) continue;
      nextTranscript = upsertItem(nextTranscript, { ...item, status });
    }
    if (nextTranscript === node.transcript) continue;
    changed = true;
    nextNodes[node.id] = { ...node, transcript: nextTranscript };
  }
  return changed ? nextNodes : nodes;
}

function areDelegatedChildrenTerminal(
  nodes: AgentRunProjection['nodes'],
): boolean {
  return Object.values(nodes).every((node) =>
    node.transcript.every(
      (item) =>
        item.kind !== 'delegation' ||
        item.childNodeIds.every((childNodeId) => {
          const child = nodes[childNodeId];
          return child !== undefined && isAgentNodeTerminal(child.status);
        }),
    ),
  );
}

function isRootedTreeConnected(
  nodes: AgentRunProjection['nodes'],
  rootNodeId: string,
): boolean {
  if (nodes[rootNodeId]?.parentId !== null) return false;
  return Object.keys(nodes).every((nodeId) => {
    const visited = new Set<string>();
    let currentNodeId = nodeId;
    while (currentNodeId !== rootNodeId) {
      if (visited.has(currentNodeId)) return false;
      visited.add(currentNodeId);
      const parentId = nodes[currentNodeId]?.parentId;
      if (parentId == null || nodes[parentId] === undefined) return false;
      currentNodeId = parentId;
    }
    return true;
  });
}

export interface AgentRunProjector {
  apply(event: AgentRunEvent): AgentRunProjection | null;
  getProjection(): AgentRunProjection | null;
  isRecursivelyTerminal(): boolean;
}

/**
 * Reduces one ordered provider-neutral stream into immutable snapshots for React.
 * Adapter correlation and retries remain provider-owned; this projector only reconciles Crystal
 * identities, including activity that arrived before its node discovery edge.
 */
export function createAgentRunProjector(): AgentRunProjector {
  let projection: AgentRunProjection | null = null;
  const orphanEvents = new Map<string, NodeEvent[]>();
  const finalItems = new Set<string>();
  const currentTurnByNode = new Map<string, string>();
  const terminalTurns = new Set<string>();

  const turnKey = (nodeId: string, turnId: string): string =>
    `${nodeId}\u0000${turnId}`;

  const buffer = (nodeId: string, event: NodeEvent): void => {
    const events = orphanEvents.get(nodeId) ?? [];
    events.push(event);
    orphanEvents.set(nodeId, events);
  };

  const replaceNode = (node: AgentRunNodeProjection): void => {
    if (projection === null) return;
    const nodes = reconcileDelegations({
      ...projection.nodes,
      [node.id]: node,
    });
    projection = { ...projection, nodes };
  };

  const applyNodeEvent = (event: NodeEvent): void => {
    if (projection === null) return;
    const node = projection.nodes[event.nodeId];
    if (!node) {
      buffer(event.nodeId, event);
      return;
    }
    if (event.kind === 'node.status.changed') {
      const currentTurnId = currentTurnByNode.get(event.nodeId);
      if (currentTurnId !== undefined && isAgentNodeTerminal(event.status)) {
        terminalTurns.add(turnKey(event.nodeId, currentTurnId));
      }
      if (node.status !== event.status) {
        if (event.status === 'running' && isAgentNodeTerminal(node.status)) {
          if (currentTurnId !== undefined) {
            terminalTurns.add(turnKey(event.nodeId, currentTurnId));
          }
          currentTurnByNode.delete(event.nodeId);
        }
        replaceNode({ ...node, status: event.status });
      }
      return;
    }
    if (event.kind === 'turn.terminal') {
      const key = turnKey(event.nodeId, event.turnId);
      const alreadyTerminal = terminalTurns.has(key);
      terminalTurns.add(key);
      const currentTurnId = currentTurnByNode.get(event.nodeId);
      const currentTurnIsTerminal =
        currentTurnId !== undefined &&
        terminalTurns.has(turnKey(event.nodeId, currentTurnId));
      if (
        currentTurnId !== undefined &&
        currentTurnId !== event.turnId &&
        (alreadyTerminal || !currentTurnIsTerminal)
      ) {
        return;
      }
      currentTurnByNode.set(event.nodeId, event.turnId);
      const status = statusFromTurn(event.outcome);
      if (node.status !== status) replaceNode({ ...node, status });
      return;
    }
    const itemKey = `${event.nodeId}\u0000${event.item.id}`;
    const alreadyFinal = finalItems.has(itemKey);
    if (event.phase === 'optimistic' && alreadyFinal) return;
    if (event.phase === 'final') finalItems.add(itemKey);
    const knownTerminalTurn = terminalTurns.has(
      turnKey(event.nodeId, event.turnId),
    );
    if (!alreadyFinal && !knownTerminalTurn) {
      currentTurnByNode.set(event.nodeId, event.turnId);
    }
    const item =
      event.item.kind === 'delegation'
        ? {
            ...event.item,
            status: delegationStatus(event.item, projection.nodes),
          }
        : event.item;
    replaceNode({
      ...node,
      transcript: upsertItem(node.transcript, item),
      transcriptTurnIdByItemId: {
        ...node.transcriptTurnIdByItemId,
        [event.item.id]: event.turnId,
      },
    });
  };

  return {
    apply(event) {
      if (event.kind === 'run.opened') {
        if (projection !== null) {
          if (
            event.runId === projection.runId &&
            event.rootNodeId === projection.rootNodeId
          ) {
            return projection;
          }
          throw new Error('Conflicting run.opened event');
        }
        projection = {
          runId: event.runId,
          rootNodeId: event.rootNodeId,
          nodes: {},
          diagnostics: [],
        };
        orphanEvents.clear();
        finalItems.clear();
        currentTurnByNode.clear();
        terminalTurns.clear();
        return projection;
      }
      if (projection === null || event.runId !== projection.runId) return projection;
      if (event.kind === 'agent.discovered') {
        const current = projection.nodes[event.node.id];
        replaceNode({
          ...event.node,
          status: current?.status ?? event.node.status,
          transcript: current?.transcript ?? [],
          transcriptTurnIdByItemId:
            current?.transcriptTurnIdByItemId ?? {},
        });
        const pending = orphanEvents.get(event.node.id) ?? [];
        orphanEvents.delete(event.node.id);
        for (const orphan of pending) applyNodeEvent(orphan);
      } else if (
        event.kind === 'node.status.changed' ||
        event.kind === 'transcript.upserted' ||
        event.kind === 'turn.terminal'
      ) {
        applyNodeEvent(event);
      } else if (event.kind === 'diagnostic') {
        projection = {
          ...projection,
          diagnostics: [
            ...projection.diagnostics,
            { level: event.level, code: event.code, message: event.message },
          ],
        };
      }
      return projection;
    },
    getProjection: () => projection,
    isRecursivelyTerminal() {
      if (projection === null || projection.nodes[projection.rootNodeId] === undefined) {
        return false;
      }
      return (
        orphanEvents.size === 0 &&
        Object.values(projection.nodes).every((node) =>
          isAgentNodeTerminal(node.status),
        ) &&
        areDelegatedChildrenTerminal(projection.nodes) &&
        isRootedTreeConnected(projection.nodes, projection.rootNodeId)
      );
    },
  };
}
