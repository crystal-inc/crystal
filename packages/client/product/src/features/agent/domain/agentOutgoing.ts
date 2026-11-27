import {
  isTerminalPhase,
  type AgentTimeline,
  type AgentTimelineItem,
} from './agentTimeline';

/** What an outgoing message needs to recognise its own echo in the timeline. */
export interface AgentOutgoingEcho {
  readonly text: string;
  readonly baselineCount: number;
  readonly turnId?: string;
}

const countItems = (items: readonly AgentTimelineItem[], text: string) =>
  items.filter((item) => item.kind === 'user-message' && item.text === text)
    .length;

/** User messages with exactly this text the timeline holds, in any turn. */
export function countAgentUserMessages(
  timeline: AgentTimeline,
  text: string,
): number {
  let count = 0;
  for (const turn of timeline.turns) {
    if (turn.userText === text) count++;
    count += countItems(turn.items, text);
    count += countItems(turn.pendingMessages ?? [], text);
  }
  return count;
}

/**
 * Whether the server's own record of a sent message has arrived: one more message
 * with its text than when it was sent, or the turn it steered has ended.
 */
export function isAgentOutgoingDelivered(
  message: AgentOutgoingEcho,
  timeline: AgentTimeline,
): boolean {
  if (countAgentUserMessages(timeline, message.text) > message.baselineCount)
    return true;
  if (message.turnId === undefined) return false;
  const turn = timeline.turns.find(
    (candidate) => candidate.turnId === message.turnId,
  );
  return turn !== undefined && isTerminalPhase(turn.phase);
}
